import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createMongoActionRateLimiter } from './rateLimit.js'

const fakeCollection = () => {
  const counts = new Map()
  return { createIndex: async () => {}, findOneAndUpdate: async ({ _id }) => { counts.set(_id, (counts.get(_id) || 0) + 1); return { value: { count: counts.get(_id) } } } }
}

test('חוסם אחרי המכסה בחלון, ומאפס בחלון הבא', async () => {
  let t = 1_000_000
  const col = fakeCollection()
  const check = createMongoActionRateLimiter({ getCollection: async () => col, limit: 2, now: () => t })
  assert.equal((await check('u1')).ok, true)
  assert.equal((await check('u1')).ok, true)
  const blocked = await check('u1')
  assert.equal(blocked.ok, false); assert.ok(blocked.retryAfter >= 1 && blocked.retryAfter <= 60)
  assert.equal((await check('u2')).ok, true)
  t += 61_000
  assert.equal((await check('u1')).ok, true)
})

test('DB לא זמין: נופל למונה בתהליך (עדיין חוסם)', async () => {
  const check = createMongoActionRateLimiter({ getCollection: async () => { throw new Error('down') }, limit: 2 })
  const results = []
  for (let i = 0; i < 3; i++) results.push((await check('fallback-user')).ok)
  assert.deepEqual(results, [true, true, false])
})
