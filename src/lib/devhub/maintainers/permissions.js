/**
 * רמות הרשאה ב-GitHub (Owner / Admin / Maintain / Write / Triage / Read) — טהור. זה "מה מותר", ולא "מי אחראי":
 * התפקיד בפועל (מתחזק, אחראי תחום, סוקר, תורם) נשמר בנפרד ב-responsibility.js.
 * הקלט הרשמי היחיד הוא ייצוא ההרשאות שמריץ Owner (implementation/permissions/export-permissions.mjs → effective-permissions.csv).
 */
export const LEVELS = Object.freeze(['read', 'triage', 'write', 'maintain', 'admin'])
export const LEVEL_HE = Object.freeze({
  read: 'קריאה (Read)', triage: 'סיווג (Triage)', write: 'כתיבה (Write)', maintain: 'ניהול מאגר (Maintain)', admin: 'מנהל (Admin)', owner: 'בעלי הארגון (Owner)',
})

const ALIASES = { pull: 'read', push: 'write' }

/** @returns {string|null} רמה מוכרת, או null (לא ממציאים רמה לתפקיד מותאם אישית) */
export function normalizeLevel(v) {
  const s = String(v ?? '').trim().toLowerCase()
  const x = ALIASES[s] ?? s
  return LEVELS.includes(x) ? x : null
}

export function maxLevel(levels) {
  const ok = levels.map(normalizeLevel).filter(Boolean)
  return ok.sort((a, b) => LEVELS.indexOf(b) - LEVELS.indexOf(a))[0] ?? null
}

/** CSV פשוט עם מירכאות כפולות (RFC 4180) */
function parseCsv(text) {
  const rows = []
  let row = [], cell = '', q = false
  const s = String(text ?? '').replace(/^﻿/, '')
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (q) {
      if (ch === '"' && s[i + 1] === '"') { cell += '"'; i++ } else if (ch === '"') q = false
      else cell += ch
    } else if (ch === '"') q = true
    else if (ch === ',') { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += ch
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  return rows.filter((r) => r.length > 1 || (r.length === 1 && r[0] !== ''))
}

/**
 * effective-permissions.csv (מייצוא ה-Owner) → שורות הרשאה. source תמיד 'owner-export' (רשמי).
 * עמודת observed_activity נשמרת כהערה בלבד (activityNote) ואינה משפיעה על שום הרשאה.
 */
export function parsePermissionsCsv(text) {
  const rows = parseCsv(text)
  if (!rows.length) return []
  const head = rows[0].map((h) => h.trim())
  for (const need of ['repo', 'login', 'effective_role']) {
    if (!head.includes(need)) throw new Error(`קובץ ההרשאות לא תקין: חסרה עמודה ${need} (נדרש הפלט effective-permissions.csv של export-permissions.mjs; בדקו את העמודה effective_role)`)
  }
  const ix = (n) => head.indexOf(n)
  return rows.slice(1).map((r) => ({
    repo: r[ix('repo')], login: r[ix('login')], level: normalizeLevel(r[ix('effective_role')]),
    isOrgOwner: String(r[ix('is_org_owner')] ?? '').trim().toLowerCase() === 'yes',
    sources: r[ix('sources')] ?? '', mismatch: r[ix('mismatch')] ?? '', activityNote: r[ix('observed_activity')] ?? '', source: 'owner-export',
  }))
}
