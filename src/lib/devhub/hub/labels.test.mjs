/**
 * תוויות בעברית (labels.js): לכל ערך שהמסננים מכירים יש תווית. הרצה: node --test src/lib/devhub/hub/labels.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CI_LABELS, EFFORT_LABELS, EFFORT_ORDER, ISSUE_TYPE_LABELS, PR_STATE_LABELS, SOURCE_LABELS, WAITING_ON_LABELS, describeActivity, labelOf,
} from './labels.js'
import { CI_VALUES, PR_STATE_VALUES, SOURCE_VALUES, WAITING_VALUES } from './filters.js'

test('לכל ערך סינון יש תווית בעברית', () => {
  const he = /[\u05d0-\u05ea]/
  for (const [values, labels] of [[PR_STATE_VALUES, PR_STATE_LABELS], [CI_VALUES, CI_LABELS], [SOURCE_VALUES, SOURCE_LABELS], [WAITING_VALUES, WAITING_ON_LABELS], [EFFORT_ORDER, EFFORT_LABELS], [Object.keys(ISSUE_TYPE_LABELS), ISSUE_TYPE_LABELS]]) {
    for (const v of values) assert.match(labels[v] ?? '', he, `חסרה תווית ל-${v}`)
  }
})

test('labelOf: ערך לא מוכר חוזר כמו שהוא; ריק — מחרוזת ריקה', () => {
  assert.equal(labelOf(CI_LABELS, 'passing'), 'עברו')
  assert.equal(labelOf(CI_LABELS, 'weird'), 'weird')
  assert.equal(labelOf(CI_LABELS, null), '')
})

test('describeActivity: משפט לכל סוג, ריק לסוג לא מוכר', () => {
  assert.equal(describeActivity({ type: 'labeled', detail: { label: 'bug' } }), 'הוסיף את התווית bug')
  assert.equal(describeActivity({ type: 'renamed', detail: { from: 'a', to: 'b' } }), 'שינה את הכותרת מ"a" ל"b"')
  assert.equal(describeActivity({ type: 'crossReferenced', detail: { ref: 'otzaria#5' } }), 'הוזכר ב-otzaria#5')
  assert.equal(describeActivity({ type: 'closed' }), 'סגר')
  assert.equal(describeActivity({ type: 'assigned', detail: { assignee: null } }), 'שייך מטפל')
  assert.equal(describeActivity({ type: 'zzz' }), '')
  assert.equal(describeActivity(null), '')
})
