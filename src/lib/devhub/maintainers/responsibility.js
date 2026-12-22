/**
 * אחריות על מאגרים (מפרט הבעלים §36) — טהור, בלי I/O ובלי שמירה.
 *
 * חמש שכבות שאינן נגזרות זו מזו:
 *   1. הרשאה ב-GitHub (Owner/Admin/Maintain/Write/Triage/Read)  — מקור: ייצוא Owner בלבד (permissions.js)
 *   2. מתחזק בפועל / אחראי תחום / סוקר / תורם / גיבוי              — מקור: הצהרה רשמית (Owner, CODEOWNERS) בלבד
 *   3. הערכה לפי פעילות (מיזוגים, קומיטים, קטלוג)                  — תמיד estimated, מסומנת "לפי פעילות, לא רשמי", ואינה סמכות
 * הרשאה לבדה אינה אחריות; פעילות לבדה אינה סמכות; ושינוי הצהרות מותר רק למי שמוסמך (validateDesignationChange).
 */
import { INFERRED_LABEL } from '../catalog.js'

export const ACTIVITY_LABEL = INFERRED_LABEL
export const ROLES = Object.freeze(['maintainer', 'domain-owner', 'reviewer', 'contributor', 'backup'])
export const ROLE_HE = Object.freeze({ maintainer: 'מתחזק בפועל', 'domain-owner': 'אחראי תחום', reviewer: 'סוקר', contributor: 'תורם', backup: 'גיבוי' })
/** מקורות הצהרה רשמיים. "activity-estimate" אינו ביניהם בכוונה */
export const OFFICIAL_SOURCES = Object.freeze(['owner-declared', 'codeowners', 'repo-maintainers-file'])

const key = (repo, login) => `${repo}\u0000${String(login).toLowerCase()}`

/**
 * @param {{ permissions?: object[], designations?: object[], estimated?: object[] }} input
 * @returns {{ login:string, repo:string, permission:{level:string|null, source:string, sources?:string}|null, isOrgOwner:boolean,
 *   designations:{role:string, official:true, source:string, area?:string}[], estimated:{role:string, official:false, source:string, label:string}[] }[]}
 */
export function buildResponsibilities({ permissions = [], designations = [], estimated = [] }) {
  const map = new Map()
  const rec = (repo, login) => {
    const k = key(repo, login)
    if (!map.has(k)) map.set(k, { login, repo, permission: null, isOrgOwner: false, designations: [], estimated: [] })
    return map.get(k)
  }
  for (const p of permissions) {
    const r = rec(p.repo, p.login)
    r.permission = { level: p.level ?? null, source: p.source ?? 'owner-export', ...(p.sources && { sources: p.sources }), ...(p.mismatch && { mismatch: p.mismatch }) }
    if (p.isOrgOwner) r.isOrgOwner = true
  }
  for (const d of designations) {
    if (!ROLES.includes(d.role)) throw new Error(`תפקיד לא מוכר בהצהרה: ${d.role} (${d.repo}/${d.login})`)
    if (!OFFICIAL_SOURCES.includes(d.source)) throw new Error(`מקור הצהרה לא רשמי: ${d.source} (${d.repo}/${d.login}); פעילות היא הערכה בלבד`)
    const r = rec(d.repo, d.login)
    if (!r.designations.some((x) => x.role === d.role && x.area === d.area)) r.designations.push({ role: d.role, official: true, source: d.source, ...(d.area && { area: d.area }) })
  }
  for (const e of estimated) {
    const r = rec(e.repo, e.login)
    if (!r.estimated.some((x) => x.role === (e.role ?? 'maintainer'))) r.estimated.push({ role: e.role ?? 'maintainer', official: false, source: 'activity-estimate', label: ACTIVITY_LABEL })
  }
  return [...map.values()].sort((a, b) => a.repo.localeCompare(b.repo) || a.login.localeCompare(b.login))
}

/** מהקטלוג (maintainersUnconfirmed): הערכת פעילות בלבד */
export function estimatedFromCatalog(repos) {
  return repos.flatMap((r) => (r.maintainersUnconfirmed || []).map((login) => ({ repo: r.repo, login, role: 'maintainer' })))
}

/** official | estimated | permission-only | none — official רק מהצהרה רשמית; הרשאה או פעילות לבדן אף פעם לא */
export function authorityOf(record) {
  if (record.designations.length) return 'official'
  if (record.estimated.length) return 'estimated'
  if (record.permission) return 'permission-only'
  return 'none'
}

const isOwner = (rs, login) => rs.some((r) => r.login.toLowerCase() === String(login).toLowerCase() && r.isOrgOwner)

/**
 * האם actor רשאי להגדיר הצהרה (מתחזק נוסף, גיבוי, סוקר...) — החלטה בלבד, אין כתיבה כאן.
 *  - מתחזק בפועל / אחראי תחום: רק Owner של הארגון
 *  - גיבוי, סוקר, תורם: Owner, או מתחזק רשמי של אותו מאגר
 *  - כל השאר (הערכת פעילות בלבד, סוקר, הרשאה בלבד, לא מוכר): לא
 */
export function validateDesignationChange({ actor, change, responsibilities }) {
  if (!ROLES.includes(change.role)) return { allowed: false, reason: `תפקיד לא מוכר: ${change.role}` }
  if (isOwner(responsibilities, actor)) return { allowed: true, reason: 'owner' }
  const mine = responsibilities.find((r) => r.repo === change.repo && r.login.toLowerCase() === String(actor).toLowerCase())
  if (!mine) return { allowed: false, reason: 'אין למבצע אחריות מתועדת במאגר' }
  const officialMaintainer = mine.designations.some((d) => d.role === 'maintainer')
  if (!officialMaintainer) {
    return { allowed: false, reason: authorityOf(mine) === 'estimated' ? `האחריות של המבצע היא הערכה (${ACTIVITY_LABEL}) ואינה סמכות` : 'רק מתחזק רשמי של המאגר או Owner רשאים' }
  }
  if (['maintainer', 'domain-owner'].includes(change.role)) return { allowed: false, reason: 'מינוי מתחזק או אחראי תחום מותר רק ל-Owner' }
  return { allowed: true, reason: 'official-maintainer' }
}
