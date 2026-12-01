/**
 * העשרת issues בשדות לוח העבודה (issueMeta.js) ושדות הלוח (projectFields.js). הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { enrichIssues, issueMetaFromNode, withMeta } from './issueMeta.js'
import { priorityLabel, priorityRank } from './projectFields.js'
import { createFakeGithub } from './testing/fakeGithub.js'

const node = (id, { project = 2, owner = 'Otzaria', status, area, priority } = {}) => ({
  id,
  updatedAt: '2026-11-29T00:00:00Z',
  projectItems: { nodes: [{ id: `PVTI_${id}`, project: { number: project, owner: { login: owner } }, status: status ? { name: status } : null, area: area ? { name: area } : null }] },
  issueFieldValues: { nodes: priority ? [{ name: priority, field: { name: 'Priority' } }] : [] },
})

test('issueMetaFromNode: רק הפריט של לוח הארגון (Otzaria #2); עדיפות משדה Priority', () => {
  assert.deepEqual(issueMetaFromNode(node('I1', { status: 'בעבודה', area: 'חיפוש', priority: 'High' })), {
    projectItemId: 'PVTI_I1', status: 'בעבודה', area: 'חיפוש', priority: 'High', updatedAt: '2026-11-29T00:00:00Z',
  })
  const other = issueMetaFromNode(node('I2', { project: 7, status: 'x', area: 'y' }))
  assert.equal(other.status, null)
  assert.equal(other.area, null)
  assert.equal(issueMetaFromNode(null).projectItemId, null)
})

test('withMeta: תחום מה-Project גובר; בלעדיו — תחום המאגר, מסומן repo', () => {
  assert.deepEqual(withMeta({ repo: 'otzaria' }, { area: 'PDF', status: 'בעבודה', priority: 'Low' }, { otzaria: 'ליבת התוכנה' }),
    { repo: 'otzaria', area: 'PDF', areaSource: 'project', status: 'בעבודה', priority: 'Low' })
  assert.deepEqual(withMeta({ repo: 'otzaria' }, null, { otzaria: 'ליבת התוכנה' }),
    { repo: 'otzaria', area: 'ליבת התוכנה', areaSource: 'repo', status: null, priority: null })
  assert.equal(withMeta({ repo: 'x' }, null, {}).areaSource, null)
})

test('enrichIssues: באצוות של 50; כישלון לא מפיל את הרשימה (metaFailed)', async () => {
  const rows = Array.from({ length: 60 }, (_, i) => ({ repo: 'otzaria', number: i, nodeId: `I${i}` }))
  const gh = createFakeGithub({ graphql: (_q, v) => ({ nodes: v.ids.map((id) => node(id, { area: 'OCR' })) }) })
  const res = await enrichIssues(gh, rows, { otzaria: 'ליבת התוכנה' })
  assert.equal(gh.calls.length, 2)
  assert.equal(res.metaFailed, false)
  assert.ok(res.rows.every((r) => r.area === 'OCR' && r.areaSource === 'project'))

  const bad = createFakeGithub({ graphql: () => new Error('boom') })
  const res2 = await enrichIssues(bad, rows.slice(0, 2), { otzaria: 'ליבת התוכנה' })
  assert.equal(res2.metaFailed, true)
  assert.deepEqual(res2.rows.map((r) => r.area), ['ליבת התוכנה', 'ליבת התוכנה'])

  const empty = createFakeGithub()
  assert.deepEqual(await enrichIssues(empty, []), { rows: [], metaFailed: false })
  assert.equal(empty.calls.length, 0, 'רשימה ריקה — בלי פנייה ל-GitHub')
})

test('עדיפות: תווית בעברית ודירוג למיון', () => {
  assert.equal(priorityLabel('Urgent'), 'דחוף')
  assert.equal(priorityLabel(null), '')
  assert.ok(priorityRank('Urgent') < priorityRank('Low'))
  assert.equal(priorityRank(null), 4)
})
