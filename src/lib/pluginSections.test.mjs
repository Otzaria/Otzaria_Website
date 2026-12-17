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
  trustMarksChanged,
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

test('בדיקת העדכונים: כל רשומה (גם hasUpdate:false) מקבלת את שני השדות', () => {
  const plugins = [
    { _id: id('a'), isVerified: true, aiTorahContent: false },
    { _id: id('b'), aiTorahContent: true }
  ]
  const updates = [
    { uid: 'org.a', id: 'a', hasUpdate: true, version: '2.0.0' },
    { uid: 'org.b', id: 'b', hasUpdate: false, incompatible: { latestVersion: '3.0.0' } },
    { uid: 'org.c', id: 'c', hasUpdate: false, requiresServiceCheck: true }
  ]
  const tokenFor = (plugin) => `token-${plugin._id.toString()}`
  assert.deepEqual(withPluginMarks(updates, plugins, tokenFor), [
    { uid: 'org.a', id: 'a', hasUpdate: true, version: '2.0.0', isVerified: true, aiTorahContent: false, trustToken: 'token-a' },
    { uid: 'org.b', id: 'b', hasUpdate: false, incompatible: { latestVersion: '3.0.0' }, isVerified: false, aiTorahContent: true, trustToken: 'token-b' },
    { uid: 'org.c', id: 'c', hasUpdate: false, requiresServiceCheck: true, isVerified: false, aiTorahContent: false, trustToken: null }
  ])
  assert.equal(withPluginMarks(updates, plugins)[0].trustToken, null)
})

test('trustMarksChanged: רק שינוי בפועל של אחד הסימנים', () => {
  assert.equal(trustMarksChanged({ isVerified: false }, { isVerified: true }), true)
  assert.equal(trustMarksChanged({ isVerified: true }, { isVerified: true, verifiedAt: new Date() }), false)
  assert.equal(trustMarksChanged({}, { aiTorahContent: false }), false)
  assert.equal(trustMarksChanged({}, { aiTorahContent: true }), true)
})

test('עדכון של מנהל: בוליאניים בלבד; אימות רושם מתי ומי, וביטול מנקה', () => {
  const now = new Date('2026-12-17T10:00:00Z')
  assert.deepEqual(parsePluginMarksUpdate({ isVerified: true }, { userId: 'admin1', now }), {
    set: { isVerified: true, verifiedAt: now, verifiedBy: 'admin1' }
  })
  assert.deepEqual(parsePluginMarksUpdate({ isVerified: false }, { userId: 'admin1', now }), {
    set: { isVerified: false, verifiedAt: null, verifiedBy: null }
  })
  // קביעה של מנהל נעולה מפני עריכת המפתח (aiTorahContentSetByAdmin)
  assert.deepEqual(parsePluginMarksUpdate({ aiTorahContent: true }, { userId: 'admin1', now }), {
    set: { aiTorahContent: true, aiTorahContentSetByAdmin: true }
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
