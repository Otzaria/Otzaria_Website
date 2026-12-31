import test from 'node:test'
import assert from 'node:assert/strict'
import { calendarDaysBetween, periodOf, groupByPeriod, searchRegexSource, snippetAround, contentMatchPipeline, CONTENT_MATCH_LIMIT } from './conversationList.js'

// 2026-12-22 12:00 שעון ירושלים (UTC+2)
const NOW = new Date('2026-12-22T10:00:00Z')

test('calendarDaysBetween: לפי יום בירושלים, לא לפי 24 שעות', () => {
  // 23:30 אתמול בירושלים = 21:30Z
  assert.equal(calendarDaysBetween(new Date('2026-12-21T21:30:00Z'), NOW), 1)
  // 00:30 היום בירושלים = 22:30Z אתמול ב-UTC
  assert.equal(calendarDaysBetween(new Date('2026-12-21T22:30:00Z'), NOW), 0)
})

test('periodOf: היום, אתמול, שבוע, חודש, קודם', () => {
  assert.equal(periodOf(NOW, NOW), 'today')
  assert.equal(periodOf(new Date('2026-12-21T08:00:00Z'), NOW), 'yesterday')
  assert.equal(periodOf(new Date('2026-12-17T08:00:00Z'), NOW), 'week')
  assert.equal(periodOf(new Date('2026-12-01T08:00:00Z'), NOW), 'month')
  assert.equal(periodOf(new Date('2026-10-01T08:00:00Z'), NOW), 'older')
  // תאריך עתידי (שעון שרת) — היום
  assert.equal(periodOf(new Date('2026-12-23T08:00:00Z'), NOW), 'today')
})

test('groupByPeriod: סדר קבוע, בלי קבוצות ריקות, הסדר בתוך קבוצה נשמר', () => {
  const groups = groupByPeriod([
    { id: 1, lastMessageAt: NOW },
    { id: 2, lastMessageAt: '2026-10-01T08:00:00Z' },
    { id: 3, lastMessageAt: NOW },
  ], NOW)
  assert.deepEqual(groups.map((g) => g.id), ['today', 'older'])
  assert.deepEqual(groups[0].items.map((c) => c.id), [1, 3])
  assert.equal(groups[0].label, 'היום')
})

test('searchRegexSource: תווים מיוחדים מוברחים, ריק → null', () => {
  assert.equal(searchRegexSource('a.b*'), 'a\\.b\\*')
  assert.equal(searchRegexSource('   '), null)
  assert.equal(searchRegexSource('x'.repeat(300)).length, 100)
})

test('contentMatchPipeline: מיון לפי סדר הרשימה לפני המגבלה, והסמן מוחל לפני המיון', () => {
  const rx = { $regex: 'x', $options: 'i' }
  const plain = contentMatchPipeline({ rx, conversationsCollection: 'aiconversations', afterCursor: null, limit: CONTENT_MATCH_LIMIT })
  const stages = (p) => p.map((s) => Object.keys(s)[0])
  assert.deepEqual(stages(plain), ['$match', '$group', '$lookup', '$unwind', '$project', '$sort', '$limit'])
  assert.deepEqual(plain[0], { $match: { kind: { $in: ['user', 'assistant'] }, text: rx } })
  assert.equal(plain[2].$lookup.from, 'aiconversations')
  assert.deepEqual(plain.at(-2), { $sort: { lastMessageAt: -1, _id: -1 } })
  assert.deepEqual(plain.at(-1), { $limit: 500 })

  const afterCursor = { $or: [{ lastMessageAt: { $lt: new Date(0) } }] }
  const paged = contentMatchPipeline({ rx, conversationsCollection: 'c', afterCursor, limit: 7 })
  assert.deepEqual(stages(paged), ['$match', '$group', '$lookup', '$unwind', '$project', '$match', '$sort', '$limit'])
  assert.equal(paged[5].$match, afterCursor)
  assert.deepEqual(paged.at(-1), { $limit: 7 })
})

test('snippetAround', () => {
  assert.equal(snippetAround('שלום עולם גדול', 'עולם', 3), '…ום עולם גד…')
  assert.equal(snippetAround('abc', 'z'), '')
  assert.equal(snippetAround('Hello World', 'world', 100), 'Hello World')
})
