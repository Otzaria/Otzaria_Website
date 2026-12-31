/**
 * מסך ניהול ה-AI, לשונית "סקירה" — לוגיקה טהורה (adminStats.test.mjs): תקופה, צינור האגרגציה על AiUsage,
 * עיבוד התוצאה (סכומים, פירוק לפי משתמש ומודל, סדרה יומית רציפה) וסיכום העלות בפועל מ-Anthropic.
 * בלי DB ובלי '@/': הצינור נבנה כאן כאובייקט, והראוט מריץ אותו.
 *
 * הימים — לפי שעון ירושלים (כמו שאר המסך); תחילת החודש — UTC, כמו תקרת ההוצאה החודשית (quota.js).
 */
import { monthStart } from './quota.js'

export const STATS_TZ = 'Asia/Jerusalem'
export const PERIODS = ['7d', '30d', 'month', 'all']
const DAY_MS = 24 * 60 * 60 * 1000
const TOP_ROWS = 200

/**
 * @param {unknown} value  ?period=
 * @param {Date} now
 * @returns {{ period: string, from: Date | null, granularity: 'day' | 'month' }}
 */
export function parsePeriod(value, now) {
  const period = PERIODS.includes(/** @type {string} */ (value)) ? /** @type {string} */ (value) : '30d'
  if (period === '7d') return { period, from: new Date(now.getTime() - 7 * DAY_MS), granularity: 'day' }
  if (period === '30d') return { period, from: new Date(now.getTime() - 30 * DAY_MS), granularity: 'day' }
  if (period === 'month') return { period, from: monthStart(now), granularity: 'day' }
  return { period, from: null, granularity: 'month' }
}

const dayFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: STATS_TZ, year: 'numeric', month: '2-digit', day: '2-digit' })

/** "YYYY-MM-DD" בשעון ירושלים */
export function dayKey(date) {
  return dayFormatter.format(date)
}

/** "YYYY-MM" בשעון ירושלים */
export function monthKey(date) {
  return dayKey(date).slice(0, 7)
}

/**
 * כל המפתחות (ימים או חודשים) מ-from עד now, כדי שבסדרה לא יהיו "חורים" בימים בלי שימוש.
 * from=null (כל הזמן) — מהמפתח הקטן ביותר שבתוצאות.
 * @param {Date|null} from @param {Date} now @param {'day'|'month'} granularity @param {string[]} rowKeys
 */
export function seriesKeys(from, now, granularity, rowKeys = []) {
  if (granularity === 'month') {
    const first = from ? monthKey(from) : [...rowKeys].sort()[0]
    if (!first) return []
    const last = monthKey(now)
    const keys = []
    let [y, m] = first.split('-').map(Number)
    while (keys.length < 600) {
      const key = `${y}-${String(m).padStart(2, '0')}`
      keys.push(key)
      if (key >= last) break
      m += 1
      if (m > 12) { m = 1; y += 1 }
    }
    return keys
  }
  if (!from) return [...new Set(rowKeys)].sort()
  // צעד של 12 שעות + סינון כפולים: מעבר שעון קיץ/חורף לא מדלג על יום ולא מכפיל אותו
  const keys = new Set()
  for (let t = from.getTime(); t <= now.getTime(); t += DAY_MS / 2) keys.add(dayKey(new Date(t)))
  keys.add(dayKey(now))
  return [...keys].sort()
}

const SUMS = {
  calls: { $sum: 1 },
  inputTokens: { $sum: '$inputTokens' },
  outputTokens: { $sum: '$outputTokens' },
  cacheReadTokens: { $sum: '$cacheReadTokens' },
  cacheWriteTokens: { $sum: '$cacheWriteTokens' },
  webSearches: { $sum: '$webSearches' },
  costUsd: { $sum: '$costUsd' },
}

/**
 * צינור אגרגציה אחד על AiUsage ($facet): סכומים, משתמשים, מודלים וסדרה.
 * @param {Date|null} from @param {'day'|'month'} granularity
 */
