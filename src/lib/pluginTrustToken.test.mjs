/**
 * אסימוני האמון החתומים (src/lib/pluginTrustToken.js). הרחבה: npm run test:node
 * וקטור הבדיקה הקבוע (זרע בדיקה בלבד — לא מפתח הייצור) משותף עם האפליקציה ועם תוכנת העדכון.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import {
  PINNED_TRUST_PUBLIC_KEY_B64,
  TRUST_SIGNING_KEY_ENV,
  pluginTrustToken,
  privateKeyFromSeed,
  rawPublicKeyB64,
  signTrustToken,
  trustTokenIat
} from './pluginTrustToken.js'

const KAT = {
  seedB64: 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=',
  publicKeyB64: 'ebVWLo/mVPlAeLES6KmLp5AfhTrmlb7X4OORC60ElmQ=',
  uid: 'org.example.test-plugin',
  isVerified: true,
  aiTorahContent: false,
  iat: 1766000000,
  token: 'eyJ2IjoxLCJ1aWQiOiJvcmcuZXhhbXBsZS50ZXN0LXBsdWdpbiIsImlzVmVyaWZpZWQiOnRydWUsImFpVG9yYWhDb250ZW50IjpmYWxzZSwiaWF0IjoxNzY2MDAwMDAwfQ.umWT9emkm74bwbwtJ-s7KfQVG754hTpVN-OCmN_QVQG4I3em0bYUM2VhfcnnZMPYyuIEtTcDTLNj47k3aKOkBA'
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

test('וקטור קבוע: זרע + נתונים → אותו אסימון בדיוק, ואותו מפתח ציבורי', () => {
  const key = privateKeyFromSeed(Buffer.from(KAT.seedB64, 'base64'))
  assert.equal(rawPublicKeyB64(key), KAT.publicKeyB64)
  assert.equal(signTrustToken(KAT, key), KAT.token)
  assert.equal(verifyToken(KAT.token, KAT.publicKeyB64).ok, true)
})

test('תבנית: base64url בלי ריפוד, JSON דחוס בסדר המפתחות הקבוע, חתימה של 64 בתים', () => {
  const [payloadB64, signatureB64] = KAT.token.split('.')
  assert.doesNotMatch(KAT.token, /[=+/]/)
  assert.equal(
    Buffer.from(payloadB64, 'base64url').toString('utf8'),
    '{"v":1,"uid":"org.example.test-plugin","isVerified":true,"aiTorahContent":false,"iat":1766000000}'
  )
  assert.equal(Buffer.from(signatureB64, 'base64url').length, 64)
})

test('זוג מפתחות חדש: חתימה ואימות בלתי תלוי; שינוי בית אחד — נדחה', () => {
  const { privateKey } = crypto.generateKeyPairSync('ed25519')
  const seed = Buffer.from(privateKey.export({ format: 'jwk' }).d, 'base64url')
  const key = privateKeyFromSeed(seed)
  const publicKeyB64 = rawPublicKeyB64(key)
  const token = signTrustToken({ uid: 'ש.תוסף', isVerified: false, aiTorahContent: true, iat: 5 }, key)
  const { ok, payload } = verifyToken(token, publicKeyB64)
  assert.equal(ok, true)
  assert.deepEqual(JSON.parse(payload.toString('utf8')), { v: 1, uid: 'ש.תוסף', isVerified: false, aiTorahContent: true, iat: 5 })
  const tampered = Buffer.from(token.split('.')[0], 'base64url').toString().replace('"aiTorahContent":true', '"aiTorahContent":fals')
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

test('pluginTrustToken: לפי המפתח בסביבה; בלעדיו, או בלי pluginUid — null', () => {
  const plugin = { pluginUid: KAT.uid, isVerified: true, aiTorahContent: false, trustMarksUpdatedAt: new Date(KAT.iat * 1000) }
  withEnv(KAT.seedB64, () => {
    assert.equal(pluginTrustToken(plugin), KAT.token)
    assert.equal(pluginTrustToken({ ...plugin, pluginUid: null }), null)
  })
  withEnv(undefined, () => assert.equal(pluginTrustToken(plugin), null))
  withEnv('not-a-seed', () => assert.equal(pluginTrustToken(plugin), null))
})
