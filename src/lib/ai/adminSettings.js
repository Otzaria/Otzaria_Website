/**
 * מסך ניהול ה-AI — בדיקת עדכון ההגדרות (PUT /api/admin/ai/settings). לוגיקה טהורה (adminSettings.test.mjs):
 * בלי DB ובלי '@/' — הראוט טוען את ההגדרות ואת רשימת המאגרים, וכאן רק מחליטים מה מותר ומה השתנה.
 *
 * עקרונות:
 * - רק שדות מוכרים; שדה לא מוכר (למשל ניסיון לשלוח מפתח API כאן) — שגיאה, לא התעלמות שקטה.
 * - מודל מובנה (מהמחירון) אי אפשר להסיר — רק להשבית; מודל מותאם — אפשר להשבית או להסיר (חוץ מברירת המחדל).
 * - מחיר של מודל מובנה ששווה למחירון נשמר null, כדי שעדכון מחירון בקוד יחול גם עליו.
 * - ברירת המחדל חייבת להיות מודל מופעל, ותמיד נשאר לפחות מודל מופעל אחד.
 * - פרטי היומן (audit) — רק מה שהשתנה, ובלי שום סוד (הוראות נוספות — אורך בלבד).
 */
import { BUILTIN_MODELS, EFFORT_LEVELS, isValidModelId, resolveModels, DEFAULT_MODEL_ID } from './models.js'

export const LIMITS = {
  sessionUsd: 1000,
  weeklyUsd: 5000,
  monthlyBudgetUsd: 100000,
  pricePerMillion: 1000,
  extraInstructions: 4000,
  modelLabel: 80,
  models: 40,
  allowlist: 200,
}

const SETTINGS_FIELDS = new Set([
  'expectedUpdatedAt', 'defaultModel', 'models', 'webTools', 'githubTools',
  'defaultSessionLimitUsd', 'defaultWeeklyLimitUsd', 'monthlyBudgetUsd', 'extraInstructions', 'privateRepoAllowlist',
])
const MODEL_FIELDS = new Set(['id', 'label', 'enabled', 'effort', 'inputPrice', 'outputPrice'])
const BUILTIN_BY_ID = new Map(BUILTIN_MODELS.map((m) => [m.id, m]))

const fail = (error, status = 400) => ({ ok: false, status, error })

/** סכום בדולרים: מספר סופי, 0 ומעלה, עד max; מעוגל לסנטים. null — לא תקין */
export function parseUsd(value, max) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max) return null
  return Math.round(value * 100) / 100
}

/** מחיר למיליון טוקנים: מספר 0..max (עד 4 ספרות אחרי הנקודה). undefined — לא תקין */
function parsePrice(value) {
  if (value === null || value === undefined || value === '') return null
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > LIMITS.pricePerMillion) return undefined
  return Math.round(value * 10000) / 10000
}

/**
 * בדיקת רשימת המודלים שהמנהל שלח.
 * @param {unknown} list
 * @returns {{ ok: true, entries: Array<{id:string,label:string,enabled:boolean,effort:string,inputPrice:number|null,outputPrice:number|null}> } | { ok: false, status: number, error: string }}
 */
export function validateModels(list) {
  if (!Array.isArray(list)) return fail('רשימת המודלים אינה תקינה')
  if (list.length > LIMITS.models) return fail(`אפשר להגדיר עד ${LIMITS.models} מודלים`)
  const seen = new Set()
  const entries = []
  for (const raw of list) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail('רשימת המודלים אינה תקינה')
    const unknown = Object.keys(raw).find((k) => !MODEL_FIELDS.has(k))
    if (unknown) return fail(`שדה לא מוכר במודל: ${unknown}`)
    const id = typeof raw.id === 'string' ? raw.id.trim() : ''
    const base = BUILTIN_BY_ID.get(id)
    if (!base && !isValidModelId(id)) return fail(`מזהה מודל לא תקין: "${id.slice(0, 80)}". מזהה מתחיל ב-claude- ומכיל רק אותיות קטנות באנגלית, ספרות, נקודה ומקף.`)
    if (seen.has(id)) return fail(`המודל ${id} מופיע פעמיים`)
    seen.add(id)

    if (raw.label !== undefined && raw.label !== null && typeof raw.label !== 'string') return fail(`שם התצוגה של ${id} אינו תקין`)
    const label = String(raw.label ?? '').trim()
    if (label.length > LIMITS.modelLabel) return fail(`שם התצוגה של ${id} ארוך מדי (עד ${LIMITS.modelLabel} תווים)`)
    if (raw.enabled !== undefined && typeof raw.enabled !== 'boolean') return fail(`מצב ההפעלה של ${id} אינו תקין`)
    const effort = raw.effort === undefined ? 'medium' : raw.effort
    if (!EFFORT_LEVELS.includes(effort)) return fail(`רמת המאמץ של ${id} אינה תקינה`)

    let inputPrice = parsePrice(raw.inputPrice)
    let outputPrice = parsePrice(raw.outputPrice)
    if (inputPrice === undefined || outputPrice === undefined) return fail(`המחיר של ${id} אינו תקין (מספר בין 0 ל-${LIMITS.pricePerMillion} דולר למיליון טוקנים)`)
    if (base) {
      if (inputPrice === base.input) inputPrice = null
      if (outputPrice === base.output) outputPrice = null
    } else if (inputPrice === null || outputPrice === null) {
      return fail(`למודל מותאם (${id}) חובה להזין מחיר קלט ומחיר פלט, כדי שהמכסות והסטטיסטיקה יחושבו נכון`)
    }
    entries.push({ id, label: label || base?.label || id, enabled: raw.enabled !== false, effort, inputPrice, outputPrice })
  }
  const missing = BUILTIN_MODELS.find((m) => !seen.has(m.id))
  if (missing) return fail(`אי אפשר להסיר את המודל המובנה ${missing.label} — אפשר רק להשבית אותו`)
  if (!entries.some((e) => e.enabled)) return fail('חייב להישאר לפחות מודל מופעל אחד')
  return { ok: true, entries }
}

