import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { KEYS, SIGNED_RELEASE } from './securityKeys.js'

// עותק נעול של tool/signing/keys/keyring.json מ-Otzaria/otzaria; לרענון: node scripts/refresh-security-keyring-fixture.mjs
const keyring = JSON.parse(readFileSync(new URL('./securityKeyring.fixture.json', import.meta.url), 'utf8'))
const active = keyring.keys.filter((key) => key.status === 'active' && key.environment === 'production')

const formatDate = (iso) => {
  const [year, month, day] = iso.split('-').map(Number)
  return `${day}.${month}.${year}`
}

test('כל מפתח פעיל ב-keyring מופיע בעמוד עם אותה טביעה, תת-מפתח, קובץ ותאריך תוקף', () => {
  assert.ok(active.length >= 5)
  for (const key of active) {
    const shown = KEYS.find((item) => item.fingerprint === key.fingerprint)
    assert.ok(shown, `${key.id}: הטביעה ${key.fingerprint} חסרה בעמוד`)
    assert.equal(shown.file, key.file, `${key.id}: שם הקובץ`)
    assert.equal(shown.subkey, key.signingSubkeyFingerprint, `${key.id}: טביעת תת-המפתח`)
    assert.ok(shown.detail.includes(formatDate(key.notAfter)), `${key.id}: תאריך התוקף ${key.notAfter} אינו מופיע ב-"${shown.detail}"`)
  }
})

test('אין בעמוד טביעה שאינה ב-keyring כמפתח פעיל', () => {
  const known = new Set(active.map((key) => key.fingerprint))
  for (const shown of KEYS) assert.ok(known.has(shown.fingerprint), `${shown.fingerprint} אינה מפתח פעיל ב-keyring`)
  assert.equal(KEYS.length, active.length)
})

test('פורמט הטביעות: 40 או 64 תווי hex באותיות גדולות', () => {
  for (const { fingerprint, subkey } of KEYS) {
    assert.match(fingerprint, /^([0-9A-F]{40}|[0-9A-F]{64})$/)
    if (subkey) assert.match(subkey, /^[0-9A-F]{40}$/)
  }
})

test('מתג הגרסה החתומה: null או תג, וכל השדות מוגדרים', () => {
  assert.ok(SIGNED_RELEASE.publishedTag === null || /^v?\d+\.\d+/.test(SIGNED_RELEASE.publishedTag))
  assert.ok(SIGNED_RELEASE.checkedOn && SIGNED_RELEASE.checkedOnEn && SIGNED_RELEASE.latestUnsignedVersion)
})
