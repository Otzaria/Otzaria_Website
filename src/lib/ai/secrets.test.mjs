import test from 'node:test'
import assert from 'node:assert/strict'
import { secretsKey, encryptSecret, decryptSecret, secretHint, looksLikeAnthropicKey } from './secrets.js'

test('secretsKey: AI_SECRETS_KEY גובר; בלעדיו נגזר מ-NEXTAUTH_SECRET; בלי שניהם — null', () => {
  const a = secretsKey({ AI_SECRETS_KEY: 'abc', NEXTAUTH_SECRET: 'x' })
  const b = secretsKey({ NEXTAUTH_SECRET: 'x' })
  assert.equal(a.length, 32)
  assert.notDeepEqual(a, b)
  assert.equal(secretsKey({}), null)
})

test('encrypt/decrypt: הלוך-חזור, IV אקראי, מפתח אחר או נתון פגום → null', () => {
  const key = secretsKey({ AI_SECRETS_KEY: 'k1' })
  const enc1 = encryptSecret('sk-ant-secret-value', key)
  const enc2 = encryptSecret('sk-ant-secret-value', key)
  assert.notEqual(enc1, enc2)
  assert.ok(!enc1.includes('secret-value'))
  assert.equal(decryptSecret(enc1, key), 'sk-ant-secret-value')
  assert.equal(decryptSecret(enc1, secretsKey({ AI_SECRETS_KEY: 'k2' })), null)
  const parts = enc1.split(':')
  parts[3] = parts[3].slice(0, -2) + (parts[3].endsWith('A') ? 'BB' : 'AA')
  assert.equal(decryptSecret(parts.join(':'), key), null)
  assert.equal(decryptSecret('garbage', key), null)
  assert.equal(decryptSecret(null, key), null)
  assert.throws(() => encryptSecret('x', null))
})

test('secretHint + looksLikeAnthropicKey', () => {
  assert.equal(secretHint('sk-ant-api03-abcdefgh1234'), '…1234')
  assert.equal(secretHint('short'), null)
  assert.equal(looksLikeAnthropicKey('sk-ant-api03-' + 'a'.repeat(30)), true)
  assert.equal(looksLikeAnthropicKey('sk-ant-admin01-' + 'a'.repeat(30)), false)
  assert.equal(looksLikeAnthropicKey('sk-ant-admin01-' + 'a'.repeat(30), { admin: true }), true)
  assert.equal(looksLikeAnthropicKey('hello'), false)
})
