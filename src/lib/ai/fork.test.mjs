import test from 'node:test'
import assert from 'node:assert/strict'
import { messagesToCopy, forkTitle, copyMessage } from './fork.js'
import { buildApiMessages } from './history.js'
import { INTERRUPTED_TEXT, REJECTED_TEXT } from './actionResults.js'

const msgs = [
  { _id: 'u1', seq: 0, kind: 'user' },
  { _id: 'a1', seq: 1, kind: 'assistant' },
  { _id: 't1', seq: 2, kind: 'tool_results' },
  { _id: 'a2', seq: 3, kind: 'assistant' },
  { _id: 'u2', seq: 4, kind: 'user' },
  { _id: 'a3', seq: 5, kind: 'assistant' },
]

test('messagesToCopy: מהודעה של אדם — עד אליה כולל', () => {
  assert.deepEqual(messagesToCopy(msgs, 'u2').map((m) => m._id), ['u1', 'a1', 't1', 'a2', 'u2'])
})

test('messagesToCopy: מאמצע תשובה — כל התשובה עד ההודעה הבאה של אדם', () => {
  assert.deepEqual(messagesToCopy(msgs, 'a1').map((m) => m._id), ['u1', 'a1', 't1', 'a2'])
  assert.deepEqual(messagesToCopy(msgs, 'a3').map((m) => m._id), msgs.map((m) => m._id))
})

test('messagesToCopy: exclusive לעריכה, ולא נמצא → null', () => {
  assert.deepEqual(messagesToCopy(msgs, 'u2', { inclusive: false }).map((m) => m._id), ['u1', 'a1', 't1', 'a2'])
  assert.deepEqual(messagesToCopy(msgs, 'u1', { inclusive: false }), [])
  assert.equal(messagesToCopy(msgs, 'nope'), null)
})

test('forkTitle: בלי קידומת כפולה', () => {
  assert.equal(forkTitle('תיקון באג'), 'הסתעפות: תיקון באג')
  assert.equal(forkTitle('הסתעפות: הסתעפות: תיקון'), 'הסתעפות: תיקון')
  assert.equal(forkTitle(''), 'הסתעפות: שיחה')
})

test('copyMessage: seq חדש, הפניה למקור, פעולה ממתינה נסגרת, streaming → stopped', () => {
  const c = copyMessage({ _id: 'a1', kind: 'assistant', status: 'awaiting_approval', actions: [{ toolUseId: 'x', status: 'pending' }, { toolUseId: 'y', status: 'done' }] }, 'conv2', 7)
  assert.equal(c.seq, 7)
  assert.equal(c.conversationId, 'conv2')
  assert.equal(c.copiedFrom, 'a1')
  assert.equal(c.status, 'complete')
  assert.equal(c.actions[0].status, 'rejected')
  assert.equal(c.actions[1].status, 'done')
  assert.equal(copyMessage({ _id: 'b', kind: 'assistant', status: 'streaming' }, 'c', 0).status, 'stopped')
  // טיוטת תוצאות הכלים מועתקת (history.js משתמש בה בשיחה החדשה)
  const draft = [{ type: 'tool_result', tool_use_id: 'r', content: 'x' }]
  assert.deepEqual(copyMessage({ _id: 'd', kind: 'assistant', status: 'awaiting_approval', toolResultsDraft: draft }, 'c', 0).toolResultsDraft, draft)
  assert.equal(copyMessage({ _id: 'e', kind: 'assistant', status: 'complete' }, 'c', 0).toolResultsDraft, undefined)
  // עותק של עותק — מצביע למקור הראשון
  assert.equal(copyMessage({ _id: 'b', copiedFrom: 'orig', kind: 'user', status: 'complete' }, 'c', 0).copiedFrom, 'orig')
})

test('הסתעפות בזמן אישור שומרת למודל את תוצאות הכתיבות שכבר בוצעו ולא מציגה ביצוע שרץ לעולם', () => {
  const actions = [
    { toolUseId: 'done', status: 'done', result: { summary: 'Committed abc123 to main' } },
    { toolUseId: 'pending', status: 'pending' },
    { toolUseId: 'running', status: 'approved' },
  ]
  const copied = copyMessage({
    _id: 'original', kind: 'assistant', status: 'awaiting_approval', stopReason: 'tool_use', actions,
    content: actions.map((a) => ({ type: 'tool_use', id: a.toolUseId, name: 'github_commit_changes', input: {} })),
  }, 'fork', 1)
  assert.deepEqual(copied.actions.map((a) => a.status), ['done', 'rejected', 'failed'])
  const api = buildApiMessages([{ kind: 'user', text: 'בצע שינויים' }, copied, { kind: 'user', text: 'המשך' }])
  assert.deepEqual(api[2].content.slice(0, 3).map((r) => [r.tool_use_id, Boolean(r.is_error), r.content]), [
    ['done', false, 'Committed abc123 to main'],
    ['pending', true, REJECTED_TEXT],
    ['running', true, INTERRUPTED_TEXT],
  ])
})
