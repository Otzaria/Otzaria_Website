/**
 * מסך ניהול ה-AI — השכבה מול ה-DB ומול Anthropic (הראוטים תחת src/app/api/admin/ai/**). ההחלטות עצמן
 * (מה מותר, מה השתנה, איך מעצבים) — בקבצים הטהורים admin*.js. כל מה שכאן מיועד למנהל כללי בלבד.
 *
 * סודות: מפתחות ה-API לא יוצאים מכאן לעולם — רק רמז ("…1234") ומקור (env/db). גם שגיאות של ה-SDK לא
 * נכתבות ללוג כאובייקט — רק סוג וקוד סטטוס.
 */
import mongoose from 'mongoose'
import Anthropic, { APIConnectionError, APIConnectionTimeoutError } from '@anthropic-ai/sdk'
import { createHash } from 'crypto'
import connectDB from '@/lib/db'
import AiSettings from '@/models/AiSettings'
import AiUsage from '@/models/AiUsage'
import AiUserLimit from '@/models/AiUserLimit'
import AiAuditLog from '@/models/AiAuditLog'
import AiConversation from '@/models/AiConversation'
import AiMessage from '@/models/AiMessage'
import User from '@/models/User'
import { ROLES, ROLE_LABELS, getRoles, roleQuery, hasAiChatAccess } from '@/lib/roles'
import { getAiSettings, publicSettings, apiKeySource, getApiKey, getAdminApiKey, getAnthropicClient, settingsModels, settingsDefaultModel } from './settings.js'
import { secretHint } from './secrets.js'
import { githubConfigured } from './githubApi.js'
import { EFFORT_LEVELS } from './models.js'
import { effectiveLimits, quotaStatus, currentWindow, SESSION_MS, WEEK_MS, monthStart } from './quota.js'
import { getMonthlySpend } from './usageStore.js'
import { LIMITS } from './adminSettings.js'
import { anthropicErrorMessage, connectionOkMessage } from './adminProvider.js'
import { usagePipeline, shapeUsageStats, summarizePlatformCost, platformCostStart } from './adminStats.js'
import { limitSnapshot } from './adminUsers.js'

const envSet = (name) => Boolean((process.env[name] || '').trim())

/** מקור כל אחד מהמפתחות — לבדיקת בקשת שמירה */
export function keySources(settings) {
  return {
    api: apiKeySource(settings),
    admin: envSet('ANTHROPIC_ADMIN_API_KEY') ? 'env' : settings?.adminApiKeyEncrypted ? 'db' : null,
  }
}

/**
 * תצוגת ההגדרות למסך הניהול: publicSettings (בלי סודות) + מה שהמסך צריך בנוסף.
 * decryptable=false — יש מפתח שמור אבל אי אפשר לפענח אותו (מפתח ההצפנה בשרת הוחלף): צריך להזין מחדש.
 */
export function adminSettingsView(settings) {
  const base = publicSettings(settings)
  const sources = keySources(settings)
  return {
    ...base,
    apiKey: { ...base.apiKey, decryptable: sources.api === 'db' ? Boolean(getApiKey(settings)) : null },
    adminApiKey: {
      ...base.adminApiKey,
      source: sources.admin,
      hint: sources.admin === 'env' ? secretHint(process.env.ANTHROPIC_ADMIN_API_KEY) : base.adminApiKey.hint,
      decryptable: sources.admin === 'db' ? Boolean(getAdminApiKey(settings)) : null,
    },
    githubConfigured: githubConfigured(),
    effortLevels: EFFORT_LEVELS,
    caps: LIMITS,
    updatedAt: settings?.updatedAt ? new Date(settings.updatedAt).toISOString() : null,
  }
}

/**
 * כתיבת שדות הגדרה. expectedUpdatedAt — עדכון מותנה: כשמנהל אחר שמר בינתיים, לא דורסים (conflict).
 * @returns {Promise<{ conflict: true } | { conflict: false, settings: any }>}
 */