/** השינויים ברשימת המודלים — ליומן: נוספו, הוסרו, ולכל מודל השדות שהשתנו */
export function diffModels(beforeSaved, afterEntries) {
  const before = new Map(resolveModels(beforeSaved).map((m) => [m.id, m]))
  const after = new Map(resolveModels(afterEntries).map((m) => [m.id, m]))
  const added = [...after.keys()].filter((id) => !before.has(id))
  const removed = [...before.keys()].filter((id) => !after.has(id))
  const changed = {}
  for (const [id, a] of after) {
    const b = before.get(id)
    if (!b) continue
    const fields = {}
    for (const [key, field] of [['label', 'label'], ['enabled', 'enabled'], ['effort', 'effort'], ['input', 'inputPrice'], ['output', 'outputPrice']]) {
      if (b[key] !== a[key]) fields[field] = { from: b[key], to: a[key] }
    }
    if (Object.keys(fields).length) changed[id] = fields
  }
  return { added, removed, changed, hasChanges: added.length > 0 || removed.length > 0 || Object.keys(changed).length > 0 }
}

/**
 * רשימת המאגרים הפרטיים המותרים: שמות תקינים, בלי כפילויות. שמות שכבר ברשימה הנוכחית נשמרים בלי בדיקה
 * נוספת (הסרה אפשרית תמיד, גם כש-GitHub לא זמין); שמות חדשים — newNames, לבדיקה מול רשימת המאגרים.
 * @returns {{ ok: true, names: string[], newNames: string[], removed: string[] } | { ok: false, status: number, error: string }}
 */
export function normalizeAllowlist(input, current) {
  if (!Array.isArray(input)) return fail('רשימת המאגרים אינה תקינה')
  if (input.length > LIMITS.allowlist) return fail(`אפשר לאשר עד ${LIMITS.allowlist} מאגרים פרטיים`)
  const currentByLower = new Map((current || []).map((n) => [String(n).toLowerCase(), String(n)]))
  const seen = new Set()
  const names = []
  const newNames = []
  for (const raw of input) {
    const name = typeof raw === 'string' ? raw.trim() : ''
    if (!/^[A-Za-z0-9._-]{1,100}$/.test(name)) return fail(`שם מאגר לא תקין: "${String(raw).slice(0, 80)}"`)
    const lower = name.toLowerCase()
    if (seen.has(lower)) continue
    seen.add(lower)
    if (currentByLower.has(lower)) names.push(currentByLower.get(lower))
    else {
      names.push(name)
      newNames.push(name)
    }
  }
  const removed = [...currentByLower.entries()].filter(([lower]) => !seen.has(lower)).map(([, n]) => n)
  return { ok: true, names, newNames, removed }
}

/**
 * שמות חדשים ברשימת ההיתר חייבים להיות מאגרים פרטיים של הארגון. מחזיר את הרשימה עם השמות הקנוניים (רישיות כמו ב-GitHub).
 * @param {string[]} names  כל הרשימה (אחרי normalizeAllowlist)
 * @param {string[]} newNames
 * @param {Array<{ name: string, private: boolean }>} repos
 */
export function checkPrivateRepos(names, newNames, repos) {
  const byLower = new Map((repos || []).map((r) => [String(r.name).toLowerCase(), r]))
  const fresh = new Set(newNames.map((n) => n.toLowerCase()))
  const out = []
  for (const name of names) {
    const lower = name.toLowerCase()
    if (!fresh.has(lower)) {
      out.push(name)
      continue
    }
    const repo = byLower.get(lower)
    if (!repo) return fail(`המאגר ${name} לא נמצא בארגון (או שלבוט אין גישה אליו)`)
    if (!repo.private) return fail(`המאגר ${repo.name} ציבורי — מאגרים ציבוריים מותרים תמיד, ואין צורך לאשר אותם`)
    out.push(repo.name)
  }
  return { ok: true, names: out }
}

const sameList = (a, b) => a.length === b.length && a.every((v, i) => v === b[i])

