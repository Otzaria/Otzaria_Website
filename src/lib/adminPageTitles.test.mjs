import test from 'node:test'
import assert from 'node:assert/strict'
import { adminMessagesTitle, adminPageTitle, adminPluginsTitle } from './adminPageTitles.js'
import { MESSAGE_VIEWS } from './adminMessagesScreen/messagesQuery.js'
import { PLUGIN_VIEWS } from './adminPlugins/pluginsQuery.js'

test('adminPageTitle — השם מהסרגל, ומזהה לא מוכר הוא שגיאה', () => {
  assert.equal(adminPageTitle('users'), 'משתמשים – ניהול | ספריית אוצריא')
  assert.throws(() => adminPageTitle('nope'))
})

test('לכל תצוגה של תוספים והודעות כותרת משלה', () => {
  assert.equal(adminPluginsTitle('pending'), 'לאישור – תוספים – ניהול | ספריית אוצריא')
  assert.equal(new Set(PLUGIN_VIEWS.map(adminPluginsTitle)).size, PLUGIN_VIEWS.length)
  assert.equal(new Set(MESSAGE_VIEWS.map(adminMessagesTitle)).size, MESSAGE_VIEWS.length)
})
