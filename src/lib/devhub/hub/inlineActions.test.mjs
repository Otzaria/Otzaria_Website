/**
 * פעולות ניהול ישירות (inlineActions.js): בניית הבקשה עם expected, אימות קלט, תרגום התשובה להודעה בעברית
 * (כולל 409), ועדכון מקומי אחרי הצלחה. טהור — בלי רשת.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeIssue, makePr } from './testing/fixtures.js'
import {
  applyInlineChange, availableActions, buildInlineBody, describeInlineResult, expectedFor, isSensitive, milestoneOptionsByRepo,
  selectOptions, takeActionFor, validateInlineInput,
} from './inlineActions.js'
import { ACTIONS } from '../../devhubActions/definitions.js'

const issue = makeIssue({ repo: 'otzaria', number: 5, assignees: ['dev-a'], labels: ['bug', 'good first issue'], priority: 'High', status: 'בעבודה', area: 'PDF', areaSource: 'project', issueType: 'Bug', effort: 'M', milestone: { title: 'v1.10.0', dueOn: null, number: 4 } })

test('כל פעולה שהממשק שולח מוכרת לשרת, והגוף שנבנה עובר את אימות הקלט של השרת', () => {
  const inputs = {
    assign: { login: '@dev-b' }, unassign: { assignee: 'dev-a' }, 'set-labels': { labelsAdd: 'help wanted, ui', labelsRemove: ['bug'] },
    'set-issue-type': { value: 'Feature' }, 'set-priority': { value: 'Urgent' }, 'set-effort': { value: 'L' }, 'set-status': { value: 'בסקירה' },
    'set-area': { value: 'חיפוש' }, 'set-milestone': { milestone: 7 }, 'add-to-project': {}, 'link-reference': { reference: 'otzaria-library#12' },
  }
  for (const [id, input] of Object.entries(inputs)) {
    assert.ok(ACTIONS[id], `${id} מוגדרת בשרת`)
    assert.deepEqual(validateInlineInput(id, input, issue), { ok: true }, id)
    const body = buildInlineBody(issue, id, input, { idempotencyKey: 'key-12345678', dryRun: true })
    const v = ACTIONS[id].validate(body)
    assert.equal(v.error, undefined, `${id}: ${v.error}`)
    assert.equal(body.dryRun, true)
  }
})

test('expected הוא הערך שהוצג: תחום שמגיע מהמאגר (לא מהלוח) נשלח כ-null; סטטוס ריק כ-null', () => {
  assert.equal(expectedFor(issue, 'set-area'), 'PDF')
  assert.equal(expectedFor({ ...issue, areaSource: 'repo' }, 'set-area'), null)
  assert.equal(expectedFor({ ...issue, status: null }, 'set-status'), null)
  assert.deepEqual(expectedFor(issue, 'assign'), ['dev-a'])
  assert.equal(expectedFor(issue, 'set-milestone'), 4)
  assert.equal(expectedFor({ ...issue, milestone: null }, 'set-milestone'), null)
})

test('אימות קלט בצד הלקוח: מטפל כפול, תגית משני הצדדים, הפניה לעצמו, ערך לא ברשימה', () => {
  assert.match(validateInlineInput('assign', { login: 'dev-a' }, issue).error, /כבר משויך/)
  assert.match(validateInlineInput('assign', { login: 'bad name!' }, issue).error, /לא תקין/)
  assert.match(validateInlineInput('set-labels', { labelsAdd: 'x', labelsRemove: ['x'] }, issue).error, /גם להוספה וגם להסרה/)
  assert.match(validateInlineInput('set-labels', { labelsAdd: '', labelsRemove: [] }, issue).error, /בחרו תגית/)
  assert.match(validateInlineInput('link-reference', { reference: 'otzaria#5' }, issue).error, /לעצמו/)
  assert.match(validateInlineInput('link-reference', { reference: 'nope' }, issue).error, /מאגר#מספר/)
  assert.match(validateInlineInput('set-priority', { value: 'Huge' }, issue).error, /בחרו ערך/)
  assert.match(validateInlineInput('unassign', { assignee: 'someone-else' }, issue).error, /בחרו מטפל/)
})

test('פעולות רגישות עוברות תצוגה מקדימה; שינוי פשוט (עדיפות, Effort, סוג, תחום) ישיר', () => {
  for (const id of ['assign', 'unassign', 'set-labels', 'set-status', 'set-milestone', 'add-to-project', 'link-reference']) assert.equal(isSensitive(id), true, id)
  for (const id of ['set-priority', 'set-effort', 'set-issue-type', 'set-area']) assert.equal(isSensitive(id), false, id)
})

test('הפעולות הזמינות: issue בלבד; unassign רק כשיש מטפל; כבוי כשחבילת הפעולות כבויה; PR — אין (מיזוג ו-Diff נשארים ב-GitHub)', () => {
  assert.ok(availableActions(issue).includes('unassign'))
  assert.ok(!availableActions({ ...issue, assignees: [] }).includes('unassign'))
  assert.deepEqual(availableActions(issue, { actionsEnabled: false }), [])
  assert.deepEqual(availableActions(makePr()), [])
})

test('תשובות השרת → הודעות בעברית: תוכנית, בוצע, noop, 409 (עם ערך נוכחי וריענון), הרשאה, חיבור, לא ודאי', () => {
  const plan = describeInlineResult(200, { ok: true, result: 'dry-run', plan: [{ kind: 'rest' }] })
  assert.equal(plan.kind, 'plan'); assert.equal(plan.refresh, false); assert.equal(plan.plan.length, 1)
  const done = describeInlineResult(200, { ok: true, result: 'done', done: ['שיוך ל-x'] })
  assert.equal(done.kind, 'done'); assert.equal(done.refresh, true); assert.equal(done.title, 'בוצע.')
  assert.equal(describeInlineResult(200, { ok: true, result: 'done', replay: true }).title, 'הפעולה כבר בוצעה (אותה בקשה).')
  assert.equal(describeInlineResult(200, { ok: true, result: 'noop' }).kind, 'noop')
  const conflict = describeInlineResult(409, { ok: false, error: 'conflict', current: ['dev-b'] })
  assert.equal(conflict.kind, 'conflict'); assert.deepEqual(conflict.current, ['dev-b']); assert.equal(conflict.refresh, true)
  assert.match(conflict.title, /מישהו אחר שינה/)
  assert.equal(describeInlineResult(409, { ok: false, error: 'idempotency_conflict', message: 'מפתח כבר שימש' }).refresh, false)
  assert.match(describeInlineResult(403, { ok: false, error: 'github_permission' }).title, /הרשאה מספיקה/)
  assert.match(describeInlineResult(403, { ok: false, error: 'github_not_linked' }).title, /חשבון GitHub מקושר/)
  assert.match(describeInlineResult(0, null).title, /אין חיבור/)
  const unsure = describeInlineResult(502, { ok: false, uncertain: true, message: 'לא ניתן לאמת' })
  assert.equal(unsure.uncertain, true); assert.equal(unsure.refresh, true)
  assert.equal(describeInlineResult(429, { ok: false, message: 'מגבלת קצב' }).tone, 'warning')
})

test('עדכון מקומי אחרי הצלחה לכל פעולה (ללא שינוי הפריט המקורי)', () => {
  const before = JSON.stringify(issue)
  assert.deepEqual(applyInlineChange(issue, 'assign', { login: '@dev-b' }).assignees, ['dev-a', 'dev-b'])
  assert.deepEqual(applyInlineChange(issue, 'unassign', { assignee: 'DEV-A' }).assignees, [])
  assert.deepEqual(applyInlineChange(issue, 'set-labels', { labelsAdd: 'ui', labelsRemove: ['bug'] }).labels, ['good first issue', 'ui'])
  assert.equal(applyInlineChange(issue, 'set-priority', { value: 'Low' }).priority, 'Low')
  const area = applyInlineChange({ ...issue, areaSource: 'repo' }, 'set-area', { value: 'חיפוש' })
  assert.deepEqual([area.area, area.areaSource], ['חיפוש', 'project'])
  const ms = applyInlineChange(issue, 'set-milestone', { milestone: 7 }, { milestones: [{ number: 7, title: 'v2.0.0' }] })
  assert.equal(ms.milestone.title, 'v2.0.0')
  assert.equal(applyInlineChange(issue, 'set-milestone', { milestone: null }).milestone, null)
  assert.deepEqual(applyInlineChange(issue, 'take', {}, { viewerLogin: 'me' }).assignees, ['dev-a', 'me'])
  assert.deepEqual(applyInlineChange(issue, 'release', {}, { viewerLogin: 'dev-a' }).assignees, [])
  assert.equal(JSON.stringify(issue), before)
})

test('takeActionFor: פנוי → קח; מוקצה אליי → שחרר; מוקצה לאחר → אין; PR → אין; חסום → מושבת', () => {
  assert.equal(takeActionFor(makeIssue(), 'me').id, 'take')
  assert.equal(takeActionFor(makeIssue({ blocked: true }), 'me').enabled, false)
  assert.equal(takeActionFor(makeIssue({ assignees: ['me'] }), 'me').id, 'release')
  assert.equal(takeActionFor(makeIssue({ assignees: ['x'] }), 'me').id, 'none')
  assert.equal(takeActionFor(makePr(), 'me').id, 'none')
  assert.equal(takeActionFor(makeIssue(), null).enabled, false)
})

test('אפשרויות בחירה וגרסאות יעד לפי מאגר', () => {
  assert.deepEqual(selectOptions('set-priority').map((o) => o.value), ['Urgent', 'High', 'Medium', 'Low'])
  assert.deepEqual(selectOptions('set-effort').map((o) => o.value), ['S', 'M', 'L', 'XL'])
  const m = milestoneOptionsByRepo([makeIssue({ repo: 'Otzaria', milestone: { title: 'v1', number: 1 } }), makeIssue({ repo: 'otzaria', number: 2, milestone: { title: 'v1', number: 1 } }), makeIssue({ number: 3 })])
  assert.deepEqual(m.get('otzaria'), [{ number: 1, title: 'v1' }])
})
