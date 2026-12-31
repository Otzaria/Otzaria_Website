/**
 * צריכה ומכסות מול ה-DB: מצב המכסות של משתמש, פתיחת חלונות, רישום צריכה ותקרת ההוצאה החודשית.
 * החישובים עצמם — quota.js (טהור).
 */
import mongoose from 'mongoose'
import AiUsage from '@/models/AiUsage'
import AiUserLimit from '@/models/AiUserLimit'
import { effectiveLimits, quotaStatus, currentWindow, openWindows, SESSION_MS, WEEK_MS, monthStart, budgetExceeded } from './quota.js'

async function sumCost(match) {
  const [row] = await AiUsage.aggregate([{ $match: match }, { $group: { _id: null, cost: { $sum: '$costUsd' } } }])
  return row?.cost || 0
}

/**
 * מצב המכסות של משתמש (לתצוגה ולבדיקה לפני בקשה).
 * @param {string} userId
 * @param {any} settings
 * @param {Date} [now]
 */
export async function getUserQuota(userId, settings, now = new Date()) {
  const uid = new mongoose.Types.ObjectId(userId)
  const limit = await AiUserLimit.findOne({ userId: uid }).lean()
  const limits = effectiveLimits(limit, settings)
  const session = currentWindow(limit?.sessionStart, now, SESSION_MS)
  const week = currentWindow(limit?.weekStart, now, WEEK_MS)
  const [sessionUsedUsd, weekUsedUsd] = await Promise.all([
    session ? sumCost({ userId: uid, createdAt: { $gte: session.start } }) : 0,
    week ? sumCost({ userId: uid, createdAt: { $gte: week.start } }) : 0,
  ])
  return quotaStatus({ limits, sessionStart: limit?.sessionStart, weekStart: limit?.weekStart, sessionUsedUsd, weekUsedUsd, now })
}

/** פתיחת חלונות המכסה (5 שעות / שבוע) שנגמרו — בתחילת בקשה */
export async function touchUserWindows(userId, now = new Date()) {
  const uid = new mongoose.Types.ObjectId(userId)
  const limit = await AiUserLimit.findOne({ userId: uid }).select('sessionStart weekStart').lean()
  const next = openWindows({ sessionStart: limit?.sessionStart, weekStart: limit?.weekStart }, now)
  if (next.changed) {
    await AiUserLimit.updateOne({ userId: uid }, { $set: { sessionStart: next.sessionStart, weekStart: next.weekStart } }, { upsert: true })
  }
}

/** ההוצאה המשוערת של כל המשתמשים מתחילת החודש, והאם התקרה נוצלה */
export async function getMonthlySpend(settings, now = new Date()) {
  const spent = await sumCost({ createdAt: { $gte: monthStart(now) } })
  return { spentUsd: Math.round(spent * 100) / 100, budgetUsd: settings?.monthlyBudgetUsd ?? 0, exceeded: budgetExceeded(settings?.monthlyBudgetUsd, spent) }
}

/**
 * רישום צריכה של קריאה אחת.
 * @param {{ user: { id: string, name: string }, conversationId?: any, messageId?: any, model: string, purpose?: 'chat'|'title', usage: { inputTokens:number, outputTokens:number, cacheReadTokens:number, cacheWriteTokens:number, webSearches:number }, costUsd: number }} p
 */
export async function recordUsage({ user, conversationId = null, messageId = null, model, purpose = 'chat', usage, costUsd }) {
  await AiUsage.create({ userId: user.id, userName: user.name, conversationId, messageId, model, purpose, ...usage, costUsd })
}
