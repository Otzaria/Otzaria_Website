// טסטים ל-pluginSuccessor.js — סימון רשומה בחנות כמוחלפת בתוסף אחר.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parsePluginIdInput, successorError, successorRef } from './pluginSuccessor.js'

const A = '6af1c695f8135e97411cd23e'
const B = '6b00280273254e78d661035e'

test('parsePluginIdInput — מזהה, או קישור לדף התוסף (גם עם @גרסה, תת-נתיב ו-query)', () => {
  assert.equal(parsePluginIdInput(B), B)
  assert.equal(parsePluginIdInput(`  ${B.toUpperCase()}  `), B)
  assert.equal(parsePluginIdInput(`https://otzaria.org/plugins/${B}`), B)
  assert.equal(parsePluginIdInput(`/plugins/${B}@2.3.8`), B)
  assert.equal(parsePluginIdInput(`https://otzaria.org/plugins/${B}/service?x=1`), B)
  assert.equal(parsePluginIdInput(`https://otzaria.org/plugins/${B}#top`), B)
})

test('parsePluginIdInput — קלט אחר: null', () => {
  for (const bad of [null, undefined, 42, '', 'abc', `${B}0`, `/plugins/${B}0`, `/books/${B}`, 'com.example.plugin']) {
    assert.equal(parsePluginIdInput(bad), null, String(bad))
  }
})

test('successorError — מקרים חוקיים ולא חוקיים', () => {
  const plugin = { _id: A }
  const successor = { _id: B, supersededBy: null }
  assert.equal(successorError({ plugin, successor }), null)
  assert.match(successorError({ plugin: null, successor }), /לא נמצא/)
  assert.match(successorError({ plugin, successor: null }), /המחליף לא נמצא/)
  assert.match(successorError({ plugin, successor: { _id: A } }), /את עצמו/)
  assert.match(successorError({ plugin, successor: { _id: B, supersededBy: 'x' } }), /גם התוסף המחליף/)
  assert.match(successorError({ plugin, successor, hasPredecessors: true }), /תוספים אחרים/)
})

test('successorRef — הפרטים הציבוריים', () => {
  assert.deepEqual(successorRef({ _id: { toString: () => B }, name: 'חיפוש בדיבור', pluginUid: 'com.x.y' }),
    { id: B, uid: 'com.x.y', name: 'חיפוש בדיבור', storeUrl: `/plugins/${B}` })
  assert.equal(successorRef({ _id: B, name: 'n' }).uid, null)
})
