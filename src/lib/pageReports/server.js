// שרת הדיווחים: יצירה, רשימות והכרעה בדיווח בלבד. עריכת העמוד נעשית ידנית.
import mongoose from 'mongoose'
import PageReport from '../../models/PageReport.js'
import Page from '../../models/Page.js'
import Book from '../../models/Book.js'
import { hasBooksAccess, hasBookLibraryAccess } from '../roles.js'
import { HIDDEN_PAGE_FORBIDDEN, isPageHiddenFrom } from '../hiddenPages.js'
import { canViewPageContent } from '../pageEditAccess.js'
import {
  normalizeReportInput, normalizeDecision, statusAfter, REPORT_KINDS,
} from './rules.js'
import {
  adminReportShape, editorReportShape, myReportShape, parseAdminListQuery, countsFromRows, REPORTS_PER_HOUR, MY_REPORTS_LIMIT,
} from './shapes.js'
import { listReportBookOptions } from './bookOptions.js'

const HOUR = 60 * 60 * 1000
const PAGE_TEXT_FIELDS = 'status imagePath content rightColumn leftColumn claimedBy'

export const BOOK_ERROR_FORBIDDEN = 'רק מי שתפס את העמוד יכול לדווח על טעות בספר'
export const RATE_LIMIT_MESSAGE = 'שלחת הרבה דיווחים בשעה האחרונה. אפשר לנסות שוב מאוחר יותר.'
export const TEXT_CHANGED_MESSAGE = 'הטקסט השתנה בינתיים, נסו שוב'
export const REPORT_CHANGED_MESSAGE = 'הדיווח עודכן בינתיים על ידי מנהל אחר. רעננו ונסו שוב.'

const fail = (status, error) => ({ ok: false, status, error })
const userIdOf = (user) => user?._id || user?.id || null
const isObjectId = (v) => typeof v === 'string' && mongoose.isValidObjectId(v) && /^[a-f0-9]{24}$/i.test(v)

/** הספר לפי slug או name (כמו api/page-content). bookPath יכול להגיע מקודד */
async function findBook(bookPath) {
  let decoded = bookPath
  try { decoded = decodeURIComponent(bookPath) } catch { /* נשאר כמו שהוא */ }
  return Book.findOne({ $or: [{ slug: decoded }, { name: decoded }] }).lean()
}

/** ספר מוסתר/פרטי — רק מנהל ספרייה או הבעלים (כמו GET /api/page-content) */
function canSeeBook(book, user) {
  if (!book.isHidden && !book.isPrivate) return true
  if (hasBookLibraryAccess(user)) return true
  return book.ownerId != null && String(book.ownerId) === String(userIdOf(user))
}

async function findBookAndPage(bookPath, pageNumber, user) {
  const book = await findBook(bookPath)
  if (!book) return fail(404, 'הספר לא נמצא')
  if (!canSeeBook(book, user)) return fail(403, 'אין הרשאות לצפייה בספר זה')
  if (isPageHiddenFrom(book, pageNumber, { isAdmin: hasBookLibraryAccess(user), userId: userIdOf(user) })) return fail(403, HIDDEN_PAGE_FORBIDDEN)
  const page = await Page.findOne({ book: book._id, pageNumber }).select(PAGE_TEXT_FIELDS).lean()
  if (!page) return fail(404, 'העמוד לא נמצא')
  return { ok: true, book, page }
}

/**
 * מתנדב שולח דיווח.
 * @param {{_id?: any, id?: any, role?: string, roles?: string[], name?: string}} user session.user
 * @param {object} raw גוף הבקשה
 */
export async function createPageReport(user, raw, { now = new Date() } = {}) {
  const userId = userIdOf(user)
  if (!userId) return fail(401, 'יש להתחבר כדי לשלוח דיווח')
  const input = normalizeReportInput(raw)
  if (!input.ok) return fail(400, input.error)
  const v = input.value

  const found = await findBookAndPage(v.bookPath, v.pageNumber, user)
  if (!found.ok) return found
  const { book, page } = found

  if (v.kind === 'book_error') {
    // הדיווח משנה את טקסט העמוד (הסימון) — רק מי שתפס את העמוד, או מנהל ספרים
    const isOwner = page.claimedBy != null && String(page.claimedBy) === String(userId)
    if (!isOwner && !hasBooksAccess(user)) return fail(403, BOOK_ERROR_FORBIDDEN)
  } else {
    const view = canViewPageContent(page, user)
    if (!view.ok) return fail(403, view.error)
  }

  // מגבלת קצב (משותפת לטעויות ולהודעות) — למתנדבים בלבד; מנהלים ומנהלי ספרים פטורים
  if (!hasBooksAccess(user)) {
    const recent = await PageReport.countDocuments({ user: userId, createdAt: { $gte: new Date(now.getTime() - HOUR) } })
    if (recent >= REPORTS_PER_HOUR) return fail(429, RATE_LIMIT_MESSAGE)
  }

  const doc = await PageReport.create({
    ...v,
    book: book._id,
    bookPath: book.slug || book.name,
    bookName: book.name || '',
    page: page._id,
    user: userId,
    userName: user?.name || '',
  })
  return { ok: true, report: { _id: String(doc._id), kind: doc.kind, status: doc.status, createdAt: doc.createdAt } }
}

