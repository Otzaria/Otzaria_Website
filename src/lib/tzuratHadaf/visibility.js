// צורת הדף מוסתרת מהציבור: אזור המתנדב, ה-API שלו וההנחיות — רק למנהלי המודול (hasTzuratAdminAccess).
// לכל השאר (גם אורח) ה-proxy עונה 404, כאילו האזור אינו קיים. הניהול (/library/admin, /api/admin) נשאר כמו שהוא.
const HIDDEN_PREFIXES = ['/library/tzurat-hadaf', '/api/tzurat-hadaf', '/docs/tzurat-hadaf']

export function isTzuratHiddenPath(path) {
  const p = String(path || '')
  return HIDDEN_PREFIXES.some((x) => p === x || p.startsWith(x + '/'))
}
