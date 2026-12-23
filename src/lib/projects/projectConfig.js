/**
 * תצורה מרכזית ומאומתת ללוחות העבודה של הארגון (GitHub Projects v2). טהור: בלי קריאות רשת ובלי תלות בשאר האתר.
 *
 * למה: עד היום מספר ה-Project (2), שמות השדות והמזהים נכתבו קשיח בכמה קבצים. ההחלטה: שני לוחות,
 * "Otzaria – Issues" (איסויים) ו-"Otzaria – Pull Requests" (PRs). כאן נקבע אחרי איזה לוח כל סוג פריט מתנהג,
 * ושום קוד אחר לא צריך לדעת את המספרים.
 *
 * שבעה סוגי מזהים שאסור לבלבל ביניהם (idKind / assertIdKind): issue node id, PR node id, Project id, item id,
 * repository id, field id, option id. מזהה שדה או אפשרות שייך ל-Project אחד בלבד; אין להניח שהם זהים בשני הלוחות
 * (ה-registry מסרב לענות על מזהה של הלוח השני). שדות הארגון (Priority, Effort) הם חריג: הם שדות issue ברמת הארגון,
 * ולכן מזהה אחד משותף לשני הלוחות.
 *
 * תאימות לאחור: בלי שום משתנה סביבה = Project מספר 2 יחיד לאיסויים ול-PRs (mode: 'single'). משתנה ישן
 * OTZ_PROJECT_NUMBER ממשיך לעבוד. שני לוחות מופעלים רק במפורש: OTZ_PROJECT_ISSUES_NUMBER + OTZ_PROJECT_PRS_NUMBER,
 * או OTZ_PROJECTS_CONFIG (JSON).
 */

export const ID_KINDS = Object.freeze(['issue', 'pullRequest', 'project', 'item', 'repo', 'field', 'option', 'issueField', 'view', 'workflow'])

export class ProjectConfigError extends Error {
  constructor(code, he, details = {}) {
    super(`${code}: ${he}`)
    this.name = 'ProjectConfigError'
    this.code = code
    this.he = he
    this.details = details
  }
}
const fail = (code, he, details) => { throw new ProjectConfigError(code, he, details) }

// ---------- מזהים ----------
const PREFIXES = [
  ['IFSSO_', 'option'], ['PVTSSF_', 'field'], ['PVTIF_', 'field'], ['PVTF_', 'field'], ['PVTI_', 'item'], ['PVTV_', 'view'],
  ['PVT_', 'project'], ['PWF_', 'workflow'], ['PR_', 'pullRequest'], ['I_', 'issue'], ['R_', 'repo'],
]
/** סוג המזהה לפי הקידומת (או null). מזהה אפשרות של שדה Project הוא 8 תווי hex בלי קידומת. */
export function idKind(id) {
  if (typeof id !== 'string' || !id) return null
  for (const [p, k] of PREFIXES) if (id.startsWith(p)) return k
  if (/^IF[A-Z]*_/.test(id)) return 'issueField'
  if (/^[0-9a-f]{8}$/.test(id)) return 'option'
  return null
}

export function assertIdKind(expected, id, label = 'id') {
  const got = idKind(id)
  if (got !== expected) fail('wrong_id_kind', `${label}: צפוי מזהה מסוג ${expected}, התקבל ${got ?? 'לא מזוהה'}`, { expected, got, label })
  return id
}

