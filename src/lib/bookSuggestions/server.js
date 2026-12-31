// הצעות ספרים חדשים — הלוגיקה מול ה-DB (הראוטים רק עוטפים). imports יחסיים — נבדק ב-node:test (server.int.test.mjs).
import mongoose from 'mongoose'
import BookSuggestion from '../../models/BookSuggestion.js'
import User from '../../models/User.js'
import { MAX_ADMIN_PAGE, STATUSES, decisionConflict, firstErrorField, normalizeDecision, statusAfter, validateSuggestion } from './rules.js'
import { checkLink } from './linkCheck.js'

const DAY = 24 * 60 * 60 * 1000
export const SUGGESTIONS_PER_DAY = 10
export const MY_SUGGESTIONS_PAGE_SIZE = 20
export const ADMIN_PAGE_SIZE = 20

export const MISSING_LINK_MESSAGE = 'הקישור לא נמצא באתר. יש לבדוק שהעתקת אותו במלואו'
export const DUPLICATE_MESSAGE = 'כבר שלחת הצעה עם הקישור הזה, והיא ממתינה לתשובה'
export const RATE_LIMIT_MESSAGE = 'שלחת היום הרבה הצעות. אפשר להמשיך מחר.'
export const CHANGED_MESSAGE = 'ההצעה עודכנה בינתיים בידי מנהל אחר. רענן ונסה שוב.'

const fail = (status, error, field) => ({ ok: false, status, error, ...(field ? { field } : null) })
const userIdOf = (user) => user?._id || user?.id || null
const isObjectId = (value) => typeof value === 'string' && mongoose.isObjectIdOrHexString(value)
const revisionOf = (doc) => doc.__v ?? 0
const revisionFilter = (revision) => revision === 0 ? { $in: [0, null] } : revision
const isDuplicate = (error, field) => error?.code === 11000 && Boolean(error.keyPattern?.[field])

let indexedDatabase
let indexes
function ensureIndexes() {
  const db = BookSuggestion.db.db
  if (indexedDatabase !== db || !indexes) {
    indexedDatabase = db
    indexes = BookSuggestion.createIndexes().catch((error) => {
      indexes = null
      throw error
    })
  }
  return indexes
}

const unseenFilter = {
  adminUpdatedAt: { $type: 'date' },
  $expr: { $gt: ['$adminUpdatedAt', '$userSeenAt'] },
}

const baseShape = (doc) => ({
  _id: String(doc._id),
  bookName: doc.bookName,
  authorEra: doc.authorEra,
  link: doc.link,
  pagesCommitment: doc.pagesCommitment,
  clarity: doc.clarity,
  scriptType: doc.scriptType,
  textStreams: doc.textStreams,
  status: doc.status,
  revision: revisionOf(doc),
  createdAt: doc.createdAt,
})

const isUnseen = (doc) => Boolean(doc.adminUpdatedAt) && (!doc.userSeenAt || doc.userSeenAt < doc.adminUpdatedAt)

/** ההצעה כפי שהמציע רואה אותה — בלי שמות המנהלים */
export const mySuggestionShape = (doc) => ({
  ...baseShape(doc),
  replies: (doc.replies || []).map(({ text, at }) => ({ text, at })),
  unseen: isUnseen(doc),
})

export const adminSuggestionShape = (doc) => ({
  ...baseShape(doc),
  linkStatus: doc.linkStatus,
  notifyByEmail: doc.notifyByEmail === true,
  userName: doc.userName || '',
  decidedByName: doc.decidedByName || '',
  decidedAt: doc.decidedAt || null,
  replies: (doc.replies || []).map(({ text, at, byName }) => ({ text, at, byName: byName || '' })),
})

/**
 * שליחת הצעה. כל השדות חובה, והקישור נבדק ברשת: קישור שבוודאות לא קיים נדחה.
 * @param {{ _id?: any, id?: any, name?: string }} user session.user
 */
