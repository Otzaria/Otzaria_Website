import test from 'node:test'
import assert from 'node:assert/strict'
import { encodeListCursor, decodeListCursor, afterCursorFilter } from './conversationCursor.js'

const ID = '64b7f0c2a1b2c3d4e5f60718'

test('encode → decode', () => {
  const at = new Date('2026-12-22T10:00:00.123Z')
  const raw = encodeListCursor({ lastMessageAt: at, _id: ID })
  assert.match(raw, /^[A-Za-z0-9_-]+$/)
  const r = decodeListCursor(raw)
  assert.equal(r.ok, true)
  assert.equal(r.value.t.getTime(), at.getTime())
  assert.equal(r.value.id, ID)
})

test('decode: ריק = עמוד ראשון; זבל = שגיאה', () => {
  assert.deepEqual(decodeListCursor(null), { ok: true, value: null })
  assert.deepEqual(decodeListCursor(''), { ok: true, value: null })
  assert.equal(decodeListCursor('***').ok, false)
  assert.equal(decodeListCursor(Buffer.from('{"t":"x","id":"y"}').toString('base64url')).ok, false)
  assert.equal(decodeListCursor(Buffer.from('not json').toString('base64url')).ok, false)
  assert.equal(decodeListCursor(Buffer.from(JSON.stringify({ t: 1, id: 'z'.repeat(24) })).toString('base64url')).ok, false)
  assert.equal(decodeListCursor('a'.repeat(300)).ok, false)
})

test('afterCursorFilter: מיון יורד יציב (זמן ואז מזהה)', () => {
  const t = new Date(5)
  const f = afterCursorFilter({ t, id: ID }, (id) => `OID(${id})`)
  assert.deepEqual(f, { $or: [{ lastMessageAt: { $lt: t } }, { lastMessageAt: t, _id: { $lt: `OID(${ID})` } }] })
})
