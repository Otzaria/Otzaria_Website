/**
 * מחירון ותכונות המודלים של צ'אט ה-AI — לוגיקה טהורה (models.test.mjs).
 *
 * המחירים בדולר למיליון טוקנים, לפי המחירון הציבורי של Anthropic (נובמבר 2026). העלות שמחושבת כאן
 * היא הערכה (למכסות ולסטטיסטיקה), לא החיוב בפועל — החיוב בפועל נראה ב-Claude Console.
 *
 * fallbacks — האם לשלוח את פרמטר ה-fallbacks של השרת ("default"): כשהמודל מסרב מסיבת בטיחות, ה-API מריץ
 * את אותה בקשה במודל חלופי בתוך אותה קריאה. Haiku 5.5 — אין לו fallback בשרת.
 */

/** @typedef {{ id: string, label: string, input: number, output: number, cacheRead?: number, tier?: { above: number, input: number, output: number }, fallbacks: boolean, enabledByDefault: boolean, description: string }} ModelInfo */

/** @type {ModelInfo[]} */
export const BUILTIN_MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', input: 4, output: 20, cacheRead: 0.2, fallbacks: true, enabledByDefault: true, description: 'המודל המומלץ: חכם ומדויק, לרוב המשימות' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', input: 2, output: 10, cacheRead: 0.1, fallbacks: true, enabledByDefault: true, description: 'מהיר וזול יותר, טוב לעבודה יומיומית' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', input: 0.1, output: 0.5, tier: { above: 100_000, input: 0.5, output: 2.5 }, fallbacks: false, enabledByDefault: true, description: 'המהיר והזול ביותר, לשאלות פשוטות' },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2', input: 8, output: 40, cacheRead: 0.2, fallbacks: true, enabledByDefault: false, description: 'המודל החזק ביותר, יקר — למשימות מורכבות במיוחד' },
  { id: 'claude-opus-5', label: 'Claude Opus 5', input: 5, output: 25, fallbacks: true, enabledByDefault: false, description: 'הדור הקודם של Opus' },
  { id: 'claude-opus-4-8', label: 'Claude Opus 4.8', input: 5, output: 25, fallbacks: false, enabledByDefault: false, description: 'דור קודם' },
]

export const DEFAULT_MODEL_ID = 'claude-opus-5-5'
/** המודל ליצירת כותרת אוטומטית — זול ומהיר */
export const TITLE_MODEL_ID = 'claude-haiku-5-5'
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max']
/** חיפוש ברשת: 10 דולר לכל 1,000 חיפושים */
export const WEB_SEARCH_USD = 10 / 1000
/** כתיבה למטמון (TTL של 5 דקות) — פי 1.25 ממחיר הקלט */
const CACHE_WRITE_MULTIPLIER = 1.25
/** קריאה מהמטמון כשאין מחיר מפורש — עשירית ממחיר הקלט */
const CACHE_READ_MULTIPLIER = 0.1

const BY_ID = new Map(BUILTIN_MODELS.map((m) => [m.id, m]))

/** @param {string} id */
export function builtinModel(id) {
  return BY_ID.get(id) || null
}

/**
 * רשימת המודלים כפי שהמנהל הגדיר, משולבת במחירון המובנה. רשומה שמורה דורסת label/enabled/effort;
 * מודל מובנה שאינו ברשימה השמורה — נוסף עם ברירות המחדל שלו (כך מודל חדש במחירון מופיע במסך הניהול).
 * @param {Array<{id:string,label?:string,enabled?:boolean,effort?:string,inputPrice?:number|null,outputPrice?:number|null}>|undefined|null} saved
 * @returns {Array<ModelInfo & { enabled: boolean, effort: string, builtin: boolean }>}
 */
export function resolveModels(saved) {
  const list = Array.isArray(saved) ? saved : []
  const seen = new Set()
  const out = []
  for (const entry of list) {
    if (!entry?.id || seen.has(entry.id)) continue
    seen.add(entry.id)
    const base = BY_ID.get(entry.id)
    out.push({
      ...(base || { id: entry.id, label: entry.id, input: 0, output: 0, fallbacks: false, enabledByDefault: false, description: '' }),
      label: entry.label || base?.label || entry.id,
      input: numberOr(entry.inputPrice, base?.input ?? 0),
      output: numberOr(entry.outputPrice, base?.output ?? 0),
      enabled: entry.enabled !== false,
      effort: EFFORT_LEVELS.includes(entry.effort) ? entry.effort : 'medium',
      builtin: Boolean(base),
    })
  }
  for (const base of BUILTIN_MODELS) {
    if (seen.has(base.id)) continue
    out.push({ ...base, enabled: base.enabledByDefault, effort: 'medium', builtin: true })
  }
  return out
}

