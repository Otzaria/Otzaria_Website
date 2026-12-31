/**
 * מודל "משימות פנויות": שש הקבוצות, ההבחנה בין אחראי ניתוב למפתח, בקשות ממתינות שאינן מוציאות משימה מהרשימה,
 * ופעולת הצופה. הרצה: node --test src/lib/devhub/automation/freeTasks.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeIssue } from '../hub/testing/fixtures.js'
import { buildFreeTasksModel, classifyFreeTask, developersOf, routingOwnerOf, viewerAction } from './freeTasks.js'

const bucketOf = (o, ctx) => classifyFreeTask(makeIssue(o), ctx).bucket

test('שש הקבוצות: מוכן / התחלתי / מורכב / ממתין לסיווג / ממתין להחלטה / חסום', () => {
  assert.equal(bucketOf({ status: 'מוכן לטיפול' }), 'ready')
  assert.equal(bucketOf({}), 'ready')
  assert.equal(bucketOf({ labels: ['good first issue'] }), 'starter')
  assert.equal(bucketOf({ effort: 'S' }), 'starter')
  assert.equal(bucketOf({ effort: 'XL' }), 'complex')
  assert.equal(bucketOf({ subIssues: { total: 3, completed: 0 } }), 'complex')
  assert.equal(bucketOf({ status: 'ממתין לסיווג' }), 'triage')
  assert.equal(bucketOf({ labels: ['needs-triage'] }), 'triage')
  assert.equal(bucketOf({ labels: ['needs-decision'] }), 'decision')
  assert.equal(bucketOf({ status: 'ממתין למידע' }), 'decision')
  assert.equal(bucketOf({ blocked: true, blockedBy: ['otzaria#2'] }), 'blocked')
  assert.equal(bucketOf({ blocked: true, status: 'ממתין לסיווג', labels: ['good first issue'] }), 'blocked', 'חסום גובר')
  assert.equal(bucketOf({ labels: ['good first issue'], effort: 'L' }), 'complex', 'מורכב גובר על התחלתי')
})

test('לא פנוי: משויך, PR פתוח, סגור, ריפו לא פעיל/ארכיון/פורק, או PR — עם סיבה; PR סגור/ממוזג אינו מוציא', () => {
  const reason = (o) => classifyFreeTask(makeIssue(o)).reason
  assert.equal(reason({ assignees: ['dev-a'] }), 'assigned')
  assert.equal(reason({ linkedPrs: [{ key: 'otzaria#9', state: 'open', merged: false, draft: true, ci: 'none' }] }), 'has-open-pr')
  assert.equal(reason({ state: 'closed' }), 'closed')
  assert.equal(reason({ repoArchived: true }), 'repo-not-active')
  assert.equal(reason({ repoFork: true }), null)
  assert.equal(reason({ repoActive: false }), null)
  assert.equal(reason({ kind: 'pr' }), 'not-issue')
  assert.equal(classifyFreeTask(makeIssue({ linkedPrs: [{ key: 'otzaria#9', state: 'closed', merged: false, draft: false, ci: 'none' }] })).free, true)
})

test('אחראי ניתוב אינו מפתח: מתחזק מוצג כאחראי, והמשימה נשארת פנויה; תור לפי תווית route:*, ובלעדיה — מתחזקים משוערים (inferred)', () => {
  const queues = { search: { he: 'חיפוש', owners: ['maint'] } }
  const item = makeIssue({ labels: ['route:search'], maintainers: [{ login: 'other', inferred: true }] })
  assert.deepEqual(routingOwnerOf(item, queues), { queue: 'search', queueHe: 'חיפוש', owners: ['maint'], inferred: false, source: 'queue' })
  assert.equal(classifyFreeTask(item, { queues }).free, true)
  const inferred = routingOwnerOf(makeIssue({ maintainers: [{ login: 'ypl', inferred: true }] }), queues)
  assert.deepEqual([inferred.owners, inferred.inferred], [['ypl'], true])
  assert.equal(routingOwnerOf(makeIssue()), null)
  // מתחזק שנרשם במפורש כאחריות בלבד (שיוך לצורך אחריות) אינו מפתח; assignee רגיל כן
  const accountable = makeIssue({ assignees: ['maint'] })
  assert.equal(classifyFreeTask(accountable).free, false)
  assert.equal(classifyFreeTask(accountable, { routingOnlyAssignees: ['MAINT'] }).free, true)
  assert.deepEqual(developersOf(makeIssue({ assignees: ['maint', 'dev-a'] }), new Set(['maint'])), ['dev-a'])
})

test('מודל: קבוצות לפי הסדר, ממוינות לפי עדיפות; excluded נספר לפי סיבה; בקשות ממתינות מוצגות ואינן מוציאות את המשימה', () => {
  const items = [
    makeIssue({ number: 1, key: 'otzaria#1', nodeId: 'I_1', priority: 'Low' }),
    makeIssue({ number: 2, key: 'otzaria#2', nodeId: 'I_2', priority: 'Urgent' }),
    makeIssue({ number: 3, key: 'otzaria#3', nodeId: 'I_3', assignees: ['x'] }),
    makeIssue({ number: 4, key: 'otzaria#4', nodeId: 'I_4', state: 'closed' }),
    makeIssue({ number: 5, key: 'otzaria#5', nodeId: 'I_5', labels: ['good first issue'] }),
  ]
  const model = buildFreeTasksModel(items, { viewerLogin: 'vol', pendingClaims: { I_1: [{ by: 'vol', at: 't' }, { by: 'other', at: 't2' }] } })
  assert.deepEqual(model.groups.map((g) => g.id), ['ready', 'starter', 'complex', 'triage', 'decision', 'blocked'])
  assert.deepEqual(model.groups[0].rows.map((r) => r.key), ['otzaria#2', 'otzaria#1'])
  assert.deepEqual(model.groups[1].rows.map((r) => r.key), ['otzaria#5'])
  assert.deepEqual(model.excluded, { assigned: 1, closed: 1 })
  assert.equal(model.total, 3)
  const withClaim = model.groups[0].rows.find((r) => r.key === 'otzaria#1')
  assert.equal(withClaim.pendingClaims.length, 2)
  assert.equal(withClaim.action.id, 'cancel-claim')
  assert.equal(model.groups[0].rows.find((r) => r.key === 'otzaria#2').action.id, 'take')
})

test('פעולת הצופה: קח / ביטול בקשה / שחרר / אין; חסום וטרם-סווג — לא ניתן לקחת, עם סיבה; בלי התחברות — מושבת', () => {
  const row = (o = {}) => ({ free: true, bucket: 'ready', pendingClaims: [], developers: [], ...o })
  assert.deepEqual(viewerAction(row(), 'me'), { id: 'take', he: 'קח לטיפולי', enabled: true, disabledReason: null })
  assert.equal(viewerAction(row({ bucket: 'blocked' }), 'me').enabled, false)
  assert.equal(viewerAction(row({ bucket: 'blocked' }), 'me').disabledReason, 'המשימה חסומה')
  assert.equal(viewerAction(row({ bucket: 'triage' }), 'me').enabled, false)
  assert.equal(viewerAction(row({ pendingClaims: [{ by: 'ME' }] }), 'me').id, 'cancel-claim')
  assert.equal(viewerAction(row({ free: false, developers: ['me'] }), 'me').id, 'release')
  assert.equal(viewerAction(row({ free: false, developers: ['x'] }), 'me').enabled, false)
  assert.equal(viewerAction(row(), null).enabled, false)
})

test('תור לפי תחום מדויק בלבד, תווית מפורשת גוברת, התאמה כפולה לא מנחשת', () => {
  const queues = { search: { he: 'חיפוש', owners: ['maint'] }, core: { he: 'ליבה', owners: [] } }
  const item = makeIssue({ area: 'חיפוש' })
  assert.deepEqual(routingOwnerOf(item, queues), { queue: 'search', queueHe: 'חיפוש', owners: ['maint'], inferred: false, source: 'area' })
  assert.equal(routingOwnerOf({ ...item, labels: ['route:core'] }, queues).queue, 'core')
  assert.equal(routingOwnerOf(item, { ...queues, another: queues.search }), null)
  assert.equal(classifyFreeTask(item, { queues }).free, true)
})

test('routing uses explicit queue, then exact label then repo, without assigning a developer', () => {
  const queues = { core: { he: 'ליבה', owners: [], repos: ['otzaria'] }, ui: { he: 'ממשק', owners: [], labels: ['area:ui'] } }
  const item = makeIssue({ repo: 'OTZARIA', labels: ['area:ui'] })
  assert.equal(routingOwnerOf(item, queues).queue, 'ui')
  assert.equal(routingOwnerOf({ ...item, labels: [] }, queues).queue, 'core')
  assert.equal(routingOwnerOf({ ...item, labels: ['route:core', 'area:ui'] }, queues).queue, 'core')
  assert.equal(classifyFreeTask(item, { queues }).free, true)
})
