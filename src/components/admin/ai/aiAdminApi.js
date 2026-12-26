// בקשות מסך ניהול ה-AI לשרת (/api/admin/ai/**) — דרך requestJson של מסכי הניהול: התחברות שפגה, תקרת זמן
// והודעות שגיאה בעברית. אף בקשה כאן לא נשמרת במטמון של הדפדפן (cache: 'no-store'): הנתונים תלויי-הרשאה ומשתנים.
import { requestJson } from '@/components/admin/list/adminRequest'

const BASE = '/api/admin/ai'
const get = (path, fallback) => requestJson(`${BASE}${path}`, { fallback, cache: 'no-store' })

export const loadSettings = () => get('/settings', 'לא הצלחנו לטעון את ההגדרות.')

/** @param {Record<string, unknown>} patch */
export const saveSettings = (patch) => requestJson(`${BASE}/settings`, { method: 'PUT', body: patch, fallback: 'לא הצלחנו לשמור את ההגדרות.' })

/** @param {'api'|'admin'} field @param {string} value  ריק — מחיקה */
export const saveApiKey = (field, value) => requestJson(`${BASE}/api-key`, { method: 'PUT', body: { field, value }, fallback: 'לא הצלחנו לעדכן את המפתח.' })

// בדיקת החיבור: עד 20 שניות מול Anthropic בשרת — תקרת זמן נדיבה יותר
export const testConnection = () => requestJson(`${BASE}/test-connection`, { method: 'POST', fallback: 'בדיקת החיבור נכשלה.', timeoutMs: 45000 })

export const loadStats = (period) => get(`/stats?period=${encodeURIComponent(period)}`, 'לא הצלחנו לטעון את הסטטיסטיקה.')

export const loadPlatformCost = (refresh = false) =>
  requestJson(`${BASE}/platform-cost${refresh ? '?refresh=1' : ''}`, { fallback: 'לא הצלחנו לטעון את העלות בפועל.', cache: 'no-store', timeoutMs: 60000 })

export const loadUsers = () => get('/users', 'לא הצלחנו לטעון את רשימת המשתמשים.')

/** @param {string} id @param {{ sessionLimitUsd?: number|null, weeklyLimitUsd?: number|null, blocked?: boolean, note?: string }} patch */
export const saveUserLimit = (id, patch) => requestJson(`${BASE}/users/${encodeURIComponent(id)}`, { method: 'PUT', body: patch, fallback: 'לא הצלחנו לשמור את המכסה.' })

/** @param {{ page: number, action?: string, user?: string }} q */
export function loadAudit({ page, action = '', user = '' }) {
  const params = new URLSearchParams({ page: String(page) })
  if (action) params.set('action', action)
  if (user) params.set('user', user)
  return get(`/audit?${params}`, 'לא הצלחנו לטעון את היומן.')
}

export const loadRepos = (refresh = false) => get(`/repos${refresh ? '?refresh=1' : ''}`, 'לא הצלחנו לטעון את רשימת המאגרים.')