export async function createSuggestion(user, raw, { now = new Date(), check = checkLink } = {}) {
  const userId = userIdOf(user)
  const input = validateSuggestion(raw)
  if (!input.ok) {
    const field = firstErrorField(input.errors)
    return fail(400, input.errors[field], field)
  }
  const { value } = input

  await ensureIndexes()
  const recentFilter = { user: userId, createdAt: { $gte: new Date(now.getTime() - DAY) } }
  const duplicateFilter = { user: userId, link: value.link, status: 'pending' }
  let link
  // קוראים את המספר האחרון לפני הספירה. אם בקשה אחרת הוסיפה הצעה מאז, האינדקס הייחודי
  // ידחה את אותו מספר ונבדוק שוב את המכסה. את בדיקת הרשת מבצעים לכל היותר פעם אחת.
  for (let attempt = 0; attempt <= SUGGESTIONS_PER_DAY; attempt += 1) {
    const last = await BookSuggestion.findOne({ user: userId, submissionNumber: { $type: 'number' } })
      .sort({ submissionNumber: -1 }).select('submissionNumber -_id').lean()
    const recent = await BookSuggestion.countDocuments(recentFilter, { limit: SUGGESTIONS_PER_DAY })
    if (recent >= SUGGESTIONS_PER_DAY) return fail(429, RATE_LIMIT_MESSAGE)
    if (await BookSuggestion.exists(duplicateFilter)) return fail(409, DUPLICATE_MESSAGE, 'link')

    link ??= await check(value.link)
    if (link.status === 'invalid') return fail(400, link.error, 'link')
    if (link.status === 'missing') return fail(400, MISSING_LINK_MESSAGE, 'link')

    try {
      const doc = await BookSuggestion.create({
        ...value,
        linkStatus: link.status,
        user: userId,
        userName: user?.name || '',
        submissionNumber: (last?.submissionNumber ?? 0) + 1,
      })
      return { ok: true, suggestion: mySuggestionShape(doc) }
    } catch (error) {
      if (isDuplicate(error, 'link')) return fail(409, DUPLICATE_MESSAGE, 'link')
      if (!isDuplicate(error, 'submissionNumber')) throw error
    }
  }
  return fail(429, RATE_LIMIT_MESSAGE)
}

export function countUnseenSuggestions(user) {
  return BookSuggestion.countDocuments({ user: userIdOf(user), ...unseenFilter })
}

/** ההצעות של המשתמש, מהחדשה לישנה, עם סמן לעמוד הבא */
export async function listMySuggestions(user, before = null) {
  const filter = { user: userIdOf(user) }
  if (before !== null) {
    const [time, id, extra] = before.split('_')
    const createdAt = new Date(time)
    if (extra !== undefined || !isObjectId(id) || Number.isNaN(createdAt.getTime())) return fail(400, 'העמוד אינו תקין')
    filter.$or = [{ createdAt: { $lt: createdAt } }, { createdAt, _id: { $lt: id } }]
  }
  const rows = await BookSuggestion.find(filter).sort({ createdAt: -1, _id: -1 }).limit(MY_SUGGESTIONS_PAGE_SIZE + 1).lean()
  const page = rows.slice(0, MY_SUGGESTIONS_PAGE_SIZE)
  const last = page.at(-1)
  const next = rows.length > page.length ? `${last.createdAt.toISOString()}_${last._id}` : null
  return { ok: true, suggestions: page.map(mySuggestionShape), next }
}

/** מסמנים רק את הגרסה שהוצגה, כך שתשובה חדשה שהגיעה בינתיים תישאר לא קרואה. */
export async function markSuggestionsSeen(user, suggestions) {
  if (!Array.isArray(suggestions) || suggestions.length < 1 || suggestions.length > MY_SUGGESTIONS_PAGE_SIZE ||
      !suggestions.every((item) => isObjectId(item?._id) && Number.isSafeInteger(item.revision) && item.revision >= 0)) {
    return fail(400, 'בקשה לא תקינה')
  }
  await BookSuggestion.updateMany(
    {
      user: userIdOf(user),
      ...unseenFilter,
      $or: suggestions.map(({ _id, revision }) => ({ _id, __v: revisionFilter(revision) })),
    },
    [{ $set: { userSeenAt: '$adminUpdatedAt' } }],
    { timestamps: false, updatePipeline: true }
  )
  return { ok: true }
}

