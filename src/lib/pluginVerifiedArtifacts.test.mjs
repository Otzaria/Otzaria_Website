/**
 * האימות קשור לתוצר הפצה (גרסה + SHA-256), וה-iat עולה ממש (src/lib/pluginVerifiedArtifacts.js).
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MISSING_SHA256_ERROR,
  artifactForVersion,
  carryVerification,
  currentArtifact,
  deriveIsVerified,
  isPubliclyListed,
  nextTrustMarksUpdatedAt,
  planTrustMarksUpdate,
  settleTrustMarks,
  trustMarksState,
  trustTokenIat
} from './pluginVerifiedArtifacts.js'

const SHA_A = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)
const SHA_C = 'c'.repeat(64)
const T0 = new Date('2026-12-17T10:00:00Z')
const NOW = new Date('2026-12-17T12:00:00.400Z')
const sec = (date) => date.getTime() / 1000

const plugin = (extra = {}) => ({
  version: '2.0.0',
  pluginFileSha256: SHA_B,
  versions: [{ version: '1.0.0', pluginFileSha256: SHA_A }],
  verifiedArtifacts: [],
  isVerified: false,
  aiTorahContent: false,
  trustMarksUpdatedAt: T0,
  ...extra
})

test('התוצר הנוכחי ולפי גרסה; טביעה חסרה או פגומה — null', () => {
  assert.deepEqual(currentArtifact(plugin()), { version: '2.0.0', sha256: SHA_B })
  assert.deepEqual(currentArtifact(plugin({ pluginFileSha256: SHA_B.toUpperCase() })), { version: '2.0.0', sha256: SHA_B })
  assert.equal(currentArtifact(plugin({ pluginFileSha256: null })), null)
  assert.equal(currentArtifact(plugin({ pluginFileSha256: 'zz' })), null)
  assert.deepEqual(artifactForVersion(plugin(), '1.0.0'), { version: '1.0.0', sha256: SHA_A })
  assert.deepEqual(artifactForVersion(plugin(), '2.0.0'), { version: '2.0.0', sha256: SHA_B })
  assert.equal(artifactForVersion(plugin(), '3.0.0'), null)
})

test('isVerified נגזר מהתוצר הנוכחי בלבד: גרסה אחרת או קובץ אחר באותה גרסה — לא מאומת', () => {
  assert.equal(deriveIsVerified(plugin({ verifiedArtifacts: [{ version: '2.0.0', sha256: SHA_B }] })), true)
  assert.equal(deriveIsVerified(plugin({ verifiedArtifacts: [{ version: '1.0.0', sha256: SHA_A }] })), false)
  assert.equal(deriveIsVerified(plugin({ verifiedArtifacts: [{ version: '2.0.0', sha256: SHA_C }] })), false)
  assert.equal(deriveIsVerified(plugin({ pluginFileSha256: null, verifiedArtifacts: [{ version: '2.0.0', sha256: SHA_B }] })), false)
})

test('iat עולה ממש: גם לשני שינויים באותה שנייה, וגם כששעון השרת מאחור', () => {
  const first = nextTrustMarksUpdatedAt(trustTokenIat(plugin()), NOW)
  assert.equal(sec(first), Math.floor(sec(NOW)))
  const second = nextTrustMarksUpdatedAt(trustTokenIat(plugin({ trustMarksUpdatedAt: first })), NOW)
  assert.equal(sec(second), sec(first) + 1)
  const third = nextTrustMarksUpdatedAt(trustTokenIat(plugin({ trustMarksUpdatedAt: second })), NOW)
  assert.equal(sec(third), sec(first) + 2)
  // מסמך ישן בלי trustMarksUpdatedAt — מעל createdAt (ה-iat שכבר נחתם)
  const future = new Date('2030-01-01T00:00:00Z')
  assert.equal(sec(nextTrustMarksUpdatedAt(trustTokenIat({ createdAt: future }), NOW)), sec(future) + 1)
})

test('ביטול במסמך ישן בלי trustMarksUpdatedAt: הרצפה היא ה-iat שלפני הביטול (verifiedAt), גם כשהשעון מאחור', () => {
  // האסימון הירוק נחתם עם iat=verifiedAt; הביטול מאפס את verifiedAt, ולכן הרצפה נלקחת מלפניו
  const verifiedAt = new Date('2030-06-01T00:00:00Z')
  const legacy = plugin({
    trustMarksUpdatedAt: null, createdAt: new Date('2026-01-01T00:00:00Z'), verifiedAt,
    isVerified: true, verifiedArtifacts: [{ version: '2.0.0', sha256: SHA_B }]
  })
  const { set } = planTrustMarksUpdate(legacy, { isVerified: false }, { now: NOW })
  assert.equal(set.verifiedAt, null)
  assert.equal(sec(set.trustMarksUpdatedAt), sec(verifiedAt) + 1)
})

test('נראות בבדיקת העדכונים: השהיה, החזרה, אישור וביטול אישור מעלים iat; שינוי שאינו נוגע בנראות — לא', () => {
  const live = plugin({ isApproved: true, isHidden: false, isSuspended: false })
  assert.equal(isPubliclyListed(live), true)
  const before = trustMarksState(live)
  for (const change of [{ isSuspended: true }, { isApproved: false }, { isHidden: true }]) {
    const settled = settleTrustMarks(before, { ...live, ...change }, NOW)
    assert.ok(sec(settled.trustMarksUpdatedAt) > sec(T0), JSON.stringify(change))
  }
  const suspended = { ...live, isSuspended: true }
  const resumed = settleTrustMarks(trustMarksState(suspended), { ...suspended, isSuspended: false }, NOW)
  assert.ok(sec(resumed.trustMarksUpdatedAt) > sec(T0))
  // מושהה ואז מבוטל אישורו — עדיין לא ברשימה, אין שינוי
  assert.deepEqual(settleTrustMarks(trustMarksState(suspended), { ...suspended, isApproved: false }, NOW), { isVerified: false })
})

test('אימות: מוסיף את התוצר הנוכחי, מאמת, ו-iat עולה; שוב — אין שינוי', () => {
  const { set } = planTrustMarksUpdate(plugin(), { isVerified: true }, { userId: 'admin', now: NOW })
  assert.deepEqual(set.verifiedArtifacts, [{ version: '2.0.0', sha256: SHA_B, verifiedAt: NOW, verifiedBy: 'admin' }])
  assert.equal(set.isVerified, true)
  assert.equal(set.verifiedBy, 'admin')
  assert.ok(sec(set.trustMarksUpdatedAt) > sec(T0))
  const again = planTrustMarksUpdate(plugin({ ...set }), { isVerified: true }, { userId: 'admin', now: NOW })
  assert.deepEqual(again.set, {})
})

test('אימות בלי טביעת SHA-256 לקובץ הנוכחי — שגיאה ברורה, בלי שינוי', () => {
  assert.deepEqual(planTrustMarksUpdate(plugin({ pluginFileSha256: null }), { isVerified: true }), { error: MISSING_SHA256_ERROR })
})

test('ביטול: כל הגרסאות יוצאות מהרשימה, iat עולה; גם כשהקובץ הנוכחי כבר לא היה מאומת', () => {
  const verified = plugin({
    isVerified: true,
    verifiedArtifacts: [{ version: '1.0.0', sha256: SHA_A }, { version: '2.0.0', sha256: SHA_B }]
  })
  const { set } = planTrustMarksUpdate(verified, { isVerified: false }, { now: NOW })
  assert.deepEqual(set.verifiedArtifacts, [])
  assert.equal(set.isVerified, false)
  assert.equal(set.verifiedAt, null)
  assert.ok(sec(set.trustMarksUpdatedAt) > sec(T0))

  const onlyOld = plugin({ verifiedArtifacts: [{ version: '1.0.0', sha256: SHA_A }] })
  const revokeOld = planTrustMarksUpdate(onlyOld, { isVerified: false }, { now: NOW }).set
  assert.deepEqual(revokeOld.verifiedArtifacts, [])
  assert.equal('isVerified' in revokeOld, false) // הנוכחי ממילא לא מאומת
  assert.ok(sec(revokeOld.trustMarksUpdatedAt) > sec(T0))

  assert.deepEqual(planTrustMarksUpdate(plugin(), { isVerified: false }).set, {})
})

test('הצהרת התוכן התורני: שינוי או נעילה מעלים iat', () => {
  const changed = planTrustMarksUpdate(plugin(), { aiTorahContent: true }, { now: NOW }).set
  assert.equal(changed.aiTorahContent, true)
  assert.equal(changed.aiTorahContentSetByAdmin, true)
  assert.ok(changed.trustMarksUpdatedAt)
  const same = planTrustMarksUpdate(plugin(), { aiTorahContent: false }, { now: NOW }).set
  assert.equal(same.aiTorahContentSetByAdmin, true)
  assert.ok(sec(same.trustMarksUpdatedAt) > sec(T0))
  assert.deepEqual(planTrustMarksUpdate(plugin({ aiTorahContentSetByAdmin: true }), { aiTorahContent: false }).set, {})
})

test('החלפת הקובץ של תוסף מאומת: לא מאומת עוד, iat עולה; העברת האימות — נשאר מאומת', () => {
  const live = plugin({ isVerified: true, verifiedArtifacts: [{ version: '2.0.0', sha256: SHA_B }] })
  const before = trustMarksState(live)
  const wasVerified = deriveIsVerified(live)

  const dropped = { ...live, version: '2.1.0', pluginFileSha256: SHA_C }
  const settled = settleTrustMarks(before, dropped, NOW)
  assert.equal(settled.isVerified, false)
  assert.ok(sec(settled.trustMarksUpdatedAt) > sec(T0))

  const carried = { ...live, version: '2.1.0', pluginFileSha256: SHA_C }
  assert.equal(carryVerification(carried, { wasVerified, userId: 'admin', now: NOW }), true)
  const after = settleTrustMarks(before, carried, NOW)
  assert.equal(after.isVerified, true)
  assert.ok(after.trustMarksUpdatedAt, 'רשימת המאומתים השתנתה — iat עולה')
  assert.deepEqual(carried.verifiedArtifacts.map((a) => a.version), ['2.0.0', '2.1.0'])

  // תוסף שלא היה מאומת — אין מה להעביר
  const unverified = { ...plugin(), pluginFileSha256: SHA_C }
  assert.equal(carryVerification(unverified, { wasVerified: false, now: NOW }), false)
  assert.deepEqual(unverified.verifiedArtifacts, [])
})

test('עריכה שאינה נוגעת בקובץ או בסימנים — iat לא זז', () => {
  const live = plugin({ isVerified: true, verifiedArtifacts: [{ version: '2.0.0', sha256: SHA_B }] })
  assert.deepEqual(settleTrustMarks(trustMarksState(live), { ...live, description: 'אחר' }, NOW), { isVerified: true })
})

test('נעילת אותה הצהרה מבטלת כתיבות מפתח שכבר החלו', () => {
  const current = plugin()
  const locked = { ...current, aiTorahContentSetByAdmin: true }
  const settled = settleTrustMarks(trustMarksState(current), locked, T0)
  assert.equal(sec(settled.trustMarksUpdatedAt), sec(T0) + 1)
})
