import test from 'node:test'
import assert from 'node:assert/strict'
import { validateKeyRequest, anthropicErrorMessage, connectionOkMessage } from './adminProvider.js'

const API_KEY = `sk-ant-api03-${'a'.repeat(40)}`
const ADMIN_KEY = `sk-ant-admin01-${'b'.repeat(40)}`
const none = { api: null, admin: null }

test('validateKeyRequest: מפתח תקין לכל שדה', () => {
  assert.deepEqual(validateKeyRequest({ field: 'api', value: ` ${API_KEY} ` }, none), { ok: true, field: 'api', value: API_KEY, clear: false })
  assert.deepEqual(validateKeyRequest({ field: 'admin', value: ADMIN_KEY }, none), { ok: true, field: 'admin', value: ADMIN_KEY, clear: false })
})

test('validateKeyRequest: מפתח Admin בשדה הרגיל (ולהפך) נדחה, וההודעה לא כוללת את המפתח', () => {
  const r = validateKeyRequest({ field: 'api', value: ADMIN_KEY }, none)
  assert.equal(r.ok, false)
  assert.equal(r.status, 400)
  assert.ok(!r.error.includes(ADMIN_KEY))
  assert.equal(validateKeyRequest({ field: 'admin', value: API_KEY }, none).ok, false)
  assert.equal(validateKeyRequest({ field: 'api', value: 'hello' }, none).ok, false)
  assert.equal(validateKeyRequest({ field: 'api', value: `${API_KEY} x` }, none).ok, false)
})

test('validateKeyRequest: מפתח מ-env — אי אפשר לערוך (409) עם הסבר', () => {
  const r = validateKeyRequest({ field: 'api', value: API_KEY }, { api: 'env', admin: null })
  assert.equal(r.status, 409)
  assert.match(r.error, /ANTHROPIC_API_KEY/)
  assert.match(validateKeyRequest({ field: 'admin', value: '' }, { api: null, admin: 'env' }).error, /ANTHROPIC_ADMIN_API_KEY/)
})

test('validateKeyRequest: מחיקה — רק כשיש מפתח שמור', () => {
  assert.deepEqual(validateKeyRequest({ field: 'api', value: '' }, { api: 'db', admin: null }), { ok: true, field: 'api', value: '', clear: true })
  assert.equal(validateKeyRequest({ field: 'api', value: null }, none).ok, false)
})

test('validateKeyRequest: גוף/שדה לא תקינים', () => {
  assert.equal(validateKeyRequest(null, none).ok, false)
  assert.equal(validateKeyRequest({ field: 'other', value: API_KEY }, none).ok, false)
  assert.equal(validateKeyRequest({ field: 'api', value: 5 }, none).ok, false)
})

test('anthropicErrorMessage: מיפוי לעברית לפי סוג וקוד', () => {
  assert.match(anthropicErrorMessage({ kind: 'http', status: 401 }), /מפתח ה-API נדחה/)
  assert.match(anthropicErrorMessage({ kind: 'http', status: 401, admin: true }), /Admin API נדחה/)
  assert.match(anthropicErrorMessage({ kind: 'http', status: 403 }), /אין לו הרשאה/)
  assert.match(anthropicErrorMessage({ kind: 'http', status: 404, modelId: 'claude-x-1' }), /claude-x-1/)
  assert.match(anthropicErrorMessage({ kind: 'http', status: 429 }), /מגבלת קצב/)
  assert.match(anthropicErrorMessage({ kind: 'http', status: 529 }), /שגיאה זמנית/)
  assert.match(anthropicErrorMessage({ kind: 'timeout' }), /לא ענה בזמן/)
  assert.match(anthropicErrorMessage({ kind: 'connection' }), /אין חיבור/)
  assert.match(anthropicErrorMessage({ kind: 'unknown' }), /לא צפויה/)
  assert.match(connectionOkMessage('Claude Opus 5.5'), /Claude Opus 5\.5/)
})
