// לוגיקה טהורה של "מרכז העבודה המקומי" (/library/books/offline-workspace) ושל אפליקציית
// שולחן העבודה (desktop/): בניית רשימת העמודים של המשתמש מהשרת, ומיזוגה עם העותקים
// המקומיים (store.js). בלי DOM, בלי localStorage ובלי fetch — כך שאפשר לבדוק ב-node:test.

import { isPageHiddenFrom } from '../hiddenPages.js'

/** מצבו המקומי של עמוד: לא הוכן / מוכן / טיוטה ממתינה לסנכרון / נעצר בבעיה */
export function localPageState(record) {
  if (!record) return 'not-prepared'
  if (record.problem) return 'problem'
  if (record.draft || record.inFlight) return 'draft'
  return 'ready'
}

const byPage = (a, b) => a.pageNumber - b.pageNumber
const id = value => (value == null ? null : String(value))

/**
 * בונה את תשובת ה-API מתוצאות ה-DB (רשומות lean של Mongoose).
 * claimedPages — עמודים בטיפול המשתמש (בכל ספר, כולל ספרים ציבוריים);
 * books — מסמכי הספרים של העמודים האלה ושל הספרים האישיים;
 * personalPages — עמודי הספרים האישיים שהמשתמש רשאי לערוך (פנויים או בטיפולו).
 * ספר מוסתר/פרטי שאינו של המשתמש מסונן, אלא אם המשתמש מנהל ספרייה — כמו בראוט העורך.
 * כך גם עמוד מוסתר בספר גלוי.
 */
export function buildWorkspace({ userId, isAdmin = false, claimedPages = [], books = [], personalPages = [] }) {
  const user = String(userId)
  const bookById = new Map(books.map(book => [String(book._id), book]))
  const result = new Map()
  const visible = book => {
    const owner = id(book.ownerId) === user
    return owner || isAdmin || !(book.isHidden || book.isPrivate)
  }
  const entry = book => {
    const key = String(book._id)
    if (!result.has(key)) {
      result.set(key, {
        id: key,
        name: book.name,
        path: book.slug || book.name,
        personal: id(book.ownerId) === user,
        totalPages: book.totalPages || 0,
        completedPages: book.completedPages || 0,
        pages: new Map(),
      })
    }
    return result.get(key)
  }
  const add = (page, book) => {
    if (!book || !visible(book)) return
    if (isPageHiddenFrom(book, page.pageNumber, { isAdmin, userId: user })) return
    const mine = id(page.claimedBy) === user
    if (page.status === 'in-progress' && !mine) return
    if (page.status === 'completed') return
    entry(book).pages.set(page.pageNumber, { pageNumber: page.pageNumber, status: page.status, mine })
  }
  for (const page of claimedPages) add(page, bookById.get(String(page.book)))
  for (const page of personalPages) add(page, bookById.get(String(page.book)))
  // ספר אישי בלי עמודים פתוחים עדיין מוצג — כך רואים שהוא קיים ושהושלם.
  for (const book of books) if (id(book.ownerId) === user && visible(book)) entry(book)
  return [...result.values()]
    .map(book => ({ ...book, pages: [...book.pages.values()].sort(byPage) }))
    .sort((a, b) => Number(b.personal) - Number(a.personal) || a.name.localeCompare(b.name, 'he'))
}

/**
 * ממזג את רשימת השרת (או null כשאין חיבור) עם העותקים המקומיים של המשתמש.
 * עותק מקומי שהשרת כבר לא מחזיר (העמוד שוחרר/הושלם) נשאר ברשימה, מסומן orphan —
 * אסור להעלים טיוטה שלא סונכרנה רק כי הרשימה בשרת השתנתה.
 */
export function mergeWorkspace(serverBooks, records = []) {
  const local = new Map(records.map(record => [`${record.bookPath}\u0000${record.pageNumber}`, record]))
  const seen = new Set()
  const books = (serverBooks || []).map(book => ({
    ...book,
    pages: book.pages.map(page => {
      const key = `${book.path}\u0000${page.pageNumber}`
      seen.add(key)
      const record = local.get(key)
      return { ...page, state: localPageState(record), record: record || null, orphan: false }
    }),
  }))
  const extra = new Map()
  for (const [key, record] of local) {
    if (seen.has(key)) continue
    const known = books.find(book => book.path === record.bookPath)
    const page = { pageNumber: record.pageNumber, status: record.data?.status || null, mine: true,
      state: localPageState(record), record, orphan: Boolean(serverBooks) }
    if (known) { known.pages = [...known.pages, page].sort(byPage); continue }
    if (!extra.has(record.bookPath)) {
      extra.set(record.bookPath, { id: `local:${record.bookPath}`, name: record.book?.name || record.bookPath,
        path: record.bookPath, personal: false, totalPages: record.book?.totalPages || 0, completedPages: 0, pages: [] })
    }
    extra.get(record.bookPath).pages.push(page)
  }
  for (const book of extra.values()) book.pages.sort(byPage)
  return [...books, ...extra.values()]
}

/** סיכום לשורת המצב: כמה עמודים בכל מצב */
export function summarizeWorkspace(books) {
  const summary = { total: 0, 'not-prepared': 0, ready: 0, draft: 0, problem: 0 }
  for (const book of books) {
    for (const page of book.pages) {
      summary.total++
      summary[page.state]++
    }
  }
  return summary
}

/** העמודים שעדיין לא הוכנו, לפי סדר התצוגה — לכפתור "הכנת הכל" */
export function pagesToPrepare(books, { bookPath = null } = {}) {
  const pending = []
  for (const book of books) {
    if (bookPath && book.path !== bookPath) continue
    for (const page of book.pages) if (page.state === 'not-prepared') pending.push({ bookPath: book.path, pageNumber: page.pageNumber })
  }
  return pending
}

/** כתובת העורך של עמוד, באותו קידוד כמו prepare.js וה-Service Worker */
export const editorHref = (bookPath, pageNumber) => `/library/books/${encodeURIComponent(bookPath)}/${pageNumber}`

/** הודעת תוצאה לסנכרון ידני (הפלט של syncAll) — { tone, text } */
export function describeSyncResult(result) {
  const { pending = 0, sent = 0, problems = 0, skipped = false } = result || {}
  if (skipped) return { tone: 'warning', text: 'אין חיבור לשרת, לכן הסנכרון לא בוצע. השינויים שמורים במכשיר.' }
  if (!pending) return { tone: 'info', text: 'הכול כבר מסונכרן, אין שינויים לשלוח.' }
  // התאמה של הפועל למספר: "נשלח עמוד אחד" / "נשלחו 3 עמודים"
  const pages = (count, one, many) => (count === 1 ? `${one} עמוד אחד` : `${many} ${count} עמודים`)
  const unsent = Math.max(0, pending - sent - problems)
  if (sent === pending) return { tone: 'info', text: `הסנכרון הושלם: ${pages(sent, 'נשלח', 'נשלחו')}.` }
  const parts = []
  if (sent) parts.push(`${pages(sent, 'נשלח', 'נשלחו')}.`)
  if (problems) parts.push(problems === 1 ? 'עמוד אחד דורש טיפול (הפרטים מופיעים ליד העמוד).' : `${problems} עמודים דורשים טיפול (הפרטים מופיעים ליד כל עמוד).`)
  if (unsent) parts.push(`${unsent === 1 ? 'עמוד אחד לא נשלח' : `${unsent} עמודים לא נשלחו`}: השינויים שמורים במכשיר, נסו שוב בעוד רגע.`)
  return { tone: 'warning', text: parts.join(' ') }
}
