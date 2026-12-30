// הבקשות של הצעות הספרים — צד המשתמש (/api/book-suggestions). העטיפה המשותפת מזהה התחברות שפגה, מגבילה זמן,
// ומחזירה הודעות בעברית; error.code — השדה השגוי בטופס, כשהשרת מצביע על אחד.
import { requestJson } from '@/components/admin/list/adminRequest'

const URL_BASE = '/api/book-suggestions'

export const sendSuggestion = (form) => requestJson(URL_BASE, { method: 'POST', body: form, fallback: 'לא הצלחנו לשלוח את ההצעה. נסה שוב.' })

/** @returns {Promise<{ status: 'ok' | 'missing' | 'unverified' | 'invalid', message?: string }>} */
export const checkSuggestionLink = (link) => requestJson(`${URL_BASE}/check-link`, { method: 'POST', body: { link }, fallback: 'לא הצלחנו לבדוק את הקישור.' })

/** @returns {Promise<{ suggestions: any[], asOf: string }>} */
export const loadMySuggestions = () => requestJson(URL_BASE, { fallback: 'לא הצלחנו לטעון את ההצעות.', cache: 'no-store' })

export const markSeen = (asOf) => requestJson(`${URL_BASE}/seen`, { method: 'POST', body: { asOf }, fallback: 'הסימון לא נשמר.' })
