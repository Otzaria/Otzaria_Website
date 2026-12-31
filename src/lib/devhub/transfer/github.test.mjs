// מתאם GitHub של כלי ההעברה: fetch מדומה בלבד. כתיבה רק בטוקן הכתיבה ורק כשהוא קיים; אין כתיבה אמיתית.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createTransferGithub, issueFactsFromNode } from './github.js'

function fakeFetch(handler) {
  const calls = []
  const impl = async (url, init = {}) => {
    const call = { url, method: init.method || 'GET', auth: init.headers?.Authorization, body: init.body ? JSON.parse(init.body) : null }
    calls.push(call)
    const { status = 200, body = {} } = handler(call) || {}
    return new Response(status === 204 ? null : JSON.stringify(body), { status })
  }
  return { impl, calls }
}
const mk = (handler, o = {}) => { const f = fakeFetch(handler); return { ...f, gh: createTransferGithub({ readToken: 'READ', writeToken: 'WRITE', fetchImpl: f.impl, ...o }) } }

test('בלי טוקן כתיבה: כל כתיבה נכשלת לפני הרשת, ולא נופלת לטוקן הקריאה', async () => {
  const { gh, calls } = mk(() => ({}), { writeToken: null })
  await assert.rejects(() => gh.createIssue('xfer-a', { title: 't', body: 'b' }), (e) => e.kind === 'auth')
  await assert.rejects(() => gh.commentOnIssue('xfer-a', 1, 'x'), (e) => e.kind === 'auth')
  await assert.rejects(() => gh.addSubIssue('xfer-a', 1, 5), (e) => e.kind === 'auth')
  await assert.rejects(() => gh.addBlockedBy('xfer-a', 1, 5), (e) => e.kind === 'auth')
  assert.equal(calls.length, 0)
})

test('יצירת issue: POST אחד בטוקן הכתיבה, גוף מצומצם (בלי שדות ריקים), והחזרת מזהים', async () => {
  const { gh, calls } = mk(() => ({ status: 201, body: { id: 11, node_id: 'I_1', number: 7, html_url: 'https://github.com/Otzaria/xfer-b/issues/7' } }))
  const r = await gh.createIssue('xfer-b', { title: 'כותרת', body: 'גוף', labels: ['bug'], assignees: [], milestone: null })
  assert.deepEqual(r, { id: 11, nodeId: 'I_1', number: 7, url: 'https://github.com/Otzaria/xfer-b/issues/7' })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].method, 'POST')
  assert.equal(calls[0].url, 'https://api.github.com/repos/Otzaria/xfer-b/issues')
  assert.equal(calls[0].auth, 'Bearer WRITE')
  assert.deepEqual(calls[0].body, { title: 'כותרת', body: 'גוף', labels: ['bug'] })
})

test('תשובה בלי issue אחרי כתיבה: שגיאה לא-ודאית (לא נחשבת הצלחה)', async () => {
  const { gh } = mk(() => ({ status: 201, body: {} }))
  await assert.rejects(() => gh.createIssue('xfer-b', { title: 't', body: 'b' }), (e) => e.kind === 'unavailable')
})

test('Sub-issue ותלות: מבנה הבקשה; "כבר קיים" (422) הוא הצלחה, וכל 422 אחר נזרק', async () => {
  let reply = { status: 201, body: {} }
  const { gh, calls } = mk(() => reply)
  await gh.addSubIssue('otzaria', 100, 9001)
  assert.equal(calls[0].url, 'https://api.github.com/repos/Otzaria/otzaria/issues/100/sub_issues')
  assert.deepEqual(calls[0].body, { sub_issue_id: 9001 })
  await gh.addBlockedBy('xfer-a', 3, 9002)
  assert.equal(calls[1].url, 'https://api.github.com/repos/Otzaria/xfer-a/issues/3/dependencies/blocked_by')
  assert.deepEqual(calls[1].body, { issue_id: 9002 })
  reply = { status: 422, body: { message: 'Sub-issue is already attached' } }
  assert.deepEqual(await gh.addSubIssue('otzaria', 100, 9001), { ok: true, alreadyAttached: true })
  reply = { status: 422, body: { message: 'Validation Failed' } }
  await assert.rejects(() => gh.addSubIssue('otzaria', 100, 9001), (e) => e.status === 422)
})

test('שם מאגר לא תקין נדחה לפני הרשת', async () => {
  const { gh, calls } = mk(() => ({}))
  await assert.rejects(() => gh.createIssue('../x', { title: 't', body: 'b' }))
  assert.equal(calls.length, 0)
})