/**
 * בדיקת גוף ה-PUT מול ההגדרות הנוכחיות.
 * @param {unknown} body
 * @param {any} settings  מסמך ההגדרות הנוכחי (lean)
 * @returns {{ ok: false, status: number, error: string } | { ok: true, update: Record<string, any>, expectedUpdatedAt: Date | null,
 *   allowlist: null | { names: string[], newNames: string[], removed: string[] },
 *   audit: { models: any | null, general: any | null } }}
 *   allowlist — כשנשלחה רשימת מאגרים: הראוט בודק את newNames מול GitHub (checkPrivateRepos) ומשלים update/audit.
 */
export function validateSettingsPatch(body, settings) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail('גוף הבקשה אינו תקין')
  const unknown = Object.keys(body).find((k) => !SETTINGS_FIELDS.has(k))
  if (unknown) return fail(`שדה לא מוכר: ${unknown}`)

  let expectedUpdatedAt = null
  if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== null) {
    const d = new Date(body.expectedUpdatedAt)
    if (typeof body.expectedUpdatedAt !== 'string' || Number.isNaN(d.getTime())) return fail('גרסת ההגדרות אינה תקינה')
    expectedUpdatedAt = d
  }

  const update = {}
  const general = {}
  let modelsAudit = null

  // מודלים וברירת מחדל
  let models = resolveModels(settings?.models)
  if (body.models !== undefined) {
    const r = validateModels(body.models)
    if (!r.ok) return r
    const diff = diffModels(settings?.models, r.entries)
    if (diff.hasChanges) {
      update.models = r.entries
      modelsAudit = { added: diff.added, removed: diff.removed, changed: diff.changed }
    }
    models = resolveModels(r.entries)
  }
  const currentDefault = settings?.defaultModel || DEFAULT_MODEL_ID
  let defaultModel = currentDefault
  if (body.defaultModel !== undefined) {
    if (typeof body.defaultModel !== 'string' || !body.defaultModel.trim()) return fail('מודל ברירת המחדל אינו תקין')
    defaultModel = body.defaultModel.trim()
  }
  const chosen = models.find((m) => m.id === defaultModel)
  if (body.defaultModel !== undefined || body.models !== undefined) {
    if (!chosen) return fail(`המודל ${defaultModel.slice(0, 80)} אינו ברשימת המודלים`)
    if (!chosen.enabled) return fail(`מודל ברירת המחדל (${chosen.label}) חייב להיות מופעל`)
  }
  if (defaultModel !== currentDefault) {
    update.defaultModel = defaultModel
    modelsAudit = { ...(modelsAudit || {}), defaultModel: { from: currentDefault, to: defaultModel } }
  }

  // כללי
  for (const key of ['webTools', 'githubTools']) {
    if (body[key] === undefined) continue
    if (typeof body[key] !== 'boolean') return fail('ערך המתג אינו תקין')
    const from = settings?.[key] !== false
    if (body[key] !== from) {
      update[key] = body[key]
      general[key] = { from, to: body[key] }
    }
  }
  const money = [
    ['defaultSessionLimitUsd', LIMITS.sessionUsd, 'מכסת ברירת המחדל לסשן', 2],
    ['defaultWeeklyLimitUsd', LIMITS.weeklyUsd, 'מכסת ברירת המחדל השבועית', 10],
    ['monthlyBudgetUsd', LIMITS.monthlyBudgetUsd, 'תקרת ההוצאה החודשית', 100],
  ]
  for (const [key, max, label, def] of money) {
    if (body[key] === undefined) continue
    const v = parseUsd(body[key], max)
    if (v === null) return fail(`${label} חייבת להיות מספר בין 0 ל-${max.toLocaleString('en-US')} דולר`)
    const from = settings?.[key] ?? def
    if (v !== from) {
      update[key] = v
      general[key] = { from, to: v }
    }
  }
  if (body.extraInstructions !== undefined) {
    if (typeof body.extraInstructions !== 'string') return fail('ההוראות הנוספות אינן תקינות')
    const text = body.extraInstructions.replace(/\r\n/g, '\n').trim()
    if (text.length > LIMITS.extraInstructions) return fail(`ההוראות הנוספות ארוכות מדי (עד ${LIMITS.extraInstructions.toLocaleString('en-US')} תווים)`)
    const from = settings?.extraInstructions || ''
    if (text !== from) {
      update.extraInstructions = text
      general.extraInstructions = { fromLength: from.length, toLength: text.length }
    }
  }

  // מאגרים
  let allowlist = null
  if (body.privateRepoAllowlist !== undefined) {
    const r = normalizeAllowlist(body.privateRepoAllowlist, settings?.privateRepoAllowlist)
    if (!r.ok) return r
    if (r.newNames.length || r.removed.length || !sameList(r.names, settings?.privateRepoAllowlist || [])) allowlist = r
  }

  return {
    ok: true,
    update,
    expectedUpdatedAt,
    allowlist,
    audit: { models: modelsAudit, general: Object.keys(general).length ? general : null },
  }
}