// ---------- ברירות מחדל ----------
/** שדות ה-Project: סוג, שם ברירת מחדל, ובאיזה לוח הם קיימים. שדות ה-PR (CI, סקירה...) נכתבים על ידי שירות הסנכרון ואינם קיימים בלוח האיסויים. */
const BOTH = ['issues', 'pullRequests'], PRS = ['pullRequests']
const FIELD_DEFS = Object.freeze({
  status: { type: 'singleSelect', name: 'Status', in: BOTH },
  area: { type: 'singleSelect', name: 'תחום', in: BOTH },
  waiting: { type: 'singleSelect', name: 'ממתין', in: BOTH },
  source: { type: 'singleSelect', name: 'מקור', in: BOTH },
  sync: { type: 'text', name: 'סנכרון', in: BOTH },
  ci: { type: 'singleSelect', name: 'CI', in: PRS },
  review: { type: 'singleSelect', name: 'סקירה', in: PRS },
  conflicts: { type: 'singleSelect', name: 'התנגשויות', in: PRS },
  author: { type: 'text', name: 'מחבר', in: PRS },
  waitingSince: { type: 'date', name: 'המתנה', in: PRS },
  linkedIssues: { type: 'text', name: 'איסויים', in: PRS },
  dependsOn: { type: 'text', name: 'תלויות', in: PRS },
})
const DEFAULT_ISSUE_FIELDS = Object.freeze({ priority: 'Priority', effort: 'Effort' })
const DEFAULT_TITLES = Object.freeze({ issues: 'Otzaria – Issues', pullRequests: 'Otzaria – Pull Requests' })
const KINDS = Object.freeze(['issue', 'pr'])
const PROJECT_KEYS = Object.freeze(['issues', 'pullRequests'])
const KIND_TO_KEY = Object.freeze({ issue: 'issues', pr: 'pullRequests' })
export const LEGACY_PROJECT_NUMBER = 2

function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v) }
  return o
}

function parseNumber(v, label) {
  const s = String(v ?? '').trim()
  if (!/^[1-9]\d{0,8}$/.test(s)) fail('invalid_project_number', `${label}: מספר Project חייב להיות מספר שלם חיובי (התקבל "${s}")`, { label })
  return Number(s)
}

function assertRecord(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('invalid_config', `${label}: צפוי אובייקט`, { label })
}

function normalizeField(projectKey, fieldKey, raw) {
  if (raw != null) assertRecord(raw, `${projectKey}.${fieldKey}`)
  if (raw?.options != null) assertRecord(raw.options, `${projectKey}.${fieldKey}.options`)
  const def = FIELD_DEFS[fieldKey]
  const name = raw?.name ?? def.name
  if (typeof name !== 'string' || !name.trim()) fail('invalid_field_name', `${projectKey}.${fieldKey}: שם שדה ריק`, { projectKey, fieldKey })
  const id = raw?.id == null ? null : assertIdKind('field', raw.id, `${projectKey}.${fieldKey}.id`)
  const options = Object.create(null)
  for (const [oname, oid] of Object.entries(raw?.options ?? {})) options[oname] = assertIdKind('option', oid, `${projectKey}.${fieldKey}.options.${oname}`)
  return { key: fieldKey, type: def.type, name, id, options }
}

function normalizeProject(key, raw) {
  if (raw == null) fail('unknown_project', `חסרה הגדרת Project: ${key}`, { key })
  assertRecord(raw, `projects.${key}`)
  if (raw.fields != null) assertRecord(raw.fields, `projects.${key}.fields`)
  const number = parseNumber(raw.number, `projects.${key}.number`)
  const id = raw.id == null ? null : assertIdKind('project', raw.id, `projects.${key}.id`)
  const accepts = raw.accepts ?? null
  if (accepts != null && !Array.isArray(accepts)) fail('invalid_config', `${key}.accepts: צפוי מערך`, { key })
  if (accepts) for (const k of accepts) if (!KINDS.includes(k)) fail('unknown_kind', `סוג פריט לא מוכר: ${k}`, { kind: k })
  const fields = {}
  for (const [fk, def] of Object.entries(FIELD_DEFS)) if (def.in.includes(key)) fields[fk] = normalizeField(key, fk, raw.fields?.[fk])
  for (const fk of Object.keys(raw.fields ?? {})) if (!Object.hasOwn(fields, fk)) fail('unknown_field', `שדה לא מוכר ב-${key}: ${fk}`, { fieldKey: fk })
  const names = Object.values(fields).map((f) => f.name)
  const dup = names.find((n, i) => names.indexOf(n) !== i)
  if (dup !== undefined) fail('duplicate_field_name', `${key}: שם השדה "${dup}" מופיע פעמיים`, { name: dup })
  return { key, number, id, title: raw.title ?? DEFAULT_TITLES[key], accepts, fields }
}

function collectIds(project) {
  const out = []
  if (project.id) out.push(['project', project.id])
  for (const f of Object.values(project.fields)) {
    if (f.id) out.push(['field', f.id])
    for (const o of Object.values(f.options)) out.push(['option', o])
  }
  return out
}

