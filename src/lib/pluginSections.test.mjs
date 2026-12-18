/**
 * מדורי החנות וסימני האמון (src/lib/pluginSections.js). הרצה: npm run test:node
 * אותו חוזה נצרך באפליקציה ובתוסף החנות — שמות השדות, הפרמטר והכלל של הנקודה.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_PLUGIN_SECTION,
  PLUGIN_SECTIONS,
  countBySection,
  isInPluginSection,
  parsePluginMarksUpdate,
  parsePluginSection,
  pluginDot,
  pluginMarkFields,
  pluginSectionFilter,
  presentDotKinds,
  readPluginSectionParam,
  readYesNoFormValue,
  withPluginMarks,
  withPluginSection
} from './pluginSections.js'

const id = (value) => ({ toString: () => value })

test('המדורים: מאומתים ראשון וברירת המחדל', () => {
  assert.deepEqual(PLUGIN_SECTIONS, ['verified', 'independent'])
  assert.equal(DEFAULT_PLUGIN_SECTION, 'verified')
})

test('פרמטר section: חסר — כל התוספים; ערך לא מוכר — invalid', () => {
  const read = (query) => readPluginSectionParam(new URLSearchParams(query))
  assert.deepEqual(read(''), { section: null, invalid: false })
  assert.deepEqual(read('section='), { section: null, invalid: false })
  assert.deepEqual(read('section=verified'), { section: 'verified', invalid: false })
  assert.deepEqual(read('section=independent'), { section: 'independent', invalid: false })
  assert.deepEqual(read('section=all'), { section: null, invalid: true })
  assert.equal(parsePluginSection(' independent '), 'independent')
  assert.equal(parsePluginSection(undefined), null)
})

test('תנאי Mongo: מאומתים — isVerified:true; עצמאיים — כל מי שאינו true (כולל מסמך ישן בלי השדה)', () => {
  assert.deepEqual(pluginSectionFilter('verified'), { isVerified: true })
  assert.deepEqual(pluginSectionFilter('independent'), { isVerified: { $ne: true } })
  assert.deepEqual(pluginSectionFilter(null), {})
})

test('שיוך למדור בזיכרון זהה לתנאי ה-Mongo', () => {
  assert.equal(isInPluginSection({ isVerified: true }, 'verified'), true)
  assert.equal(isInPluginSection({}, 'verified'), false)
  assert.equal(isInPluginSection({}, 'independent'), true)
  assert.equal(isInPluginSection({ isVerified: false }, 'independent'), true)
  assert.equal(isInPluginSection({ isVerified: true }, null), true)
  assert.deepEqual(countBySection([{ isVerified: true }, {}, { isVerified: false }]), { verified: 1, independent: 2 })
})

test('השדות הציבוריים תמיד בוליאניים', () => {
  assert.deepEqual(pluginMarkFields({}), { isVerified: false, aiTorahContent: false })
  assert.deepEqual(pluginMarkFields(null), { isVerified: false, aiTorahContent: false })
  assert.deepEqual(pluginMarkFields({ isVerified: 'yes', aiTorahContent: 1 }), { isVerified: false, aiTorahContent: false })
  assert.deepEqual(pluginMarkFields({ isVerified: true, aiTorahContent: true }), { isVerified: true, aiTorahContent: true })
})

test('כלל הנקודה: מאומת גובר; אדום רק לתוכן תורני מבינה מלאכותית שלא אומת', () => {
  assert.equal(pluginDot({ isVerified: true, aiTorahContent: true }), 'green')
  assert.equal(pluginDot({ isVerified: true, aiTorahContent: false }), 'green')
  assert.equal(pluginDot({ isVerified: false, aiTorahContent: true }), 'red')
  assert.equal(pluginDot({ isVerified: false, aiTorahContent: false }), null)
  assert.equal(pluginDot({}), null)
  assert.deepEqual(presentDotKinds([{ aiTorahContent: true }, {}, { isVerified: true }]), ['green', 'red'])
  assert.deepEqual(presentDotKinds([{}]), [])
})

test('בדיקת העדכונים: כל רשומה (גם hasUpdate:false) — הסימנים ואסימון הגרסה המותקנת; עדכון — גם של היעד', () => {
  const plugins = [
    { _id: id('a'), isVerified: true, aiTorahContent: false },
    { _id: id('b'), aiTorahContent: true },
    { _id: id('c') }
  ]
  const requests = [
    { uid: 'org.a', installedVersion: '1.0.0' },
    { uid: 'org.b', installedVersion: '3.0.0' },
    { uid: 'org.c', installedVersion: '0.5.0' }
  ]
  const updates = [
    { uid: 'org.a', id: 'a', hasUpdate: true, version: '2.0.0' },
    { uid: 'org.b', id: 'b', hasUpdate: false, incompatible: { latestVersion: '3.0.0' } },
    { uid: 'org.c', id: 'c', hasUpdate: false, requiresServiceCheck: true }
  ]
  const tokenFor = (plugin, version) => `token-${plugin._id.toString()}@${version}`
  assert.deepEqual(withPluginMarks(updates, plugins, requests, tokenFor), [
    { uid: 'org.a', id: 'a', hasUpdate: true, version: '2.0.0', isVerified: true, aiTorahContent: false, trustToken: 'token-a@1.0.0', targetTrustToken: 'token-a@2.0.0' },
    { uid: 'org.b', id: 'b', hasUpdate: false, incompatible: { latestVersion: '3.0.0' }, isVerified: false, aiTorahContent: true, trustToken: 'token-b@3.0.0' },
    { uid: 'org.c', id: 'c', hasUpdate: false, requiresServiceCheck: true, isVerified: false, aiTorahContent: false, trustToken: 'token-c@0.5.0' }
  ])
  const withoutKey = withPluginMarks(updates, plugins, requests)
  assert.equal(withoutKey[0].trustToken, null)
  assert.equal(withoutKey[0].targetTrustToken, null)
})

test('עדכון של מנהל: בוליאניים בלבד', () => {
  assert.deepEqual(parsePluginMarksUpdate({ isVerified: true }), { marks: { isVerified: true } })
  assert.deepEqual(parsePluginMarksUpdate({ isVerified: false, aiTorahContent: true, other: 1 }), {
    marks: { isVerified: false, aiTorahContent: true }
  })
  assert.ok(parsePluginMarksUpdate({ isVerified: 'true' }).error)
  assert.ok(parsePluginMarksUpdate({ aiTorahContent: 1 }).error)
  assert.ok(parsePluginMarksUpdate({}).error)
  assert.ok(parsePluginMarksUpdate(null).error)
  assert.ok(parsePluginMarksUpdate([true]).error)
})

test('ערך "כן/לא" מטופס: רק true/false מפורשים', () => {
  assert.equal(readYesNoFormValue('true'), true)
  assert.equal(readYesNoFormValue('false'), false)
  assert.equal(readYesNoFormValue(null), null)
  assert.equal(readYesNoFormValue('on'), null)
})

test('קישור בתוך המדור: ברירת המחדל לא נכתבת בכתובת', () => {
  assert.equal(withPluginSection('/plugins/all', 'verified'), '/plugins/all')
  assert.equal(withPluginSection('/plugins/all', undefined), '/plugins/all')
  assert.equal(withPluginSection('/plugins/all', 'independent'), '/plugins/all?section=independent')
  assert.equal(withPluginSection('/plugins/search?q=x', 'independent'), '/plugins/search?q=x&section=independent')
})