/** הדיווחים של המשתמש עצמו על עמוד אחד (חדש → ישן) */
export async function listMyPageReports(user, bookPath, pageNumberRaw) {
  const userId = userIdOf(user)
  if (!userId) return fail(401, 'יש להתחבר')
  const pageNumber = Number(pageNumberRaw)
  if (!bookPath || !Number.isSafeInteger(pageNumber) || pageNumber < 1) return fail(400, 'חסר ספר או מספר עמוד')
  const book = await findBook(String(bookPath))
  if (!book) return fail(404, 'הספר לא נמצא')
  if (!canSeeBook(book, user)) return fail(403, 'אין הרשאות לצפייה בספר זה')
  if (isPageHiddenFrom(book, pageNumber, { isAdmin: hasBookLibraryAccess(user), userId })) return fail(403, HIDDEN_PAGE_FORBIDDEN)
  const page = await Page.findOne({ book: book._id, pageNumber }).select('_id').lean()
  if (!page) return fail(404, 'העמוד לא נמצא')
  const rows = await PageReport.find({ user: userId, page: page._id }).sort({ createdAt: -1 }).limit(MY_REPORTS_LIMIT).lean()
  return { ok: true, reports: rows.map(myReportShape) }
}

/**
 * דיווח "טעות בספר" אחד לעורך העמוד (פתיחה מהניהול, ?report=<id>) — כדי למצוא את הסימון בטקסט. קריאה בלבד.
 * מותר: מנהל ספרים, המדווח עצמו, או מי שתפס כרגע את העמוד.
 * @returns {Promise<{ ok: true, report: object } | { ok: false, status: number, error: string }>}
 */
export async function getPageReportForEditor(user, id) {
  const userId = userIdOf(user)
  if (!userId) return fail(401, 'יש להתחבר')
  if (!isObjectId(id)) return fail(404, 'הדיווח לא נמצא')
  const report = await PageReport.findById(id).lean()
  if (!report || report.kind !== 'book_error') return fail(404, 'הדיווח לא נמצא')
  if (!hasBookLibraryAccess(user)) {
    const book = await Book.findById(report.book).select('ownerId isHidden isPrivate hiddenPageRanges').lean()
    if (book && !canSeeBook(book, user)) return fail(403, 'אין הרשאות לצפייה בספר זה')
    if (isPageHiddenFrom(book, report.pageNumber, { userId })) return fail(403, HIDDEN_PAGE_FORBIDDEN)
  }
  if (!hasBooksAccess(user) && String(report.user) !== String(userId)) {
    const page = await Page.findById(report.page).select('claimedBy').lean()
    if (!page?.claimedBy || String(page.claimedBy) !== String(userId)) return fail(403, 'אין הרשאה לצפות בדיווח הזה')
  }
  return { ok: true, report: editorReportShape(report) }
}

async function pagesById(ids) {
  if (ids.length === 0) return new Map()
  const pages = await Page.find({ _id: { $in: ids } }).select(PAGE_TEXT_FIELDS).lean()
  return new Map(pages.map((p) => [String(p._id), p]))
}

/** רשימת הניהול */
export async function listAdminPageReports(params) {
  const parsed = parseAdminListQuery(params)
  if (!parsed.ok) return fail(400, parsed.error)
  const { kind, status, book, page, skip, limit } = parsed.value

  const scope = {}
  if (book) {
    const bookDoc = await findBook(book)
    if (bookDoc) scope.book = bookDoc._id
    // Deleted books retain their reports and their historical selector entry.
    else scope.bookPath = book
  }
  if (page !== null) scope.pageNumber = page

  const filter = { ...scope, kind }
  if (status !== 'all') filter.status = status

  const [rows, total, countRows, books] = await Promise.all([
    PageReport.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
    PageReport.countDocuments(filter),
    PageReport.aggregate([
      { $match: { ...scope, kind: { $in: [...REPORT_KINDS] } } },
      { $group: { _id: { kind: '$kind', status: '$status' }, count: { $sum: 1 } } },
    ]),
    listReportBookOptions(),
  ])
  const pages = await pagesById([...new Set(rows.map((r) => String(r.page)))])
  return {
    ok: true,
    reports: rows.map((r) => adminReportShape(r, pages.get(String(r.page)) || null)),
    counts: countsFromRows(countRows),
    books,
    total,
    hasMore: skip + rows.length < total,
  }
}

