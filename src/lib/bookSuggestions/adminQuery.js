// מסך הניהול "הצעות ספרים" — מצב המסך בכתובת, הבקשות והניסוחים. טהור (נבדק ב-adminQuery.test.mjs).
import { MAX_ADMIN_PAGE, STATUSES } from './rules.js'
import { adminScreenTitle } from '../adminNav.js'
import { formatNumber } from '../adminTerms.js'

export const LIST_URL = '/api/admin/book-suggestions'
export const SCREEN_TITLE = adminScreenTitle('book-suggestions')
export const SCREEN_DESCRIPTION = 'ספרים שמשתמשים הציעו להוסיף לספרייה. ההחלטה והתגובה שלך מוצגות למציע באזור האישי שלו.'

export const STATUS_TABS = Object.freeze([...STATUSES, 'all'])
export const TAB_LABELS = Object.freeze({ pending: 'ממתינות', approved: 'אושרו', rejected: 'לא אושרו', all: 'הכול' })
const DEFAULT_STATUS = 'pending'

/** @typedef {{ status: string, page: number }} SuggestionsQuery */

/** @returns {SuggestionsQuery} ערך לא מוכר — ברירת המחדל */
export function parseSuggestionsQuery(params) {
  const status = params?.get?.('status')
  const page = Number(params?.get?.('page'))
  return { status: STATUS_TABS.includes(status) ? status : DEFAULT_STATUS, page: Number.isSafeInteger(page) && page > 1 && page <= MAX_ADMIN_PAGE ? page : 1 }
}

export function serializeSuggestionsQuery({ status, page }) {
  const params = new URLSearchParams()
  if (status !== DEFAULT_STATUS) params.set('status', status)
  if (page > 1) params.set('page', String(page))
  const s = params.toString()
  return s ? `?${s}` : ''
}

export const listUrl = ({ status, page }) => `${LIST_URL}?${new URLSearchParams({ status, page: String(page) })}`

/** העימוד לרכיב ListPager */
export function pageInfo(page, total, pageSize, shown) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const current = Math.min(page, pageCount)
  const from = shown === 0 ? 0 : (current - 1) * pageSize + 1
  return { page: current, pageCount, from, to: shown === 0 ? 0 : from + shown - 1, total }
}

export const countText = (n) => (n === 1 ? 'הצעה אחת' : `${formatNumber(n)} הצעות`)

export const EMPTY_TEXT = Object.freeze({
  pending: { title: 'אין הצעות שממתינות', description: 'כשמשתמש יציע ספר חדש, ההצעה תופיע כאן.' },
  approved: { title: 'אין הצעות שאושרו' },
  rejected: { title: 'אין הצעות שלא אושרו' },
  all: { title: 'עוד לא נשלחו הצעות' },
})

export const DONE_TEXT = Object.freeze({
  approve: 'ההצעה אושרה', reject: 'ההצעה סומנה כלא מאושרת', reply: 'התגובה נשלחה למציע', reopen: 'ההצעה חזרה לממתינות',
})