/** מאמת ומנרמל אובייקט תצורה גולמי. מחזיר אובייקט קפוא. */
export function buildConfig(raw = {}) {
  assertRecord(raw, 'config')
  if (raw.projects != null) assertRecord(raw.projects, 'projects')
  if (raw.issueFields != null) assertRecord(raw.issueFields, 'issueFields')
  const org = raw.org ?? 'Otzaria'
  if (typeof org !== 'string' || !org.trim()) fail('invalid_org', 'שם הארגון ריק')
  const hasPrs = Boolean(raw.projects?.pullRequests)
  const mode = raw.mode ?? (hasPrs ? 'split' : 'single')
  if (!['single', 'split'].includes(mode)) fail('invalid_mode', `mode חייב להיות single או split (התקבל ${mode})`, { mode })
  if (mode === 'split' && !hasPrs) fail('incomplete_split_config', 'מצב split דורש הגדרה גם ל-Project של ה-PRs')
  if (mode === 'single' && hasPrs) fail('invalid_mode', 'הוגדר Project ל-PRs אבל mode הוא single')
  const issues = normalizeProject('issues', raw.projects?.issues)
  const projects = { issues }
  if (mode === 'split') {
    const prs = normalizeProject('pullRequests', raw.projects.pullRequests)
    if (prs.number === issues.number) fail('duplicate_project_number', `שני הלוחות מצביעים על Project מספר ${prs.number}`, { number: prs.number })
    const seen = new Map(collectIds(issues).map(([k, id]) => [`${k}:${id}`, 'issues']))
    for (const [k, id] of collectIds(prs)) if (seen.has(`${k}:${id}`)) fail('shared_id', `אותו מזהה (${k}) מוגדר בשני הלוחות: ${id}`, { kind: k, id })
    projects.pullRequests = prs
  }
  const issueFields = {}
  for (const fk of Object.keys(DEFAULT_ISSUE_FIELDS)) {
    const r = raw.issueFields?.[fk]
    if (r != null) assertRecord(r, `issueFields.${fk}`)
    if (r?.options != null) assertRecord(r.options, `issueFields.${fk}.options`)
    const name = r?.name ?? DEFAULT_ISSUE_FIELDS[fk]
    if (typeof name !== 'string' || !name.trim()) fail('invalid_field_name', `issueFields.${fk}: שם שדה ריק`, { fieldKey: fk })
    const options = Object.create(null)
    for (const [oname, oid] of Object.entries(r?.options ?? {})) options[oname] = assertIdKind('option', oid, `issueFields.${fk}.options.${oname}`)
    issueFields[fk] = { key: fk, name, id: r?.id == null ? null : assertIdKind('issueField', r.id, `issueFields.${fk}.id`), options }
  }
  return deepFreeze({ version: 2, mode, org, projects, issueFields })
}

/**
 * טוען תצורה מהסביבה. סדר עדיפויות: OTZ_PROJECTS_CONFIG (JSON) > OTZ_PROJECT_ISSUES_NUMBER/OTZ_PROJECT_PRS_NUMBER
 * > OTZ_PROJECT_NUMBER (הישן) > ברירת המחדל (Project 2 יחיד).
 */
export function loadProjectsConfig(env = process.env) {
  const json = env.OTZ_PROJECTS_CONFIG
  if (json && String(json).trim()) {
    let raw
    try { raw = JSON.parse(json) } catch { fail('invalid_json', 'OTZ_PROJECTS_CONFIG אינו JSON תקין') }
    return buildConfig(raw)
  }
  const issuesN = env.OTZ_PROJECT_ISSUES_NUMBER, prsN = env.OTZ_PROJECT_PRS_NUMBER
  const has = (v) => v != null && String(v).trim() !== ''
  if (has(prsN) && !has(issuesN)) fail('incomplete_split_config', 'הוגדר OTZ_PROJECT_PRS_NUMBER בלי OTZ_PROJECT_ISSUES_NUMBER')
  if (has(issuesN) && has(prsN)) {
    return buildConfig({ projects: { issues: { number: parseNumber(issuesN, 'OTZ_PROJECT_ISSUES_NUMBER') }, pullRequests: { number: parseNumber(prsN, 'OTZ_PROJECT_PRS_NUMBER') } } })
  }
  const single = has(issuesN) ? parseNumber(issuesN, 'OTZ_PROJECT_ISSUES_NUMBER')
    : has(env.OTZ_PROJECT_NUMBER) ? parseNumber(env.OTZ_PROJECT_NUMBER, 'OTZ_PROJECT_NUMBER') : LEGACY_PROJECT_NUMBER
  return buildConfig({ projects: { issues: { number: single } } })
}

