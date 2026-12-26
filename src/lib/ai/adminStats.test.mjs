import test from 'node:test'
import assert from 'node:assert/strict'
import { parsePeriod, dayKey, seriesKeys, usagePipeline, shapeUsageStats, summarizePlatformCost, platformCostStart } from './adminStats.js'

const NOW = new Date('2026-12-22T10:00:00Z')

test('parsePeriod: תקופות מוכרות; ערך לא מוכר — 30 יום', () => {
  assert.equal(parsePeriod('7d', NOW).from.toISOString(), '2026-12-15T10:00:00.000Z')
  assert.equal(parsePeriod('month', NOW).from.toISOString(), '2026-12-01T00:00:00.000Z')
  assert.deepEqual(parsePeriod('all', NOW), { period: 'all', from: null, granularity: 'month' })
  assert.equal(parsePeriod('bogus', NOW).period, '30d')
  assert.equal(parsePeriod(undefined, NOW).granularity, 'day')
})

test('dayKey: לפי שעון ירושלים (23:30 UTC כבר היום הבא)', () => {
  assert.equal(dayKey(new Date('2026-12-21T23:30:00Z')), '2026-12-22')
})

test('seriesKeys: כל הימים ברצף, כולל היום; מעבר שעון לא מדלג ולא מכפיל', () => {
  const keys = seriesKeys(parsePeriod('7d', NOW).from, NOW, 'day')
  assert.equal(keys[0], '2026-12-15')
  assert.equal(keys.at(-1), '2026-12-22')
  assert.equal(keys.length, 8)
  // שעון חורף בישראל — 25.10.2026
  const dst = seriesKeys(new Date('2026-10-20T12:00:00Z'), new Date('2026-10-30T12:00:00Z'), 'day')
  assert.equal(dst.length, 11)
  assert.equal(new Set(dst).size, dst.length)
})

test('seriesKeys: חודשים — מהחודש הראשון בתוצאות עד החודש הנוכחי', () => {
  assert.deepEqual(seriesKeys(null, NOW, 'month', ['2026-10', '2026-11']), ['2026-10', '2026-11', '2026-12'])
  assert.deepEqual(seriesKeys(null, NOW, 'month', []), [])
  assert.deepEqual(seriesKeys(null, NOW, 'month', ['2025-11']).slice(0, 3), ['2025-11', '2025-12', '2026-01'])
})

test('usagePipeline: $match לפי תקופה, $facet עם כל החלקים', () => {
  const p = usagePipeline(new Date('2026-12-01T00:00:00Z'), 'day')
  assert.deepEqual(p[0], { $match: { createdAt: { $gte: new Date('2026-12-01T00:00:00Z') } } })
  assert.deepEqual(Object.keys(p[1].$facet).sort(), ['activeUsers', 'byModel', 'byUser', 'series', 'totals'])
  assert.deepEqual(usagePipeline(null, 'month')[0], { $match: {} })
  assert.equal(usagePipeline(null, 'month')[1].$facet.series[0].$group._id.$dateToString.format, '%Y-%m')
})

test('shapeUsageStats: סכומים, שורות ממוינות כמו שהגיעו וסדרה רציפה עם אפסים', () => {
  const facet = {
    totals: [{ calls: 3, inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0, webSearches: 1, costUsd: 0.123456 }],
    activeUsers: [{ n: 2 }],
    byUser: [{ _id: 'u1', userName: 'דוד', lastAt: new Date('2026-12-21T08:00:00Z'), calls: 2, costUsd: 0.1 }],
    byModel: [{ _id: 'claude-opus-5-5', calls: 3, costUsd: 0.12 }],
    series: [{ _id: '2026-12-20', calls: 3, costUsd: 0.12, inputTokens: 100, outputTokens: 50 }],
  }
  const s = shapeUsageStats(facet, { from: new Date('2026-12-19T10:00:00Z'), now: NOW, granularity: 'day', modelLabels: { 'claude-opus-5-5': 'Claude Opus 5.5' } })
  assert.equal(s.totals.costUsd, 0.1235)
  assert.equal(s.totals.activeUsers, 2)
  assert.equal(s.byUser[0].lastAt, '2026-12-21T08:00:00.000Z')
  assert.equal(s.byModel[0].label, 'Claude Opus 5.5')
  assert.deepEqual(s.series.map((d) => d.date), ['2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22'])
  assert.equal(s.series[0].costUsd, 0)
  assert.equal(s.series[1].calls, 3)
})

test('shapeUsageStats: בלי נתונים בכלל — אפסים, בלי קריסה', () => {
  const s = shapeUsageStats({ totals: [], activeUsers: [], byUser: [], byModel: [], series: [] }, { from: null, now: NOW, granularity: 'month' })
  assert.equal(s.totals.calls, 0)
  assert.deepEqual(s.series, [])
})

test('summarizePlatformCost: סנטים עשרוניים → דולרים, לפי מודל', () => {
  const r = summarizePlatformCost([
    { cost: { amount: '1234.5' }, group: { model: 'claude-opus-5-5' } },
    { cost: { amount: '100' }, group: { model: null } },
    { cost: { amount: 'oops' }, group: { model: 'x' } },
  ])
  assert.equal(r.totalUsd, 13.35)
  assert.deepEqual(r.byModel, [{ model: 'claude-opus-5-5', usd: 12.35 }, { model: null, usd: 1 }])
})

test('platformCostStart: חצות UTC בתחילת החודש, לא לפני 2026', () => {
  assert.equal(platformCostStart(NOW), '2026-12-01T00:00:00.000Z')
  assert.equal(platformCostStart(new Date('2025-06-10T00:00:00Z')), '2026-01-01T00:00:00.000Z')
})