/**
 * רשימת הניהול: סינון לפי מצב, עימוד, ומונה לכל מצב.
 * @param {URLSearchParams} params status (ברירת מחדל pending; all — הכול), page (מ-1)
 */
export async function listAdminSuggestions(params) {
  const status = params.get('status') || 'pending'
  if (status !== 'all' && !STATUSES.includes(status)) return fail(400, 'המצב אינו תקין')
  const page = Number(params.get('page') || 1)
  if (!Number.isSafeInteger(page) || page < 1 || page > MAX_ADMIN_PAGE) return fail(400, 'מספר העמוד אינו תקין')

  const filter = status === 'all' ? {} : { status }
  const [rows, countRows] = await Promise.all([
    BookSuggestion.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * ADMIN_PAGE_SIZE).limit(ADMIN_PAGE_SIZE).maxTimeMS(7000).lean(),
    Promise.all(STATUSES.map((state) => BookSuggestion.countDocuments({ status: state }, { maxTimeMS: 7000 }))),
  ])
  const counts = Object.fromEntries(STATUSES.map((state, index) => [state, countRows[index]]))
  counts.all = STATUSES.reduce((sum, s) => sum + counts[s], 0)
  return { ok: true, suggestions: rows.map(adminSuggestionShape), counts, total: counts[status], pageSize: ADMIN_PAGE_SIZE }
}

/** בודקים את כתובת המציע בזמן המשלוח, אחרי שההכרעה כבר נשמרה. */
export async function prepareReplyMail({ userId, ...mail }) {
  const user = await User.findById(userId).select('email isVerified').lean()
  if (!user?.email || !user.isVerified) return null
  return { to: user.email, ...mail }
}

/**
 * פעולת מנהל: approve / reject (עם תגובה או בלי), reply (תגובה בלבד), reopen. ההרשאה נבדקת בראוט.
 * mail בתוצאה — המייל למציע (null — אין); הראוט שולח אותו אחרי התשובה למנהל.
 */
export async function decideSuggestion(admin, id, raw, { now = new Date() } = {}) {
  if (!isObjectId(id)) return fail(404, 'ההצעה לא נמצאה')
  const decision = normalizeDecision(raw)
  if (!decision.ok) return fail(400, decision.error)
  const { action, reply } = decision.value
  const revision = raw.revision
  if (revision !== undefined && (!Number.isSafeInteger(revision) || revision < 0)) return fail(400, 'גרסת ההצעה אינה תקינה')
  await ensureIndexes()
  const current = await BookSuggestion.findById(id).select('status __v').lean()
  if (!current) return fail(404, 'ההצעה לא נמצאה')
  if (revision !== undefined && revision !== revisionOf(current)) return fail(409, CHANGED_MESSAGE)
  const conflict = decisionConflict(action, current.status)
  if (conflict) return fail(409, conflict)

  // תשובה חדשה אינה קרואה גם אם שני עדכונים קיבלו אותו תאריך.
  const set = { status: statusAfter(action, current.status), adminUpdatedAt: now, userSeenAt: null }
  if (action === 'approve' || action === 'reject') Object.assign(set, { decidedByName: admin?.name || '', decidedAt: now })
  if (action === 'reopen') Object.assign(set, { decidedByName: '', decidedAt: null })
  const update = { $set: set, $inc: { __v: 1 } }
  if (reply) update.$push = { replies: { text: reply, by: userIdOf(admin), byName: admin?.name || '', at: now } }

  // עדכון מותנה: שני מנהלים במקביל — השני מקבל 409 ולא דורס
  let saved
  try {
    saved = await BookSuggestion.findOneAndUpdate(
      { _id: current._id, __v: revisionFilter(revisionOf(current)) },
      update,
      { returnDocument: 'after' }
    ).lean()
  } catch (error) {
    if (isDuplicate(error, 'link')) return fail(409, 'כבר ממתינה הצעה של המשתמש לאותו קישור')
    throw error
  }
  if (!saved) return fail(409, CHANGED_MESSAGE)
  const mail = saved.notifyByEmail && action !== 'reopen'
    ? { userId: saved.user, bookName: saved.bookName, action, reply }
    : null
  return { ok: true, suggestion: adminSuggestionShape(saved), mail }
}