// ---------- גישה ----------
/** ה-Project שאליו שייך פריט מסוג 'issue' או 'pr'. במצב single שניהם אותו אובייקט. */
export function projectForKind(cfg, kind) {
  const key = Object.hasOwn(KIND_TO_KEY, kind) ? KIND_TO_KEY[kind] : null
  if (!key) fail('unknown_kind', `סוג פריט לא מוכר: ${kind}`, { kind })
  return projectByKey(cfg, key)
}

export function projectByKey(cfg, key) {
  if (!PROJECT_KEYS.includes(key)) fail('unknown_project', `Project לא מוכר: ${key}`, { key })
  return cfg.projects[key] ?? (cfg.mode === 'single' ? cfg.projects.issues : fail('unknown_project', `Project לא מוגדר: ${key}`, { key }))
}

export const projectUrl = (cfg, key) => `https://github.com/orgs/${cfg.org}/projects/${projectByKey(cfg, key).number}`

/**
 * שורת ה-Project של פריט (issue או PR) מתוך `projectItems` שלו: רק של הלוח ששייך לסוג הפריט, רק של ארגון התצורה,
 * ואם מזהה ה-Project נקבע בתצורה — גם הוא חייב להתאים.
 */
export function findProjectItem(cfg, node, kind) {
  const p = projectForKind(cfg, kind)
  return (node?.projectItems?.nodes || []).find((n) => n?.project?.number === p.number
    && n.project.owner?.login === cfg.org
    && (!p.id || n.project.id === p.id)) ?? null
}

const FRAGMENT_BY_TYPE = Object.freeze({
  singleSelect: '... on ProjectV2ItemFieldSingleSelectValue{name optionId}',
  text: '... on ProjectV2ItemFieldTextValue{text}',
  date: '... on ProjectV2ItemFieldDateValue{date}',
})

/** קטע GraphQL של fieldValueByName לשדות המבוקשים, לפי השמות שבתצורה של אותו Project. */
export function fieldValueFragment(cfg, projectKey, fieldKeys) {
  const p = projectByKey(cfg, projectKey)
  return fieldKeys.map((k) => {
    const f = Object.hasOwn(p.fields, k) ? p.fields[k] : null
    if (!f) fail('unknown_field', `שדה לא מוכר: ${k}`, { fieldKey: k })
    const on = FRAGMENT_BY_TYPE[f.type]
    return `${k}:fieldValueByName(name:${JSON.stringify(f.name)}){${on}}`
  }).join('\n  ')
}

/** הקבועים הישנים של src/lib/devhub/projectFields.js, נגזרים מהתצורה (לשכבת תאימות). */
export function legacyConstants(cfg) {
  const p = projectByKey(cfg, 'issues')
  return {
    PROJECT_OWNER: cfg.org,
    PROJECT_NUMBER: p.number,
    PROJECT_URL: projectUrl(cfg, 'issues'),
    STATUS_FIELD: p.fields.status.name,
    AREA_FIELD: p.fields.area.name,
    WAITING_FIELD: p.fields.waiting.name,
    PRIORITY_FIELD: cfg.issueFields.priority.name,
  }
}

// ---------- מטא-דאטה חי: מזהים לפי Project ----------
/**
 * ממפה את שמות השדות שבתצורה למזהים של ה-Project החי (צומת GraphQL `projectV2 { id number fields { nodes {...} } }`).
 * לא זורק על חוסר התאמה: מחזיר problems, והקורא מחליט (בדיקת תקינות בעלייה, או סירוב לכתוב).
 */