test('חיפוש לפי סימן: ברשימת ה-issues האחרונים (בלי PR) וברשימת התגובות', async () => {
  const { gh, calls } = mk(({ url }) => (url.includes('/comments') ? { body: [{ id: 1, body: 'x' }, { id: 2, body: 'y <!-- m2 -->', html_url: 'c2' }] }
    : { body: [{ id: 5, number: 3, body: '<!-- m1 -->', pull_request: {} }, { id: 6, node_id: 'I6', number: 4, body: 'a <!-- m1 -->', html_url: 'u4' }] }))
  assert.deepEqual(await gh.findIssueByMarker('xfer-b', '<!-- m1 -->'), { id: 6, nodeId: 'I6', number: 4, url: 'u4' })
  assert.equal(await gh.findIssueByMarker('xfer-b', '<!-- none -->'), null)
  assert.deepEqual(await gh.findCommentByMarker('otzaria', 12, '<!-- m2 -->'), { id: 2, url: 'c2' })
  assert.ok(calls.every((c) => c.method === 'GET' && c.auth === 'Bearer READ'), 'חיפוש הוא קריאה בטוקן הקריאה')
})

test('עובדות מאגר: ארכיון, Issues, נראות, תוויות, גרסאות, ומטפלים עם גישה (204)', async () => {
  const { gh } = mk(({ url }) => {
    if (url.endsWith('/graphql')) return { body: { data: { repository: { id: 'R', isArchived: false, hasIssuesEnabled: true, visibility: 'PUBLIC', labels: { nodes: [{ name: 'bug' }] }, milestones: { nodes: [{ title: 'v1', number: 2 }] }, issueTypes: { nodes: [{ name: 'Bug' }] } } } } }
    return { status: url.endsWith('/assignees/dev-a') ? 204 : 404 }
  })
  const f = await gh.loadRepoFacts('xfer-b', { assigneesToCheck: ['dev-a', 'stranger'] })
  assert.deepEqual(f, { repo: 'xfer-b', found: true, archived: false, issuesEnabled: true, visibility: 'public', labels: ['bug'], milestones: [{ title: 'v1', number: 2 }], issueTypes: ['Bug'], assignableLogins: ['dev-a'] })
})

test('מאגר שלא נמצא: found:false', async () => {
  const { gh } = mk(() => ({ body: { data: { repository: null } } }))
  assert.equal((await gh.loadRepoFacts('nope')).found, false)
})

test('הפניה מהכתובת הישנה: המיקום החדש נקרא מהתשובה', async () => {
  const { gh } = mk(() => ({ body: { number: 9, node_id: 'I9', repository_url: 'https://api.github.com/repos/Otzaria/xfer-b' } }))
  assert.deepEqual(await gh.resolveIssueLocation('xfer-a', 5), { repo: 'xfer-b', number: 9, nodeId: 'I9' })
})

test('issueFactsFromNode: נרמול תוויות, מטפלים, Project ו-PR מקושרים', () => {
  const f = issueFactsFromNode('otzaria', { visibility: 'PUBLIC', isArchived: false }, {
    id: 'I_1', databaseId: 1, number: 12, title: 't', body: 'b', url: 'u', state: 'OPEN', stateReason: null, comments: { totalCount: 3 },
    labels: { nodes: [{ name: 'bug' }] }, assignees: { nodes: [{ login: 'a' }] }, milestone: { title: 'v1' }, issueType: { name: 'Bug' },
    projectItems: { nodes: [{ project: { number: 2 }, status: { name: 'בעבודה' }, area: null }] },
    timelineItems: { nodes: [{ __typename: 'CrossReferencedEvent', source: { number: 40, state: 'OPEN', repository: { name: 'otzaria' } } }] },
  })
  assert.equal(f.state, 'open')
  assert.deepEqual(f.linkedPrs, [{ key: 'otzaria#40', state: 'open' }])
  assert.deepEqual(f.projectItems, [{ projectNumber: 2, status: 'בעבודה', area: null }])
  assert.equal(f.commentsCount, 3)
  assert.equal(issueFactsFromNode('r', {}, null), null)
})

test('recovery follows issue pages and fails closed when scan bounds leave unknown results', async () => {
  const full = Array.from({ length: 100 }, (_, i) => ({ id: i + 1, body: 'other' }))
  const { gh } = mk(({ url }) => ({ body: url.includes('page=2') ? [{ id: 300, number: 300, body: '<!-- wanted -->', html_url: 'u300', node_id: 'I300' }] : full }))
  assert.equal((await gh.findIssueByMarker('xfer-b', '<!-- wanted -->')).number, 300)
  const capped = mk(() => ({ body: full })).gh
  await assert.rejects(() => capped.findIssueByMarker('xfer-b', '<!-- wanted -->'), /scan limit/)
  await assert.rejects(() => capped.findCommentByMarker('xfer-b', 1, '<!-- wanted -->'), /scan limit/)
})

test('malformed recovery responses are unknown, never evidence of an absent comment', async () => {
  const gh = mk(() => ({ body: { unexpected: true } })).gh
  await assert.rejects(() => gh.findCommentByMarker('xfer-b', 1, '<!-- wanted -->'), /invalid comment list/)
})