export async function applySettingsUpdate(update, expectedUpdatedAt) {
  await connectDB()
  if (!Object.keys(update).length) return { conflict: false, settings: await getAiSettings() }
  if (expectedUpdatedAt) {
    const res = await AiSettings.updateOne({ key: 'main', updatedAt: expectedUpdatedAt }, { $set: update })
    if (res.matchedCount === 0) return { conflict: true }
  } else {
    await AiSettings.updateOne({ key: 'main' }, { $set: update }, { upsert: true })
  }
  return { conflict: false, settings: await getAiSettings() }
}

/** סיווג שגיאה של ה-SDK (בלי לגעת בתוכן שלה) */
export function classifyAnthropicError(err) {
  if (err instanceof APIConnectionTimeoutError) return { kind: 'timeout', status: null }
  if (err instanceof APIConnectionError) return { kind: 'connection', status: null }
  if (typeof err?.status === 'number') return { kind: 'http', status: err.status }
  return { kind: 'unknown', status: null }
}

/**
 * בדיקת חיבור: שליפת מודל ברירת המחדל (models.retrieve) במפתח הנוכחי. התוצאה נשמרת ב-lastConnectionCheck
 * בלי לשנות את updatedAt — כדי שבדיקה לא תיחשב "שינוי הגדרות" מול מנהל שעורך במקביל.
 * @returns {Promise<{ ok: boolean|null, at: string, message: string, noKey?: boolean }>}
 */
export async function runConnectionCheck() {
  const settings = await getAiSettings()
  const client = getAnthropicClient(settings)
  const at = new Date()
  let check
  if (!client) {
    const undecryptable = apiKeySource(settings) === 'db'
    check = {
      ok: false,
      at,
      message: undecryptable
        ? 'יש מפתח שמור, אבל אי אפשר לפענח אותו (מפתח ההצפנה בשרת הוחלף). הזינו את מפתח ה-API מחדש.'
        : 'לא הוגדר מפתח API. הזינו מפתח למעלה ונסו שוב.',
    }
  } else {
    const modelId = settingsDefaultModel(settings)
    const label = settingsModels(settings).find((m) => m.id === modelId)?.label || modelId
    try {
      await client.models.retrieve(modelId, null, { timeout: 20_000, maxRetries: 0 })
      check = { ok: true, at, message: connectionOkMessage(label) }
    } catch (err) {
      const c = classifyAnthropicError(err)
      console.error('AI connection check failed:', c.kind, c.status ?? '')
      check = { ok: false, at, message: anthropicErrorMessage({ ...c, modelId }) }
    }
  }
  await AiSettings.updateOne({ key: 'main' }, { $set: { lastConnectionCheck: check } }, { timestamps: false })
  return { ...check, at: at.toISOString() }
}

/**
 * הסטטיסטיקה של תקופה: אגרגציה אחת על AiUsage ($facet) + ספירת שיחות והודעות + ההוצאה החודשית מול התקרה.
 * @param {{ from: Date|null, granularity: 'day'|'month', period: string }} p
 */
export async function usageStats({ from, granularity, period }, now = new Date()) {
  await connectDB()
  const settings = await getAiSettings()
  const created = from ? { createdAt: { $gte: from } } : {}
  const [[facet], conversations, messages, month] = await Promise.all([
    AiUsage.aggregate(usagePipeline(from, granularity)),
    AiConversation.countDocuments(created),
    AiMessage.countDocuments({ kind: 'user', ...created }),
    getMonthlySpend(settings, now),
  ])
  const models = settingsModels(settings)
  const shaped = shapeUsageStats(facet, { from, now, granularity, modelLabels: Object.fromEntries(models.map((m) => [m.id, m.label])) })
  // השם העדכני של כל משתמש (השם ברשומות הצריכה — מרגע הקריאה)
  const ids = shaped.byUser.map((u) => u.userId).filter((id) => mongoose.isValidObjectId(id))
  if (ids.length) {
    const users = await User.find({ _id: { $in: ids } }).select('name').lean()
    const names = new Map(users.map((u) => [String(u._id), u.name]))
    for (const row of shaped.byUser) if (names.has(row.userId)) row.userName = names.get(row.userId)
  }
  return {
    period,
    from: from ? from.toISOString() : null,
    granularity,
    totals: { ...shaped.totals, conversations, messages },
    byUser: shaped.byUser,
    byModel: shaped.byModel,
    series: shaped.series,
    month: { ...month, start: monthStart(now).toISOString() },
  }
}