export function usagePipeline(from, granularity) {
  const match = from ? { createdAt: { $gte: from } } : {}
  return [
    { $match: match },
    {
      $facet: {
        totals: [{ $group: { _id: null, ...SUMS } }, { $project: { _id: 0 } }],
        activeUsers: [{ $group: { _id: '$userId' } }, { $count: 'n' }],
        // בלי $sort לפני ה-$group (בתוך $facet אין אינדקס — מיון של כל התקופה בזיכרון); השם — העדכני מ-User בראוט
        byUser: [
          { $group: { _id: '$userId', userName: { $last: '$userName' }, lastAt: { $max: '$createdAt' }, ...SUMS } },
          { $sort: { costUsd: -1 } },
          { $limit: TOP_ROWS },
        ],
        byModel: [{ $group: { _id: '$model', ...SUMS } }, { $sort: { costUsd: -1 } }, { $limit: TOP_ROWS }],
        series: [
          { $group: { _id: { $dateToString: { date: '$createdAt', format: granularity === 'month' ? '%Y-%m' : '%Y-%m-%d', timezone: STATS_TZ } }, ...SUMS } },
          { $sort: { _id: 1 } },
        ],
      },
    },
  ]
}

const round = (v, digits) => {
  const f = 10 ** digits
  return Math.round((Number(v) || 0) * f) / f
}

function shapeSums(row) {
  return {
    calls: row?.calls || 0,
    inputTokens: row?.inputTokens || 0,
    outputTokens: row?.outputTokens || 0,
    cacheReadTokens: row?.cacheReadTokens || 0,
    cacheWriteTokens: row?.cacheWriteTokens || 0,
    webSearches: row?.webSearches || 0,
    costUsd: round(row?.costUsd, 4),
  }
}

/**
 * תוצאת ה-$facet → מבנה התשובה.
 * @param {any} facet  האיבר הראשון בתוצאת האגרגציה
 * @param {{ from: Date|null, now: Date, granularity: 'day'|'month', modelLabels?: Record<string,string> }} opts
 */
export function shapeUsageStats(facet, { from, now, granularity, modelLabels = {} }) {
  const totals = { ...shapeSums(facet?.totals?.[0]), activeUsers: facet?.activeUsers?.[0]?.n || 0 }
  const byUser = (facet?.byUser || []).map((r) => ({
    userId: r._id ? String(r._id) : null,
    userName: r.userName || 'לא ידוע',
    lastAt: r.lastAt ? new Date(r.lastAt).toISOString() : null,
    ...shapeSums(r),
  }))
  const byModel = (facet?.byModel || []).map((r) => ({ model: r._id, label: modelLabels[r._id] || r._id, ...shapeSums(r) }))
  const rows = new Map((facet?.series || []).map((r) => [r._id, r]))
  const series = seriesKeys(from, now, granularity, [...rows.keys()]).map((key) => {
    const r = rows.get(key)
    return { date: key, costUsd: round(r?.costUsd, 4), calls: r?.calls || 0, inputTokens: r?.inputTokens || 0, outputTokens: r?.outputTokens || 0 }
  })
  return { totals, byUser, byModel, series }
}

/**
 * העלות בפועל מ-Anthropic (Usage & Cost Analytics): amount הוא מחרוזת עשרונית בסנטים.
 * @param {Array<{ cost: { amount: string }, group?: { model?: string|null } }>} rows
 */
export function summarizePlatformCost(rows) {
  const byModel = new Map()
  let totalCents = 0
  for (const row of rows || []) {
    const cents = Number.parseFloat(row?.cost?.amount)
    if (!Number.isFinite(cents)) continue
    totalCents += cents
    const model = row?.group?.model || null
    byModel.set(model, (byModel.get(model) || 0) + cents)
  }
  return {
    totalUsd: round(totalCents / 100, 2),
    byModel: [...byModel.entries()].map(([model, cents]) => ({ model, usd: round(cents / 100, 2) })).sort((a, b) => b.usd - a.usd),
  }
}

/** תחילת הטווח לבקשת העלות בפועל: חצות UTC בתחילת החודש (ה-API לא מקבל לפני 2026-01-01) */
export function platformCostStart(now) {
  const start = monthStart(now)
  const floor = new Date('2026-01-01T00:00:00Z')
  return (start < floor ? floor : start).toISOString()
}