function numberOr(v, fallback) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback
}

/** האם מזהה מודל תקין (רק אותיות קטנות, ספרות, נקודה ומקף) — להוספת מודל חדש במסך הניהול */
export function isValidModelId(id) {
  return typeof id === 'string' && /^claude-[a-z0-9.-]{2,60}$/.test(id)
}

/**
 * המודל לבקשה: המבוקש אם הוא מופעל, אחרת ברירת המחדל (אם מופעלת), אחרת הראשון המופעל; null — אין אף מודל מופעל.
 * @param {ReturnType<typeof resolveModels>} models
 * @param {string|null|undefined} requested
 * @param {string|null|undefined} defaultId
 */
export function pickModel(models, requested, defaultId) {
  const enabled = models.filter((m) => m.enabled)
  return enabled.find((m) => m.id === requested) || enabled.find((m) => m.id === defaultId) || enabled[0] || null
}

/**
 * עלות משוערת של קריאה אחת, בדולר.
 * @param {{ input: number, output: number, cacheRead?: number, tier?: { above: number, input: number, output: number } } | null} pricing
 * @param {{ inputTokens?: number, outputTokens?: number, cacheReadTokens?: number, cacheWriteTokens?: number, webSearches?: number }} usage
 */
export function estimateCostUsd(pricing, usage) {
  const u = {
    inputTokens: nonNeg(usage?.inputTokens),
    outputTokens: nonNeg(usage?.outputTokens),
    cacheReadTokens: nonNeg(usage?.cacheReadTokens),
    cacheWriteTokens: nonNeg(usage?.cacheWriteTokens),
    webSearches: nonNeg(usage?.webSearches),
  }
  if (!pricing) return round6(u.webSearches * WEB_SEARCH_USD)
  const promptTokens = u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens
  const useTier = pricing.tier && promptTokens > pricing.tier.above
  const inPrice = useTier ? pricing.tier.input : pricing.input
  const outPrice = useTier ? pricing.tier.output : pricing.output
  const readPrice = useTier || pricing.cacheRead == null ? inPrice * CACHE_READ_MULTIPLIER : pricing.cacheRead
  const cost =
    (u.inputTokens * inPrice +
      u.cacheWriteTokens * inPrice * CACHE_WRITE_MULTIPLIER +
      u.cacheReadTokens * readPrice +
      u.outputTokens * outPrice) / 1_000_000 +
    u.webSearches * WEB_SEARCH_USD
  return round6(cost)
}

/**
 * שדות הצריכה מתוך usage של תשובת ה-API (שמות ה-API → שמות פנימיים).
 * @param {any} apiUsage
 */
export function usageFromApi(apiUsage) {
  return {
    inputTokens: nonNeg(apiUsage?.input_tokens),
    outputTokens: nonNeg(apiUsage?.output_tokens),
    cacheReadTokens: nonNeg(apiUsage?.cache_read_input_tokens),
    cacheWriteTokens: nonNeg(apiUsage?.cache_creation_input_tokens),
    webSearches: nonNeg(apiUsage?.server_tool_use?.web_search_requests),
  }
}

/** סכום שתי רשומות צריכה */
export function addUsage(a, b) {
  return {
    inputTokens: nonNeg(a?.inputTokens) + nonNeg(b?.inputTokens),
    outputTokens: nonNeg(a?.outputTokens) + nonNeg(b?.outputTokens),
    cacheReadTokens: nonNeg(a?.cacheReadTokens) + nonNeg(b?.cacheReadTokens),
    cacheWriteTokens: nonNeg(a?.cacheWriteTokens) + nonNeg(b?.cacheWriteTokens),
    webSearches: nonNeg(a?.webSearches) + nonNeg(b?.webSearches),
    costUsd: round6(nonNeg(a?.costUsd) + nonNeg(b?.costUsd)),
  }
}

function nonNeg(v) {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0
}

function round6(v) {
  return Math.round(v * 1e6) / 1e6
}
