/**
 * הגדרות מערכת ה-AI (מסמך יחיד ב-AiSettings) ולקוח ה-Anthropic SDK.
 *
 * מפתח ה-API: ANTHROPIC_API_KEY מ-env גובר (מנוהל בשרת, לא נערך במסך); אחרת המפתח המוצפן שהמנהל הזין.
 * המפתח לא יוצא מהשרת ולא נכתב ללוג.
 */
import { createHash } from 'crypto'
import Anthropic from '@anthropic-ai/sdk'
import connectDB from '@/lib/db'
import AiSettings from '@/models/AiSettings'
import { resolveModels, DEFAULT_MODEL_ID } from './models.js'
import { secretsKey, encryptSecret, decryptSecret, secretHint } from './secrets.js'

/** ההגדרות (lean), עם ברירות מחדל כשעוד לא נשמרו */
export async function getAiSettings() {
  await connectDB()
  const doc = await AiSettings.findOne({ key: 'main' }).lean()
  if (doc) return doc
  const created = await AiSettings.findOneAndUpdate({ key: 'main' }, { $setOnInsert: { key: 'main' } }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }).lean()
  return created
}

/** רשימת המודלים המלאה (מחירון + הגדרות המנהל) */
export function settingsModels(settings) {
  return resolveModels(settings?.models)
}

export function settingsDefaultModel(settings) {
  return settings?.defaultModel || DEFAULT_MODEL_ID
}

/** מקור מפתח ה-API: env | db | null */
export function apiKeySource(settings) {
  if ((process.env.ANTHROPIC_API_KEY || '').trim()) return 'env'
  return settings?.apiKeyEncrypted ? 'db' : null
}

/** @returns {string | null} */
export function getApiKey(settings) {
  const env = (process.env.ANTHROPIC_API_KEY || '').trim()
  if (env) return env
  return decryptSecret(settings?.apiKeyEncrypted, secretsKey())
}

export function getAdminApiKey(settings) {
  const env = (process.env.ANTHROPIC_ADMIN_API_KEY || '').trim()
  if (env) return env
  return decryptSecret(settings?.adminApiKeyEncrypted, secretsKey())
}

let cachedClient = null

/** לקוח SDK למפתח הנוכחי (נבנה מחדש כשהמפתח מתחלף); null כשאין מפתח */
export function getAnthropicClient(settings) {
  const apiKey = getApiKey(settings)
  if (!apiKey) return null
  // משווים טביעת SHA-256 ולא את המפתח עצמו (ולא שומרים את המפתח הגלוי בזיכרון המטמון)
  const fingerprint = createHash('sha256').update(apiKey).digest('hex')
  if (cachedClient?.fingerprint !== fingerprint) {
    // timeout: 15 דקות — תשובות ארוכות עם חשיבה; maxRetries: ה-SDK מנסה שוב בעצמו בשגיאות זמניות
    cachedClient = { fingerprint, client:new Anthropic({ apiKey, timeout: 15 * 60 * 1000, maxRetries: 2 }) }
  }
  return cachedClient.client
}

/**
 * שמירת מפתח API חדש (מוצפן). value ריק — מחיקת המפתח השמור.
 * @param {{ field: 'api'|'admin', value: string, userName: string }} p
 */
export async function saveApiKey({ field, value, userName }) {
  await connectDB()
  const key = secretsKey()
  const trimmed = String(value || '').trim()
  const enc = trimmed ? encryptSecret(trimmed, key) : null
  const hint = trimmed ? secretHint(trimmed) : null
  const update =
    field === 'admin'
      ? { adminApiKeyEncrypted: enc, adminApiKeyHint: hint }
      : { apiKeyEncrypted: enc, apiKeyHint: hint, apiKeyUpdatedAt: new Date(), apiKeyUpdatedByName: userName, lastConnectionCheck: { ok: null, at: null, message: null } }
  await AiSettings.updateOne({ key: 'main' }, { $set: update }, { upsert: true })
}

/** עדכון שדות הגדרה רגילים (כבר אחרי בדיקה בראוט) */
export async function updateAiSettings(fields) {
  await connectDB()
  await AiSettings.updateOne({ key: 'main' }, { $set: fields }, { upsert: true })
  return getAiSettings()
}

/** התצוגה הבטוחה של ההגדרות למסך הניהול — בלי שום סוד */
export function publicSettings(settings) {
  return {
    apiKey: { source: apiKeySource(settings), hint: apiKeySource(settings) === 'env' ? secretHint(process.env.ANTHROPIC_API_KEY) : settings?.apiKeyHint || null, updatedAt: settings?.apiKeyUpdatedAt || null, updatedByName: settings?.apiKeyUpdatedByName || null },
    adminApiKey: { configured: Boolean(getAdminApiKey(settings)), source: (process.env.ANTHROPIC_ADMIN_API_KEY || '').trim() ? 'env' : settings?.adminApiKeyEncrypted ? 'db' : null, hint: settings?.adminApiKeyHint || null },
    encryptionKeyConfigured: Boolean((process.env.AI_SECRETS_KEY || '').trim()),
    lastConnectionCheck: settings?.lastConnectionCheck || null,
    defaultModel: settingsDefaultModel(settings),
    models: settingsModels(settings),
    webTools: settings?.webTools !== false,
    githubTools: settings?.githubTools !== false,
    defaultSessionLimitUsd: settings?.defaultSessionLimitUsd ?? 2,
    defaultWeeklyLimitUsd: settings?.defaultWeeklyLimitUsd ?? 10,
    monthlyBudgetUsd: settings?.monthlyBudgetUsd ?? 100,
    privateRepoAllowlist: settings?.privateRepoAllowlist || [],
    extraInstructions: settings?.extraInstructions || '',
  }
}
