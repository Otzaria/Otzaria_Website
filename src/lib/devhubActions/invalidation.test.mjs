import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shouldInvalidateAfterAction } from './invalidation.js'

test('ביטול מטמון הקריאה רק אחרי כתיבה שבוצעה, או כישלון לא-בטוח', () => {
  assert.equal(shouldInvalidateAfterAction({ status: 200, body: { ok: true, result: 'done', done: [] } }), true)
  assert.equal(shouldInvalidateAfterAction({ status: 502, body: { ok: false, error: 'github_unavailable', uncertain: true } }), true)
  assert.equal(shouldInvalidateAfterAction({ status: 200, body: { ok: true, result: 'dry-run' } }), false)
  assert.equal(shouldInvalidateAfterAction({ status: 200, body: { ok: true, result: 'noop' } }), false)
  assert.equal(shouldInvalidateAfterAction({ status: 403, body: { ok: false, error: 'forbidden' } }), false)
  assert.equal(shouldInvalidateAfterAction({ status: 502, body: { ok: false, error: 'github_error', uncertain: false } }), false)
  assert.equal(shouldInvalidateAfterAction(null), false)
  assert.equal(shouldInvalidateAfterAction({ body: 'x' }), false)
})