export function resolveProjectMeta(projectCfg, live) {
  const problems = []
  const fields = {}
  if (projectCfg.id && live?.id !== projectCfg.id) problems.push({ code: 'project_id_mismatch', expected: projectCfg.id, actual: live?.id ?? null })
  if (live?.number && live.number !== projectCfg.number) problems.push({ code: 'project_number_mismatch', expected: projectCfg.number, actual: live.number })
  const byName = new Map((live?.fields?.nodes || []).filter((f) => f?.name).map((f) => [f.name, f]))
  for (const def of Object.values(projectCfg.fields)) {
    const f = byName.get(def.name)
    if (!f) { problems.push({ code: 'field_missing', field: def.key, name: def.name }); continue }
    if (def.id && def.id !== f.id) problems.push({ code: 'field_id_mismatch', field: def.key, expected: def.id, actual: f.id })
    const options = Object.fromEntries((f.options || []).map((o) => [o.name, o.id]))
    for (const [oname, oid] of Object.entries(def.options)) if (options[oname] !== oid) problems.push({ code: 'option_id_mismatch', field: def.key, option: oname, expected: oid, actual: options[oname] ?? null })
    fields[def.key] = { id: f.id, name: f.name, options }
  }
  return { projectKey: projectCfg.key, projectId: live?.id ?? null, fields, problems }
}

/**
 * Registry של מזהים חיים לשני הלוחות. כל תשובה נשלפת מה-Project של המפתח המבוקש בלבד.
 * @param live { issues: projectV2Node, pullRequests?: projectV2Node } — במצב single מספיק issues
 */
export function buildRegistry(cfg, live) {
  const keys = cfg.mode === 'single' ? ['issues'] : ['issues', 'pullRequests']
  const metas = {}
  for (const k of keys) {
    if (!live?.[k]) fail('live_missing', `חסר מידע חי על ה-Project: ${k}`, { key: k })
    metas[k] = resolveProjectMeta(projectByKey(cfg, k), live[k])
  }
  if (keys.length === 2) {
    if (metas.issues.projectId && metas.issues.projectId === metas.pullRequests.projectId) fail('shared_id', 'שני הלוחות מחזירים את אותו מזהה Project', { id: metas.issues.projectId })
    const ids = new Set(Object.values(metas.issues.fields).map((f) => f.id))
    for (const f of Object.values(metas.pullRequests.fields)) if (ids.has(f.id)) fail('shared_id', `אותו מזהה שדה בשני הלוחות: ${f.id}`, { id: f.id })
  }
  const meta = (pk) => {
    if (!PROJECT_KEYS.includes(pk)) fail('unknown_project', `Project לא מוכר: ${pk}`, { key: pk })
    return metas[cfg.mode === 'single' ? 'issues' : pk]
  }
  return Object.freeze({
    mode: cfg.mode,
    problems: Object.freeze(keys.flatMap((k) => metas[k].problems.map((p) => ({ project: k, ...p })))),
    projectId: (pk) => meta(pk).projectId,
    fieldId(pk, fieldKey) {
      const fields = meta(pk).fields
      const f = Object.hasOwn(fields, fieldKey) ? fields[fieldKey] : null
      if (!f) fail('field_missing', `השדה ${fieldKey} לא קיים ב-Project ${pk}`, { pk, fieldKey })
      return f.id
    },
    optionId(pk, fieldKey, optionName) {
      const fields = meta(pk).fields
      const f = Object.hasOwn(fields, fieldKey) ? fields[fieldKey] : null
      if (!f) fail('field_missing', `השדה ${fieldKey} לא קיים ב-Project ${pk}`, { pk, fieldKey })
      const id = Object.hasOwn(f.options, optionName) ? f.options[optionName] : null
      if (!id) fail('option_missing', `האפשרות "${optionName}" לא קיימת בשדה ${fieldKey} של ${pk}`, { pk, fieldKey, optionName })
      return id
    },
    /** מוודא שמזהה project/field/option שייך ל-Project של המפתח הזה (ולא ללוח השני). */
    assertOwnedBy(pk, kind, id) {
      if (!['project', 'field', 'option'].includes(kind)) fail('not_ownable_kind', `לא ניתן לבדוק בעלות על מזהה מסוג ${kind} בלי קריאה ל-API`, { kind })
      assertIdKind(kind, id, `${pk}.${kind}`)
      const m = meta(pk)
      const own = kind === 'project' ? m.projectId === id
        : kind === 'field' ? Object.values(m.fields).some((f) => f.id === id)
          : Object.values(m.fields).some((f) => Object.values(f.options).includes(id))
      if (!own) fail('foreign_id', `המזהה ${id} אינו שייך ל-Project ${pk}`, { pk, kind, id })
      return id
    },
  })
}
