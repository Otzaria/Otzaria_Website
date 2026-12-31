/**
 * יומן ביקורת של שירות הקליטה. כל רשומה עוברת redact(): מפתחות ששמם מרמז על סוד נמחקים, וערכי מחרוזת שנראים כטוקן
 * (ghp_, ghs_, github_pat_, JWT, מפתח פרטי, חתימת sha256=) מוחלפים. ה-payload של webhook אינו נרשם לעולם, רק מזהים.
 */
const SECRET_KEY = /token|secret|password|passwd|authorization|private[_-]?key|signature|api[_-]?key|cookie|bearer/i
const SECRET_VALUE = /\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|sha(?:1|256)=[0-9a-f]{40,}/
const MAX_STR = 300

export function redact(value, depth = 0) {
  if (value == null) return value
  if (depth > 6) return '[TRUNCATED]'
  if (typeof value === 'string') return SECRET_VALUE.test(value) ? '[REDACTED]' : value.length > MAX_STR ? `${value.slice(0, MAX_STR)}…` : value
  if (typeof value !== 'object') return value
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, depth + 1))
  const out = {}
  for (const [k, v] of Object.entries(value)) out[k] = SECRET_KEY.test(k) ? '[REDACTED]' : redact(v, depth + 1)
  return out
}

/** מוסיף רשומת ביקורת מנוקה. entry: {event, decision, repo?, item?, actorKind?, ...}. */
export async function audit(store, now, entry) {
  await store.appendAudit(redact({ at: now, ...entry }))
}