const AI_ROLES = [ROLES.ADMIN, ROLES.DEVELOPER]

async function sumCost(userId, start) {
  const [row] = await AiUsage.aggregate([{ $match: { userId, createdAt: { $gte: start } } }, { $group: { _id: null, cost: { $sum: '$costUsd' } } }])
  return row?.cost || 0
}

/**
 * כל מי שיש לו גישה לצ'אט (מנהל כללי / מפתח), עם המכסות, הניצול הנוכחי והפעילות האחרונה.
 * onlyId — שורה של משתמש אחד (אחרי עדכון מכסה).
 */
export async function aiUsersOverview({ onlyId = null } = {}, now = new Date()) {
  await connectDB()
  const settings = await getAiSettings()
  const filter = { ...roleQuery(AI_ROLES), ...(onlyId ? { _id: new mongoose.Types.ObjectId(onlyId) } : {}) }
  const users = await User.find(filter).select('name email role roles').sort({ name: 1 }).lean()
  const ids = users.map((u) => u._id)
  const [limits, monthRows] = await Promise.all([
    AiUserLimit.find({ userId: { $in: ids } }).lean(),
    AiUsage.aggregate([{ $match: { userId: { $in: ids }, createdAt: { $gte: monthStart(now) } } }, { $group: { _id: '$userId', cost: { $sum: '$costUsd' }, calls: { $sum: 1 } } }]),
  ])
  const limitBy = new Map(limits.map((l) => [String(l.userId), l]))
  const monthBy = new Map(monthRows.map((r) => [String(r._id), r]))

  const rows = await Promise.all(users.map(async (u) => {
    const id = String(u._id)
    const limit = limitBy.get(id) || null
    const session = currentWindow(limit?.sessionStart, now, SESSION_MS)
    const week = currentWindow(limit?.weekStart, now, WEEK_MS)
    const [sessionUsedUsd, weekUsedUsd, last] = await Promise.all([
      session ? sumCost(u._id, session.start) : 0,
      week ? sumCost(u._id, week.start) : 0,
      AiUsage.findOne({ userId: u._id }).sort({ createdAt: -1 }).select('createdAt').lean(),
    ])
    const eff = effectiveLimits(limit, settings)
    return {
      id,
      name: u.name,
      email: u.email,
      roles: getRoles(u).filter((r) => AI_ROLES.includes(r)).map((r) => ROLE_LABELS[r] || r),
      overrides: { ...limitSnapshot(limit), updatedAt: limit?.updatedAt ? new Date(limit.updatedAt).toISOString() : null },
      effective: { sessionLimitUsd: eff.sessionLimitUsd, weeklyLimitUsd: eff.weeklyLimitUsd },
      quota: quotaStatus({ limits: eff, sessionStart: limit?.sessionStart, weekStart: limit?.weekStart, sessionUsedUsd, weekUsedUsd, now }),
      month: { costUsd: Math.round((monthBy.get(id)?.cost || 0) * 10000) / 10000, calls: monthBy.get(id)?.calls || 0 },
      lastActivityAt: last?.createdAt ? new Date(last.createdAt).toISOString() : null,
    }
  }))
  return {
    users: rows,
    defaults: { sessionLimitUsd: settings?.defaultSessionLimitUsd ?? 2, weeklyLimitUsd: settings?.defaultWeeklyLimitUsd ?? 10 },
  }
}

