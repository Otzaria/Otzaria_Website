/**
 * סיווג תוויות לשבע משפחות (labelRules.js). הרצה:
 * node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/lib/devhub/labels/labelRules.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BOT_WRITTEN, EXPLICITLY_PROTECTED, FAMILIES, FAMILY_HE, LABEL_RULES, MEANINGS, classifyLabelFamily, isProtectedLabel } from './labelRules.js'

test('כל כלל מצביע על משמעות קיימת, וכל משמעות על משפחה מוכרת', () => {
  for (const [name, rule] of Object.entries(LABEL_RULES)) {
    assert.ok(MEANINGS[rule.meaning], `${name}: משמעות לא מוכרת ${rule.meaning}`)
    assert.ok(FAMILIES.includes(MEANINGS[rule.meaning].family), name)
  }
  for (const f of FAMILIES) assert.match(FAMILY_HE[f], /[א-ת]/)
})

test('החמש שהמפרט דורש לשמר מוגנות ובמשפחה הנכונה', () => {
  assert.deepEqual([...EXPLICITLY_PROTECTED], ['run-ci', 'automerge', 'goldens-approved', 'ui-baseline', 'flaky-ci'])
  for (const n of EXPLICITLY_PROTECTED) assert.equal(isProtectedLabel(n), true, n)
  for (const n of ['run-ci', 'automerge', 'goldens-approved', 'ui-baseline']) assert.equal(classifyLabelFamily(n).family, 'security', n)
  assert.equal(classifyLabelFamily('flaky-ci').family, 'operational')
  assert.equal(classifyLabelFamily('אושר לבדיקה').family, 'security')
})

test('סיווג דוגמאות מכל משפחה', () => {
  const fam = (n) => classifyLabelFamily(n).family
  assert.equal(fam('bug'), 'classification')
  assert.equal(fam('good first issue'), 'classification')
  assert.equal(fam('help wanted'), 'classification')
  assert.equal(fam('duplicate'), 'status')
  assert.equal(fam('wontfix'), 'status')
  assert.equal(fam('invalid'), 'status')
  assert.equal(fam('from-app'), 'source')
  assert.equal(fam('from-forum'), 'source')
  assert.equal(fam('codex'), 'source')
  assert.equal(fam('platform:windows'), 'platform')
  assert.equal(fam('platform:other'), 'platform')
  assert.equal(fam('dependencies'), 'operational')
  assert.equal(fam('wiki-log'), 'operational')
  assert.equal(fam('package:html'), 'classification')
  assert.equal(fam('p: flutter_svg'), 'classification')
})

test('משפחת העדיפות נשארת בלי תוויות בכוונה: עדיפות היא Issue Field', () => {
  assert.deepEqual(Object.keys(LABEL_RULES).filter((n) => classifyLabelFamily(n).family === 'priority'), [])
  assert.equal(MEANINGS.priority.sourceOfTruth, 'issue-field')
  assert.equal(MEANINGS['workflow-status'].sourceOfTruth, 'project-field')
})

test('לא מנוחשת: תווית חדשה לא מוכרת (ספק) = unknown, מוגנת, ומחכה לסיווג ידני', () => {
  const c = classifyLabelFamily('ספק')
  assert.deepEqual([c.known, c.family, c.protected, c.role], [false, 'unknown', true, 'unreviewed'])
  assert.match(c.note, /ידנית/)
})

test('תוויות שבוטים כותבים בשמן המדויק מוגנות (allowlist הפורום), ו-bug מוגנת גם שהיא מראה', () => {
  for (const n of BOT_WRITTEN) assert.equal(isProtectedLabel(n), true, n)
  assert.equal(classifyLabelFamily('bug').role, 'legacy-mirror')
  assert.equal(classifyLabelFamily('question').protected, false)
})

test('אין תווית עברית בכללים מלבד "אושר לבדיקה" (בלי תאומים עבריים)', () => {
  assert.deepEqual(Object.keys(LABEL_RULES).filter((n) => /[֐-׿]/.test(n)), ['אושר לבדיקה'])
})

test('regression: "אושר לבדיקה" לא מיוחסת לקוד האתר (ServiceReviewAdminCard מדפיס טקסט בלבד), אבל נשארת מוגנת', () => {
  const c = classifyLabelFamily('אושר לבדיקה')
  assert.deepEqual(c.consumers, [])
  assert.equal(c.protected, true)
  assert.match(c.note, /לא נמצא צרכן/)
})

test('החלטת בעלים: route:* היא תווית תפעולית מוגנת (בעלות ניתוב), לא סטטוס ולא נגזרת מ-Issue Status', () => {
  for (const n of ['route:triage', 'route:otzaria', 'route:library', 'route:x-y']) {
    const c = classifyLabelFamily(n)
    assert.deepEqual([c.known, c.family, c.role, c.protected], [true, 'operational', 'operational-untouchable', true], n)
    assert.equal(c.meaning, 'routing-owner')
  }
  assert.equal(classifyLabelFamily('route').known, false)
  assert.equal(classifyLabelFamily('routes:a').known, false)
})