/** האם הפעולה מותרת במצב הנוכחי של הדיווח (null = מותר) */
function actionConflict(report, action) {
  const applied = Boolean(report.appliedToText)
  if (report.kind === 'message') {
    if (action === 'handled' && report.status !== 'pending') return 'ההודעה כבר סומנה כמטופלת'
    if (action === 'reopen' && report.status !== 'handled') return 'ההודעה כבר ממתינה לטיפול'
    return null
  }
  if (action === 'reopen') {
    if (applied) return 'אי אפשר להחזיר לטיפול דיווח שכבר הוחל על הטקסט'
    if (report.status === 'pending') return 'הדיווח כבר ממתין לטיפול'
    return null
  }
  // approve / reject — מותר גם לשנות הכרעה, כל עוד לא הוחלה על הטקסט
  if (applied) return 'הדיווח כבר הוחל על הטקסט — אי אפשר לשנות את ההכרעה'
  return null
}

/**
 * הכרעת מנהל בדיווח.
 * @param {{_id?: any, id?: any, name?: string}} admin session.user (ההרשאה נבדקת בראוט)
 * @param {string} id
 * @param {object} raw { action, applyToText?, note?, original?, proposed?, applyMode? } — ראו normalizeDecision
 * @returns {Promise<{ ok: true, report: object, applyResult: null } | { ok: false, status: number, error: string }>}
 */
export async function decidePageReport(admin, id, raw, { now = new Date() } = {}) {
  if (!isObjectId(id)) return fail(404, 'הדיווח לא נמצא')
  const report = await PageReport.findById(id).lean()
  if (!report) return fail(404, 'הדיווח לא נמצא')
  const decision = normalizeDecision(raw, report.kind)
  if (!decision.ok) return fail(400, decision.error)
  const { action, applyToText, note, edit } = decision.value
  // Existing clients may still request automatic writes. Reject explicitly, never silently approve.
  if (action === 'apply' || applyToText) return fail(409, 'יש לערוך את הטקסט ידנית בעורך העמוד. ההכרעה לא נשמרה.')

  const conflict = actionConflict(report, action)
  if (conflict) return fail(409, conflict)

  const nextStatus = statusAfter(action, report.status)
  // הנוסח שהמנהל קבע (רק באישור). זהה לשל המדווח — מאפסים (אין "נוסח מנהל")
  let finalSet = null
  if (edit) {
    const changed = edit.original !== report.original || edit.proposed !== report.proposed
    finalSet = changed
      ? { finalOriginal: edit.original, finalProposed: edit.proposed, finalBy: userIdOf(admin), finalByName: admin?.name || '', finalAt: now }
      : { finalOriginal: null, finalProposed: null, finalBy: null, finalByName: '', finalAt: null }
  }
  // דחייה/פתיחה מחדש: הנוסח הסופי של אישור קודם כבר לא תקף — לא להשאיר אותו מוצג כ"הוחלט"
  if (!finalSet && (action === 'reject' || action === 'reopen')) {
    finalSet = { finalOriginal: null, finalProposed: null, finalBy: null, finalByName: '', finalAt: null }
  }
  const set = { status: nextStatus, ...(finalSet || {}) }
  if (action !== 'apply') {
    set.resolution = action === 'reopen'
      ? null
      : { note, by: userIdOf(admin), byName: admin?.name || '', at: now }
  }
  const saved = await PageReport.findOneAndUpdate(
    // updatedAt — גם שני אישורים מקבילים (approved → approved בנוסחים שונים) לא דורסים זה את זה
    { _id: report._id, status: report.status, appliedToText: report.appliedToText ?? null, updatedAt: report.updatedAt },
    { $set: set },
    { returnDocument: 'after' }
  ).lean()
  if (!saved) {
    return fail(409, REPORT_CHANGED_MESSAGE)
  }

  const savedPage = await Page.findById(saved.page).select(PAGE_TEXT_FIELDS).lean()
  return { ok: true, report: adminReportShape(saved, savedPage), applyResult: null }
}
