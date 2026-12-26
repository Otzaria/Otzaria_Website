/**
 * מדיניות מאגרים של שירות הקליטה (50 §15, TASK-phase7 §15). טהור.
 *
 * עקרונות:
 *  - ברירת מחדל: כל מאגר של הארגון נכלל, לכל סוג פריט. מאגר חדש נכלל אוטומטית (ומדווח כ"חדש" עד שנסרק).
 *  - fork אינו סיבה להחרגה. אין שום כלל שמחריג לפי `fork`.
 *  - החרגה אפשרית רק במפורש, ועם נימוק מתועד (reason, לפחות 10 תווים) ואחראי/תאריך. החרגה בלי נימוק נדחית בטעינה.
 *  - PRs אוטומטיים (בוטים וסוכנים) נקלטים כברירת מחדל (`automated.ingest=true`); `automated.hideInViews=true` אומר
 *    שתצוגות העבודה מסתירות אותם (`-מקור:אוטומציה` בפילטר), אבל הקליטה לא נעצרת. ניתן לקבוע לפי מאגר.
 *  - מאגר לא פעיל: לא נדחף ולא ננעל בלי קשר; רק מזוהה ומדווח (`inactiveAfterDays`).
 *
 * פורמט (JSON, `OTZ_INGEST_REPO_POLICY` או קובץ שהכלי טוען):
 *   { "version": 1,
 *     "defaults": { "automated": { "ingest": true, "hideInViews": true }, "inactiveAfterDays": 365 },
 *     "repos": { "<שם או org/שם>": { "mode": "exclude", "reason": "...", "decidedBy": "...", "decidedAt": "2026-12-17" },
 *                "<שם>": { "automated": { "ingest": false, "reason": "..." } } } }
 */
export class RepoPolicyError extends Error {
  constructor(code, he, details = {}) { super(`${code}: ${he}`); this.name = 'RepoPolicyError'; this.code = code; this.he = he; this.details = details }
}
const fail = (code, he, details) => { throw new RepoPolicyError(code, he, details) }

export const MIN_REASON_LENGTH = 10
export const DEFAULT_REPO_POLICY = Object.freeze({
  version: 1,
  defaults: Object.freeze({ automated: Object.freeze({ ingest: true, hideInViews: true }), inactiveAfterDays: 365 }),
  repos: Object.freeze({}),
})

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v)
const bool = (v, label) => { if (typeof v !== 'boolean') fail('bad_boolean', `${label}: חייב להיות true/false`); return v }

/** מנתח ומאמת מדיניות. זורק RepoPolicyError. מחזיר אובייקט קפוא עם מפת מאגרים באותיות קטנות. */
export function parseRepoPolicy(raw) {
  if (raw == null || raw === '') return DEFAULT_REPO_POLICY
  let doc = raw
  if (typeof raw === 'string') { try { doc = JSON.parse(raw) } catch { fail('bad_json', 'מדיניות המאגרים אינה JSON תקין') } }
  if (!isObj(doc)) fail('bad_shape', 'מדיניות המאגרים חייבת להיות אובייקט')
  if (doc.version !== 1) fail('bad_version', `גרסת מדיניות לא נתמכת: ${doc.version}`)
  const d = doc.defaults ?? {}
  const defaults = {
    automated: {
      ingest: d.automated?.ingest === undefined ? true : bool(d.automated.ingest, 'defaults.automated.ingest'),
      hideInViews: d.automated?.hideInViews === undefined ? true : bool(d.automated.hideInViews, 'defaults.automated.hideInViews'),
    },
    inactiveAfterDays: d.inactiveAfterDays === undefined ? 365 : d.inactiveAfterDays,
  }
  if (!Number.isInteger(defaults.inactiveAfterDays) || defaults.inactiveAfterDays < 1 || defaults.inactiveAfterDays > 3650) fail('bad_inactive_days', 'defaults.inactiveAfterDays חייב להיות מספר שלם בין 1 ל-3650')
  const repos = {}
  for (const [name, rule] of Object.entries(doc.repos ?? {})) {
    if (!isObj(rule)) fail('bad_rule', `כלל למאגר ${name} חייב להיות אובייקט`, { name })
    const mode = rule.mode ?? 'include'
    if (!['include', 'exclude'].includes(mode)) fail('bad_mode', `מאגר ${name}: mode חייב להיות include או exclude`, { name })
    if (mode === 'exclude') {
      const reason = typeof rule.reason === 'string' ? rule.reason.trim() : ''
      if (reason.length < MIN_REASON_LENGTH) fail('exclude_without_reason', `מאגר ${name}: החרגה דורשת נימוק מתועד (לפחות ${MIN_REASON_LENGTH} תווים)`, { name })
    }
    const automated = rule.automated === undefined ? null : {
      ingest: rule.automated.ingest === undefined ? defaults.automated.ingest : bool(rule.automated.ingest, `${name}.automated.ingest`),
      hideInViews: rule.automated.hideInViews === undefined ? defaults.automated.hideInViews : bool(rule.automated.hideInViews, `${name}.automated.hideInViews`),
      reason: rule.automated.reason ?? null,
    }
    if (automated && automated.ingest === false && !(typeof automated.reason === 'string' && automated.reason.trim().length >= MIN_REASON_LENGTH)) fail('automated_off_without_reason', `מאגר ${name}: כיבוי קליטת PRs אוטומטיים דורש נימוק מתועד`, { name })
    repos[name.toLowerCase()] = Object.freeze({ name, mode, reason: rule.reason ?? null, decidedBy: rule.decidedBy ?? null, decidedAt: rule.decidedAt ?? null, automated, inactiveAfterDays: rule.inactiveAfterDays ?? null })
  }
  return Object.freeze({ version: 1, defaults: Object.freeze(defaults), repos: Object.freeze(repos) })
}

/** הכלל של מאגר (לפי שם קצר או org/שם), או null. */
export function ruleFor(policy, rec) {
  if (!rec) return null
  for (const n of [rec.fullName, rec.name]) if (n && policy.repos[String(n).toLowerCase()]) return policy.repos[String(n).toLowerCase()]
  return null
}

/** {ingest, hideInViews} ל-PRs/איסויים אוטומטיים במאגר. */
export function automatedPolicyFor(policy, rec) {
  const r = ruleFor(policy, rec)
  return r?.automated ? { ingest: r.automated.ingest, hideInViews: r.automated.hideInViews } : { ...policy.defaults.automated }
}

/**
 * זיהוי מאגר לא פעיל: אין push ואין פעילות בפריטים מעבר לסף (פריט פתוח ישן אינו פעילות; `hasOpenItems` מדווח בנפרד). הסף נקבע לפי מאגר או ברירת המחדל. לא משפיע על קליטה.
 * @param {{pushedAt?:string|null, openIssuesCount?:number|null, state?:string}} rec
 */
export function inactivity(rec, now, policy, lastItemUpdatedAt = null) {
  const days = ruleFor(policy, rec)?.inactiveAfterDays ?? policy.defaults.inactiveAfterDays
  const stamps = [rec.pushedAt, lastItemUpdatedAt].filter(Boolean).map((s) => Date.parse(s)).filter(Number.isFinite)
  if (!stamps.length) return { inactive: false, days, idleDays: null, known: false }
  const idleDays = Math.floor((now - Math.max(...stamps)) / 86400000)
  return { inactive: idleDays >= days, days, idleDays, known: true, hasOpenItems: rec.openIssuesCount > 0 }
}