/**
 * עדכון מכסה אישית (upsert). רק למשתמש שיש לו גישה לצ'אט.
 * @returns {Promise<{ ok: false, status: number, error: string } | { ok: true, user: { id: string, name: string }, before: any, after: any }>}
 */
export async function updateUserLimit(targetId, set, admin) {
  await connectDB()
  const target = await User.findById(targetId).select('name role roles').lean()
  if (!target) return { ok: false, status: 404, error: 'המשתמש לא נמצא' }
  if (!hasAiChatAccess(target)) return { ok: false, status: 400, error: 'למשתמש הזה אין גישה לצ\'אט ה-AI (רק מנהל כללי או מפתח)' }
  const uid = new mongoose.Types.ObjectId(targetId)
  const before = await AiUserLimit.findOne({ userId: uid }).lean()
  const after = await AiUserLimit.findOneAndUpdate(
    { userId: uid },
    { $set: { ...set, updatedBy: new mongoose.Types.ObjectId(admin.id) } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true, runValidators: true },
  ).lean()
  return { ok: true, user: { id: targetId, name: target.name }, before: limitSnapshot(before), after: limitSnapshot(after) }
}

/** עמוד ביומן הפעולות */
export async function auditPage({ page, pageSize, filter }) {
  await connectDB()
  const [entries, total] = await Promise.all([
    AiAuditLog.find(filter).sort({ createdAt: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean(),
    AiAuditLog.countDocuments(filter),
  ])
  return {
    entries: entries.map((e) => ({
      id: String(e._id),
      createdAt: e.createdAt ? new Date(e.createdAt).toISOString() : null,
      userName: e.userName || null,
      action: e.action,
      conversationId: e.conversationId ? String(e.conversationId) : null,
      details: e.details ?? null,
    })),
    total,
    page,
    pageSize,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
  }
}

// העלות בפועל מ-Anthropic: הנתונים מתעדכנים בפיגור של שעות, ואין טעם (ולא רצוי) לשאול שוב בכל טעינה
const PLATFORM_COST_TTL_MS = 10 * 60 * 1000
const MAX_COST_PAGES = 20
let platformCostCache = null

/**
 * העלות בפועל של הארגון ב-Anthropic מתחילת החודש, לפי מודל — Usage & Cost Analytics API
 * (client.beta.organization.analytics.cost.list, מפתח Admin). כל הארגון, לא רק האתר.
 */
export async function platformCost({ force = false } = {}, now = new Date()) {
  const settings = await getAiSettings()
  const adminKey = getAdminApiKey(settings)
  if (!adminKey) return { configured: false }
  const startingAt = platformCostStart(now)
  const fingerprint = createHash('sha256').update(adminKey).digest('hex')
  if (!force && platformCostCache && platformCostCache.fingerprint === fingerprint && platformCostCache.startingAt === startingAt && platformCostCache.expiresAt > Date.now()) {
    return platformCostCache.data
  }
  const client = new Anthropic({ apiKey: adminKey, timeout: 30_000, maxRetries: 1 })
  let data
  try {
    const rows = []
    let page = await client.beta.organization.analytics.cost.list({ starting_at: startingAt, group_by: ['model'], limit: 1000 })
    const dataRefreshedAt = page.data_refreshed_at
    rows.push(...page.data)
    for (let i = 1; i < MAX_COST_PAGES && page.hasNextPage(); i++) {
      page = await page.getNextPage()
      rows.push(...page.data)
    }
    data = { configured: true, ok: true, startingAt, dataRefreshedAt: dataRefreshedAt || null, fetchedAt: new Date().toISOString(), ...summarizePlatformCost(rows) }
  } catch (err) {
    const c = classifyAnthropicError(err)
    console.error('AI platform cost failed:', c.kind, c.status ?? '')
    return { configured: true, ok: false, error: anthropicErrorMessage({ ...c, admin: true }) }
  }
  platformCostCache = { fingerprint, startingAt, data, expiresAt: Date.now() + PLATFORM_COST_TTL_MS }
  return data
}
