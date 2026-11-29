/**
 * תור העברת issues (transferQueue.js): ההשלכות, חסימת דיווחים מהתוכנה עד תיקון ההעברה, ומצב חי מול צילום.
 * הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildTransferRows, fetchLiveIssues, isTransferFixDeployed, parseLinkedPr, transferImplications } from './transferQueue.js'
import { createFakeGithub } from './testing/fakeGithub.js'

const proposal = (o = {}) => ({
  number: 100, title: 'כותרת בצילום', targetRepo: 'otzaria-library', alternatives: [], confidence: 'medium', rationale: 'נימוק', fromApp: false,
  snapshot: { labels: ['bug', 'platform:windows'], assignees: [], milestone: '0.9.99', linkedPrs: ['otzaria#5(OPEN)'] }, ...o,
})

test('transferImplications: חסימה לדיווח מהתוכנה, assignee, milestone, PR פתוח, תוויות, Issue Type, otzaria-library', () => {
  const imp = transferImplications({ fromApp: true, assignees: ['a'], milestone: 'm', linkedPrs: [{ state: 'OPEN' }], labels: ['from-app', 'x'], issueType: 'Bug' }, 'otzaria-library')
  assert.equal(imp.length, 7)
  assert.match(imp[0], /Otzaria_Website#322/)
  assert.match(imp[4], /תוויות שאולי לא קיימות ביעד: x$/)
  assert.ok(!transferImplications({ fromApp: true, labels: [] }, 'x', { transferFixDeployed: true }).some((s) => s.includes('#322')))
  assert.deepEqual(transferImplications({ fromApp: false, labels: ['bug'] }, 'otzaria_icons'), [])
})

test('isTransferFixDeployed / parseLinkedPr', () => {
  assert.equal(isTransferFixDeployed({}), false)
  assert.equal(isTransferFixDeployed({ DEVELOPER_HUB_TRANSFER_FIX_DEPLOYED: '1' }), true)
  assert.deepEqual(parseLinkedPr('toldot-gedolei-yisrael#1(OPEN)'), { repo: 'toldot-gedolei-yisrael', number: 1, state: 'OPEN' })
  assert.equal(parseLinkedPr('junk'), null)
})

test('בלי חיבור ל-GitHub: הצילום כפי שהוא, מסומן snapshot, וההשלכות ממנו', () => {
  const [row] = buildTransferRows({ proposals: [proposal({ fromApp: true })], sourceRepo: 'otzaria', org: 'Otzaria', live: null })
  assert.equal(row.status, 'snapshot')
  assert.equal(row.live, false)
  assert.equal(row.blocked, true)
  assert.equal(row.url, 'https://github.com/Otzaria/otzaria/issues/100')
  assert.ok(row.implications.some((s) => s.includes('PR פתוח')))
  assert.ok(row.implications.some((s) => s.includes('milestone "0.9.99"')))
})

test('מצב חי: פתוח / נסגר / כבר הועבר / לא נמצא; תוויות חיות קובעות from-app', async () => {
  const issue = (o) => ({ number: 1, title: 'חי', url: 'u', state: 'OPEN', repository: { name: 'otzaria', owner: { login: 'Otzaria' } }, assignees: { nodes: [] }, milestone: null,
    labels: { nodes: [{ name: 'auto-report' }] }, issueType: { name: 'Bug' }, timelineItems: { nodes: [{ __typename: 'CrossReferencedEvent', source: { number: 9, state: 'MERGED', repository: { name: 'otzaria', owner: { login: 'Otzaria' } } } }] }, ...o })
  const gh = createFakeGithub({ graphql: (q) => ({ repository: {
    ...(q.includes('i1:') ? { i1: issue({}) } : {}),
    ...(q.includes('i2:') ? { i2: issue({ number: 2, state: 'CLOSED' }) } : {}),
    ...(q.includes('i3:') ? { i3: issue({ number: 34, repository: { name: 'otzaria-library', owner: { login: 'Otzaria' } } }) } : {}),
    i4: null,
  } }) })
  const live = await fetchLiveIssues(gh, 'Otzaria', 'otzaria', [1, 2, 3, 4], { access: { canSee: async () => true } })
  const rows = buildTransferRows({ proposals: [1, 2, 3, 4].map((number) => proposal({ number })), sourceRepo: 'otzaria', org: 'Otzaria', live })
  assert.deepEqual(rows.map((r) => r.status), ['open', 'closed', 'transferred', 'missing'])
  assert.equal(rows[2].number, 3, 'snapshot identity is retained for the row')
  assert.equal(rows[2].liveNumber, 34, 'the destination issue number is displayed after a transfer')
  assert.equal(rows[0].title, 'חי')
  assert.equal(rows[0].fromApp, true)
  assert.equal(rows[0].blocked, true)
  assert.deepEqual(rows[0].linkedPrs, [{ repo: 'otzaria', number: 9, state: 'MERGED' }])
  assert.ok(rows[0].implications.some((s) => s.includes('Issue Type "Bug"')))
  assert.ok(!rows[0].implications.some((s) => s.includes('PR פתוח')), 'ה-PR החי ממוזג — לא "PR פתוח" מהצילום')
  assert.equal(rows[3].title, 'כותרת בצילום', 'לא נמצא — נשארים פרטי הצילום')
  assert.ok(gh.calls.every((c) => c.kind === 'graphql' && !/mutation/i.test(c.query)))
})

test('נתונים: קובץ ההצעות מתוארך, בלי כתובות מייל, ומסומן כהצעה', () => {
  const raw = readFileSync(new URL('../../data/developers/transfer-proposals.json', import.meta.url), 'utf8')
  const { _meta, proposals } = JSON.parse(raw)
  assert.match(_meta.snapshotDate, /^\d{4}-\d{2}-\d{2}$/)
  assert.ok(_meta.status.includes('הצעה'))
  assert.ok(!/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(raw))
  for (const p of proposals) assert.ok(Number.isInteger(p.number) && p.targetRepo && ['high', 'medium', 'low'].includes(p.confidence), JSON.stringify(p))
})


test('live transfer state filters nested PRs and moved private issues for each viewer', async () => {
  const privatePr = { number: 77, state: 'OPEN', repository: { name: 'secret', owner: { login: 'Otzaria' } } }
  const externalPr = { number: 88, state: 'OPEN', repository: { name: 'otzaria', owner: { login: 'someone' } } }
  const publicPr = { number: 1, state: 'OPEN', repository: { name: 'otzaria', owner: { login: 'Otzaria' } } }
  const issue = { number: 1, repository: publicPr.repository, timelineItems: { nodes: [
    { source: privatePr }, { subject: externalPr }, { source: publicPr },
  ] } }
  const gh = createFakeGithub({ graphql: () => ({ repository: { i1: issue,
    i2: { ...issue, title: 'private moved title', repository: privatePr.repository },
  } }) })
  const restricted = await fetchLiveIssues(gh, 'Otzaria', 'otzaria', [1, 2], { access: { canSee: async (repo) => repo === 'otzaria' } })
  assert.deepEqual(restricted.get(1).timelineItems.nodes.map((n) => n.source.number), [1])
  assert.equal(restricted.get(2), null)
  assert.doesNotMatch(JSON.stringify([...restricted]), /secret|someone|private moved title/)
  const authorized = await fetchLiveIssues(gh, 'Otzaria', 'otzaria', [1, 2], { access: { canSee: async () => true } })
  assert.equal(authorized.get(1).timelineItems.nodes.length, 2)
  assert.ok(authorized.get(2))
  assert.equal(issue.timelineItems.nodes.length, 3)
})
