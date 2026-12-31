// לשונית "מודלים" — הטיוטה שבטופס: המרה מההגדרות, בדיקה, הוספה/הסרה של מודל מותאם, והגוף לשמירה.
// לוגיקה טהורה (modelsDraft.test.js). הבדיקה הסופית — בשרת (src/lib/ai/adminSettings.js); כאן רק כדי להראות
// שגיאה ליד השדה לפני השליחה.
import { isValidModelId } from '../../../lib/ai/models.js'
import { parseMoneyInput } from '../../../lib/ai/adminFormat.js'

export const MAX_PRICE = 1000
export const MAX_LABEL = 80

/**
 * @param {Array<{ id: string, label: string, enabled: boolean, effort: string, input: number, output: number, builtin: boolean, description?: string }>} models
 * @param {string} defaultModel
 */
export function toDraft(models, defaultModel) {
  return {
    defaultModel,
    models: (models || []).map((m) => ({
      id: m.id,
      label: m.label,
      enabled: m.enabled,
      effort: m.effort,
      input: String(m.input),
      output: String(m.output),
      builtin: m.builtin,
      description: m.description || '',
    })),
  }
}

/** האם שתי טיוטות זהות (לזיהוי "יש שינויים") */
export function sameDraft(a, b) {
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * שגיאות בטיוטה: לכל מודל — השדות השגויים; general — שגיאה כללית (אין מודל מופעל, ברירת מחדל כבויה).
 * @returns {{ byModel: Record<string, { label?: string, input?: string, output?: string }>, general: string | null }}
 */
export function draftErrors(draft) {
  const byModel = {}
  for (const m of draft.models) {
    const e = {}
    if (m.label.trim().length > MAX_LABEL) e.label = `עד ${MAX_LABEL} תווים`
    for (const key of ['input', 'output']) {
      const v = parseMoneyInput(m[key], MAX_PRICE)
      if (v === null || Number.isNaN(v)) e[key] = `מחיר בין 0 ל-${MAX_PRICE}`
    }
    if (Object.keys(e).length) byModel[m.id] = e
  }
  let general = null
  const def = draft.models.find((m) => m.id === draft.defaultModel)
  if (!draft.models.some((m) => m.enabled)) general = 'חייב להישאר לפחות מודל מופעל אחד.'
  else if (!def) general = 'בחרו מודל ברירת מחדל.'
  else if (!def.enabled) general = `מודל ברירת המחדל (${def.label}) חייב להיות מופעל.`
  return { byModel, general }
}

/** הגוף לשמירה (PUT settings) — אחרי שאין שגיאות */
export function toPayload(draft) {
  return {
    defaultModel: draft.defaultModel,
    models: draft.models.map((m) => ({
      id: m.id,
      label: m.label.trim(),
      enabled: m.enabled,
      effort: m.effort,
      inputPrice: parseMoneyInput(m.input, MAX_PRICE),
      outputPrice: parseMoneyInput(m.output, MAX_PRICE),
    })),
  }
}

/**
 * הוספת מודל מותאם — נוסף מופעל (המנהל מוסיף אותו כדי להשתמש בו); נשמר רק בלחיצה על "שמור שינויים".
 * @param {ReturnType<typeof toDraft>} draft
 * @param {{ id: string, label: string, input: string, output: string }} form
 * @returns {{ draft: ReturnType<typeof toDraft>, errors: null } | { draft: null, errors: Record<string, string> }}
 */
export function addCustomModel(draft, form) {
  const id = form.id.trim()
  const errors = {}
  if (!isValidModelId(id)) errors.id = 'מזהה מתחיל ב-claude- ומכיל רק אותיות קטנות באנגלית, ספרות, נקודה ומקף.'
  else if (draft.models.some((m) => m.id === id)) errors.id = 'המודל כבר ברשימה.'
  if (form.label.trim().length > MAX_LABEL) errors.label = `עד ${MAX_LABEL} תווים`
  for (const key of ['input', 'output']) {
    const v = parseMoneyInput(form[key], MAX_PRICE)
    if (v === null || Number.isNaN(v)) errors[key] = `חובה: מחיר בין 0 ל-${MAX_PRICE} דולר למיליון טוקנים`
  }
  if (Object.keys(errors).length) return { draft: null, errors }
  return {
    errors: null,
    draft: {
      ...draft,
      models: [...draft.models, { id, label: form.label.trim() || id, enabled: true, effort: 'medium', input: form.input.trim(), output: form.output.trim(), builtin: false, description: '' }],
    },
  }
}

/** הסרת מודל מותאם (מובנה — אי אפשר; ברירת המחדל — אי אפשר) */
export function removeCustomModel(draft, id) {
  const m = draft.models.find((x) => x.id === id)
  if (!m || m.builtin || draft.defaultModel === id) return draft
  return { ...draft, models: draft.models.filter((x) => x.id !== id) }
}

/** עדכון שדה של מודל אחד */
export function updateModel(draft, id, patch) {
  return { ...draft, models: draft.models.map((m) => (m.id === id ? { ...m, ...patch } : m)) }
}
