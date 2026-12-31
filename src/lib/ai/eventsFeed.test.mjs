import test from 'node:test'
import assert from 'node:assert/strict'
import { initialFeedCursor, compareCursor, feedFilter, takeFresh, conversationKey, FEED_OVERLAP_MS } from './eventsFeed.js'

const id = (n) => n.toString(16).padStart(24, '0')

test('initialFeedCursor', () => {
  assert.deepEqual(initialFeedCursor(null).value, { t: 0, id: id(0) })
  assert.deepEqual(initialFeedCursor('2026-12-22T10:00:00.000Z').value, { t: Date.parse('2026-12-22T10:00:00.000Z'), id: id(0) })
  assert.equal(initialFeedCursor('yesterday').ok, false)
})

test('feedFilter: אחרי הסמן (זמן ואז מזהה) או בחלון החפיפה', () => {
  const f = feedFilter({ t: 1000, id: id(5) }, 50_000, (x) => `OID(${x})`)
  assert.deepEqual(f.$or[0], { updatedAt: { $gt: new Date(1000) } })
  assert.deepEqual(f.$or[1], { updatedAt: new Date(1000), _id: { $gt: `OID(${id(5)})` } })
  assert.deepEqual(f.$or[2], { updatedAt: { $gte: new Date(50_000 - FEED_OVERLAP_MS) } })
})

test('takeFresh: מקדם את הסמן ולא שולח שוב אותה גרסה', () => {
  const sent = new Map()
  const docs = [
    { _id: id(1), updatedAt: new Date(100) },
    { _id: id(2), updatedAt: new Date(100) },
    { _id: id(3), updatedAt: new Date(200) },
  ]
  const a = takeFresh(docs, sent, { t: 0, id: id(0) })
  assert.equal(a.fresh.length, 3)
  assert.deepEqual(a.cursor, { t: 200, id: id(3) })
  // סבב חפיפה: אותן גרסאות — לא נשלחות; גרסה חדשה של הודעה 2 — כן
  const b = takeFresh([docs[2], { _id: id(2), updatedAt: new Date(300) }], sent, a.cursor)
  assert.deepEqual(b.fresh.map((d) => d._id), [id(2)])
  assert.deepEqual(b.cursor, { t: 300, id: id(2) })
  // הודעה "מאוחרת" עם זמן ישן מהסמן — נשלחת, הסמן לא זז אחורה
  const c = takeFresh([{ _id: id(9), updatedAt: new Date(150) }], sent, b.cursor)
  assert.equal(c.fresh.length, 1)
  assert.deepEqual(c.cursor, { t: 300, id: id(2) })
})

test('compareCursor', () => {
  assert.ok(compareCursor({ t: 1, id: id(9) }, { t: 2, id: id(0) }) < 0)
  assert.ok(compareCursor({ t: 2, id: id(1) }, { t: 2, id: id(0) }) > 0)
  assert.equal(compareCursor({ t: 2, id: id(1) }, { t: 2, id: id(1) }), 0)
})

test('conversationKey מתעלם מ-updatedAt בלבד', () => {
  const a = { id: 'x', title: 'א', activeRun: null, updatedAt: 1 }
  assert.equal(conversationKey(a), conversationKey({ ...a, updatedAt: 2 }))
  assert.notEqual(conversationKey(a), conversationKey({ ...a, activeRun: { userName: 'b' } }))
})
