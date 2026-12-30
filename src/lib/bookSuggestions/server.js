// הצעות ספרים חדשים — הלוגיקה מול ה-DB (הראוטים רק עוטפים). imports יחסיים — נבדק ב-node:test (server.int.test.mjs).
import mongoose from 'mongoose'
import BookSuggestion from '../../models/BookSuggestion.js'
import User from '../../models/User.js'
import { STATUSES, decisionConflict, firstErrorField, normalizeDecision, statusAfter, validateSuggestion } from './rules.js'
import { checkLink } from './linkCheck.js'

const DAY = 24 * 60 * 60 * 1000
export const SUGGESTIONS_PER_DAY = 10
export const MY_SUGGESTIONS_LIMIT = 100
export const ADMIN_PAGE_SIZE = 20

export const MISSING_LINK_MESSAGE = 'הקישור לא נמצא באתר. יש לבדוק שהעתקת אותו במלואו'
export const DUPLICATE_MESSAGE = 'כבר שלחת הצעה עם הקישור הזה, והיא ממתינה לתשובה'
export const RATE_LIMIT_MESSAGE = 'שלחת היום הרבה הצעות. אפשר להמשיך מחר.'
export const CHANGED_MESSAGE = 'ההצעה עודכנה בינתיים בידי מנהל אחר. רענן ונסה שוב.'

const fail = (status, error, field) => ({ ok: false, status, error, ...(field ? { field } : null) })
const userIdOf = (user) => user?._id || user?.id || null
const isObjectId = (v) => typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v) && mongoose.isValidObjectId(v)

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

  const recent = await BookSuggestion.countDocuments({ user: userId, createdAt: { $gte: new Date(now.getTime() - DAY) } })
  if (recent >= SUGGESTIONS_PER_DAY) return fail(429, RATE_LIMIT_MESSAGE)
  if (await BookSuggestion.exists({ user: userId, link: value.link, status: 'pending' })) return fail(409, DUPLICATE_MESSAGE, 'link')

  const link = await check(value.link)
  if (link.status === 'invalid') return fail(400, link.error, 'link')
  if (link.status === 'missing') return fail(400, MISSING_LINK_MESSAGE, 'link')

  const doc = await BookSuggestion.create({ ...value, linkStatus: link.status, user: userId, userName: user?.name || '' })
  return { ok: true, suggestion: mySuggestionShape(doc) }
}

/** ההצעות של המשתמש עצמו (חדש → ישן). asOf — לסימון "נראה" (markSuggestionsSeen) בלי לפספס תשובה שהגיעה אחרי הטעינה */
export async function listMySuggestions(user, { now = new Date() } = {}) {
  const rows = await BookSuggestion.find({ user: userIdOf(user) }).sort({ createdAt: -1, _id: -1 }).limit(MY_SUGGESTIONS_LIMIT).lean()
  return { ok: true, suggestions: rows.map(mySuggestionShape), asOf: now.toISOString() }
}

/** המשתמש ראה את התשובות שהיו עד asOf */
export async function markSuggestionsSeen(user, asOf, { now = new Date() } = {}) {
  const at = new Date(typeof asOf === 'string' ? asOf : NaN)
  if (Number.isNaN(at.getTime())) return fail(400, 'בקשה לא תקינה')
  const seenAt = at > now ? now : at
  await BookSuggestion.updateMany(
    { user: userIdOf(user), adminUpdatedAt: { $ne: null, $lte: seenAt } },
    { $max: { userSeenAt: seenAt } },
    // updatedAt שומר על הכרעות מקבילות של מנהלים — צפייה של המציע לא משנה אותו
    { timestamps: false }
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
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000) return fail(400, 'מספר העמוד אינו תקין')

  const filter = status === 'all' ? {} : { status }
  const [rows, countRows] = await Promise.all([
    BookSuggestion.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * ADMIN_PAGE_SIZE).limit(ADMIN_PAGE_SIZE).lean(),
    BookSuggestion.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
  ])
  const counts = Object.fromEntries(STATUSES.map((s) => [s, countRows.find((r) => r._id === s)?.count ?? 0]))
  counts.all = STATUSES.reduce((sum, s) => sum + counts[s], 0)
  return { ok: true, suggestions: rows.map(adminSuggestionShape), counts, total: counts[status], pageSize: ADMIN_PAGE_SIZE }
}

/** המייל למציע על תשובת המנהלים — או null: לא ביקש, ההצעה רק הוחזרה לממתינות, או שאין לו כתובת מאומתת */
async function replyMail(doc, action, reply) {
  if (!doc.notifyByEmail || action === 'reopen') return null
  const user = await User.findById(doc.user).select('email isVerified').lean()
  if (!user?.email || !user.isVerified) return null
  return { to: user.email, bookName: doc.bookName, action, reply }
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
  const current = await BookSuggestion.findById(id).select('status updatedAt').lean()
  if (!current) return fail(404, 'ההצעה לא נמצאה')
  const conflict = decisionConflict(action, current.status)
  if (conflict) return fail(409, conflict)

  const set = { status: statusAfter(action, current.status), adminUpdatedAt: now }
  if (action === 'approve' || action === 'reject') Object.assign(set, { decidedByName: admin?.name || '', decidedAt: now })
  if (action === 'reopen') Object.assign(set, { decidedByName: '', decidedAt: null })
  const update = { $set: set }
  if (reply) update.$push = { replies: { text: reply, by: userIdOf(admin), byName: admin?.name || '', at: now } }

  // עדכון מותנה: שני מנהלים במקביל — השני מקבל 409 ולא דורס
  const saved = await BookSuggestion.findOneAndUpdate(
    { _id: current._id, status: current.status, updatedAt: current.updatedAt },
    update,
    { returnDocument: 'after' }
  ).lean()
  if (!saved) return fail(409, CHANGED_MESSAGE)
  // ההכרעה כבר נשמרה — תקלה בהכנת המייל לא מכשילה אותה
  const mail = await replyMail(saved, action, reply).catch((error) => {
    console.error('book-suggestions reply mail failed:', error?.message)
    return null
  })
  return { ok: true, suggestion: adminSuggestionShape(saved), mail }
}
