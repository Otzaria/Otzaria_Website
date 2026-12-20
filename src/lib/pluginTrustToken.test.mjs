/**
 * אסימוני האמון החתומים, v2 — לכל תוצר הפצה (src/lib/pluginTrustToken.js). הרחבה: npm run test:node
 * וקטור הבדיקה הקבוע (זרע בתים 1..32 — לא מפתח הייצור) משותף עם האפליקציה ועם תוכנת העדכון.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import {
  MAX_TRUST_TOKEN_LENGTH,
  PINNED_TRUST_PUBLIC_KEY_B64,
  TRUST_SIGNING_KEY_ENV,
  pluginArtifactTrustToken,
  pluginTrustToken,
  privateKeyFromSeed,
  rawPublicKeyB64,
  signTrustToken,
  trustTokenIat
} from './pluginTrustToken.js'

const KAT = {
  seedB64: 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=',
  publicKeyB64: 'ebVWLo/mVPlAeLES6KmLp5AfhTrmlb7X4OORC60ElmQ=',
  archiveUtf8: 'otzaria trust vector archive v2\n',
  uid: 'com.example.vector',
  version: '1.2.0',
  sha256: '232ab389e58342b612da22a14ff53f30bcc2c21da9bb7dd13f42c9174f222787',
  isVerified: true,
  aiTorahContent: false,
  iat: 1765900000,
  payloadJson: '{"v":2,"uid":"com.example.vector","version":"1.2.0","sha256":"232ab389e58342b612da22a14ff53f30bcc2c21da9bb7dd13f42c9174f222787","isVerified":true,"aiTorahContent":false,"iat":1765900000}',
  token: 'eyJ2IjoyLCJ1aWQiOiJjb20uZXhhbXBsZS52ZWN0b3IiLCJ2ZXJzaW9uIjoiMS4yLjAiLCJzaGEyNTYiOiIyMzJhYjM4OWU1ODM0MmI2MTJkYTIyYTE0ZmY1M2YzMGJjYzJjMjFkYTliYjdkZDEzZjQyYzkxNzRmMjIyNzg3IiwiaXNWZXJpZmllZCI6dHJ1ZSwiYWlUb3JhaENvbnRlbnQiOmZhbHNlLCJpYXQiOjE3NjU5MDAwMDB9.BhI_ZIgrkefdKTS66T1Xt2a5NwkXWuhV6-aHp1YX4ZqSy-0mRsc5C9UYaNsBfksDbiEUlNAG5_nERuGA2DdaAw'
}

// אימות בלתי תלוי: מפתח ציבורי גולמי (32 בתים) בעטיפת SPKI, ו-crypto.verify
function verifyToken(token, publicKeyB64) {
  const [payloadB64, signatureB64] = token.split('.')
  const publicKey = crypto.createPublicKey({
    key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(publicKeyB64, 'base64')]),
    format: 'der',
    type: 'spki'
  })
  const payload = Buffer.from(payloadB64, 'base64url')
  return { ok: crypto.verify(null, payload, publicKey, Buffer.from(signatureB64, 'base64url')), payload }
}

function withEnv(value, fn) {
  const previous = process.env[TRUST_SIGNING_KEY_ENV]
  if (value === undefined) delete process.env[TRUST_SIGNING_KEY_ENV]
  else process.env[TRUST_SIGNING_KEY_ENV] = value
  try { return fn() } finally {
    if (previous === undefined) delete process.env[TRUST_SIGNING_KEY_ENV]
    else process.env[TRUST_SIGNING_KEY_ENV] = previous
  }
}

const decode = (token) => JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8'))

test('וקטור v2: זרע 1..32 + נתונים → אותו אסימון בדיוק, ואותו מפתח ציבורי', () => {
  const seed = Buffer.from(Array.from({ length: 32 }, (_, i) => i + 1))
  assert.equal(seed.toString('base64'), KAT.seedB64)
  const key = privateKeyFromSeed(seed)
  assert.equal(rawPublicKeyB64(key), KAT.publicKeyB64)
  assert.equal(crypto.createHash('sha256').update(KAT.archiveUtf8, 'utf8').digest('hex'), KAT.sha256)
  assert.equal(signTrustToken(KAT, key), KAT.token)
  assert.equal(verifyToken(KAT.token, KAT.publicKeyB64).ok, true)
})

test('תבנית: base64url בלי ריפוד, JSON דחוס בסדר המפתחות הקבוע, חתימה של 64 בתים, עד 1024 תווים', () => {
  const [payloadB64, signatureB64] = KAT.token.split('.')
  assert.doesNotMatch(KAT.token, /[=+/]/)
  assert.equal(Buffer.from(payloadB64, 'base64url').toString('utf8'), KAT.payloadJson)
  assert.equal(Buffer.from(signatureB64, 'base64url').length, 64)
  assert.ok(KAT.token.length <= MAX_TRUST_TOKEN_LENGTH)
})

test('זוג מפתחות חדש: חתימה ואימות בלתי תלוי; שינוי בית אחד — נדחה', () => {
  const { privateKey } = crypto.generateKeyPairSync('ed25519')
  const seed = Buffer.from(privateKey.export({ format: 'jwk' }).d, 'base64url')
  const key = privateKeyFromSeed(seed)
  const publicKeyB64 = rawPublicKeyB64(key)
  const fields = { uid: 'ש.תוסף', version: '2.0.0', sha256: 'a'.repeat(64), isVerified: false, aiTorahContent: true, iat: 5 }
  const token = signTrustToken(fields, key)
  const { ok, payload } = verifyToken(token, publicKeyB64)
  assert.equal(ok, true)
  assert.deepEqual(JSON.parse(payload.toString('utf8')), { v: 2, ...fields })
  const tampered = Buffer.from(token.split('.')[0], 'base64url').toString().replace('"isVerified":false', '"isVerified":true')
  assert.equal(verifyToken(`${Buffer.from(tampered).toString('base64url')}.${token.split('.')[1]}`, publicKeyB64).ok, false)
  // מפתח אחר (למשל המוצמד באפליקציה) — לא מאמת
  assert.equal(verifyToken(token, PINNED_TRUST_PUBLIC_KEY_B64).ok, false)
})

test('iat: מועד שינוי הסימנים; למסמך ישן — verifiedAt, אחרת createdAt, אחרת 0', () => {
  assert.equal(trustTokenIat({ trustMarksUpdatedAt: new Date('2026-12-17T10:00:00.900Z'), verifiedAt: new Date(0) }), 1797501600)
  assert.equal(trustTokenIat({ trustMarksUpdatedAt: null, verifiedAt: new Date('2026-01-01T00:00:00Z'), createdAt: new Date(0) }), 1767225600)
  assert.equal(trustTokenIat({ createdAt: '2025-01-01T00:00:00.000Z' }), 1735689600)
  assert.equal(trustTokenIat({}), 0)
})

const OLD_SHA = 'b'.repeat(64)
const vectorPlugin = () => ({
  pluginUid: KAT.uid,
  version: KAT.version,
  pluginFileSha256: KAT.sha256,
  versions: [{ version: '1.1.0', pluginFileSha256: OLD_SHA }, { version: '1.0.0', pluginFileSha256: null }],
  verifiedArtifacts: [{ version: KAT.version, sha256: KAT.sha256 }],
  isVerified: true,
  aiTorahContent: false,
  trustMarksUpdatedAt: new Date(KAT.iat * 1000)
})

test('pluginTrustToken: התוצר הנוכחי — בדיוק וקטור הבדיקה; בלי מפתח, pluginUid או טביעה — null', () => {
  const plugin = vectorPlugin()
  withEnv(KAT.seedB64, () => {
    assert.equal(pluginTrustToken(plugin), KAT.token)
    assert.equal(pluginTrustToken({ ...plugin, pluginUid: null }), null)
    assert.equal(pluginTrustToken({ ...plugin, pluginFileSha256: null }), null)
  })
  withEnv(undefined, () => assert.equal(pluginTrustToken(plugin), null))
  withEnv('not-a-seed', () => assert.equal(pluginTrustToken(plugin), null))
})

test('pluginArtifactTrustToken: אסימון לכל גרסה, עם הטביעה שלה ועם אותו iat', () => {
  const plugin = vectorPlugin()
  withEnv(KAT.seedB64, () => {
    const older = decode(pluginArtifactTrustToken(plugin, '1.1.0'))
    assert.deepEqual(older, { v: 2, uid: KAT.uid, version: '1.1.0', sha256: OLD_SHA, isVerified: false, aiTorahContent: false, iat: KAT.iat })
    assert.equal(pluginArtifactTrustToken(plugin, '1.0.0'), null) // גרסה בלי טביעה
    assert.equal(pluginArtifactTrustToken(plugin, '9.9.9'), null) // גרסה שאינה בחנות
    // קובץ אחר באותה גרסה (החלפה) — אינו מאומת, גם כשהגרסה עצמה אומתה
    const replaced = decode(pluginArtifactTrustToken({ ...plugin, pluginFileSha256: 'c'.repeat(64) }, KAT.version))
    assert.equal(replaced.isVerified, false)
    assert.equal(replaced.sha256, 'c'.repeat(64))
  })
})
