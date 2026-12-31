import { test } from 'node:test'
import assert from 'node:assert/strict'
import { manifestWorksOffline, networkSupportLabel, resolveWorksOffline } from './pluginNetwork.js'
import { buildVersionEntries, resolveForAppVersion } from './pluginCompatibility.js'

test('גזירה מהמניפסט: רק true מפורש, ורק כשהתוסף משתמש ברשת', () => {
  assert.equal(manifestWorksOffline({ network: { enabled: true, required: false } }), true)
  assert.equal(manifestWorksOffline({ network: { enabled: false, required: false } }), false)
  assert.equal(manifestWorksOffline({ network: { required: false } }), false)
  assert.equal(manifestWorksOffline({ network: { enabled: true, required: 'false' } }), false)
  assert.equal(manifestWorksOffline({ network: { enabled: true, required: true } }), false)
  assert.equal(manifestWorksOffline({ network: { enabled: true } }), false)
  assert.equal(manifestWorksOffline({}), false)
  assert.equal(manifestWorksOffline(null), false)
  assert.equal(resolveWorksOffline(undefined, true), false)
})

test('שלוש התוויות', () => {
  assert.equal(networkSupportLabel({ requiresNetwork: false }), 'עובד בלי רשת')
  assert.equal(networkSupportLabel({ requiresNetwork: true, worksOffline: true }), 'עובד חלקית בלי רשת')
  assert.equal(networkSupportLabel({ requiresNetwork: true }), 'דורש רשת')
})

test('רשומות הגרסאות נושאות worksOffline לפי הגרסה, ובחירת גרסה תואמת מעתיקה אותו', () => {
  const entries = buildVersionEntries({
    _id: { toString: () => '6a3b41de42427e3be09afcba' },
    version: '2.0.0',
    compatibleWith: '0.9.96',
    requiresNetwork: true,
    versions: [
      { version: '1.0.0', compatibleWith: '0.9.90', requiresNetwork: true, worksOffline: true },
      { version: '0.9.0', compatibleWith: '0.9.89', requiresNetwork: false, worksOffline: true }
    ]
  })
  assert.deepEqual(entries.map((e) => e.worksOffline), [false, true, false])
  assert.equal(resolveForAppVersion({ versions: entries }, '0.9.95').worksOffline, true)
})
