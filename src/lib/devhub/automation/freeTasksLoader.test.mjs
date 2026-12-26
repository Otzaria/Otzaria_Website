/**
 * טעינת "משימות פנויות" (freeTasksLoader.js): בקשות claim ממתינות מה-store, נרמול תורי ניתוב (route:<queue>) בלי להמציא תור
 * או בעלים, ושילוב הכול במודל — בלי רשת. הרצה: node --test src/lib/devhub/automation/freeTasksLoader.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeIssue } from '../hub/testing/fixtures.js'
import { createMemoryStore } from './store.js'
import { loadFreeTasks, normalizeQueues, pendingClaimsByNode } from './freeTasksLoader.js'

test('pendingClaimsByNode: רק בקשות take ממתינות, מקובצות לפי nodeId', async () => {
  const store = createMemoryStore()
  await store.insertIfAbsent('claims', 'I_1:vol:take', { nodeId: 'I_1', claimant: 'vol', kind: 'take', status: 'pending', createdAt: '2026-12-01T00:00:00Z' })
  await store.insertIfAbsent('claims', 'I_1:v2:take', { nodeId: 'I_1', claimant: 'v2', kind: 'take', status: 'rejected', createdAt: '2026-12-01T00:00:00Z' })
  await store.insertIfAbsent('claims', 'I_1:v3:release', { nodeId: 'I_1', claimant: 'v3', kind: 'release', status: 'pending', createdAt: '2026-12-01T00:00:00Z' })
  assert.deepEqual(await pendingClaimsByNode(store), { I_1: [{ by: 'vol', at: '2026-12-01T00:00:00Z' }] })
})

test('normalizeQueues: שם תור ושמות בעלים תקינים בלבד; בלי קלט — ריק (לא ממציאים תור)', () => {
  assert.deepEqual(normalizeQueues({}), {})
  assert.deepEqual(normalizeQueues(null), {})
  assert.deepEqual(normalizeQueues({ search: { he: 'חיפוש', owners: ['maint', 'bad name!'] }, 'Bad Q': { owners: [] }, nohe: { owners: ['a'] }, broken: 5 }),
    { search: { he: 'חיפוש', owners: ['maint'] }, nohe: { he: 'nohe', owners: ['a'] } })
})

test('loadFreeTasks: אחראי הניתוב (route:) נפרד מהמפתח, בקשה ממתינה מוצגת, וכישלון בטעינת הבקשות מדווח ואינו מפיל את המסך', async () => {
  const items = [makeIssue({ number: 1, nodeId: 'I_1', labels: ['route:search'] }), makeIssue({ number: 2, nodeId: 'I_2', assignees: ['dev'] })]
  const loadScreen = async () => ({ items, partial: true, reasons: [{ code: 'truncated', he: 'חלקי' }], fetchedAt: 'T' })
  const store = createMemoryStore()
  await store.insertIfAbsent('claims', 'I_1:vol:take', { nodeId: 'I_1', claimant: 'vol', kind: 'take', status: 'pending', createdAt: 'x' })
  const out = await loadFreeTasks({ github: {}, access: {}, org: 'Otzaria', catalogRepos: [], store, viewerLogin: 'vol', queues: { search: { he: 'חיפוש', owners: ['maint'] } }, loadScreen })
  const row = out.model.groups.flatMap((g) => g.rows)[0]
  assert.equal(out.model.total, 1)
  assert.deepEqual([row.routingOwner.queue, row.routingOwner.owners, row.developers], ['search', ['maint'], []])
  assert.equal(row.pendingClaims.length, 1)
  assert.equal(row.action.id, 'cancel-claim')
  assert.deepEqual([out.partial, out.claimsFailed], [true, false])
  const broken = await loadFreeTasks({ github: {}, access: {}, org: 'Otzaria', catalogRepos: [], store: { list: async () => { throw new Error('db down') } }, viewerLogin: 'vol', loadScreen })
  assert.equal(broken.claimsFailed, true)
  assert.equal(broken.model.total, 1)
})
