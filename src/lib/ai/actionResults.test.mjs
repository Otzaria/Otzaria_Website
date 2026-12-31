import test from 'node:test'
import assert from 'node:assert/strict'
import {
  actionToolResult,
  buildToolResultsContent,
  executionOutcome,
  autoRejectedResult,
  interruptedResult,
  hasPendingActions,
  REJECTED_TEXT,
  AUTO_REJECTED_TEXT,
  INTERRUPTED_TEXT,
} from './actionResults.js'

test('executionOutcome: הצלחה שומרת את התוצאה ואת הסיכום למודל; כישלון — error', () => {
  assert.deepEqual(executionOutcome({ ok: true, result: { number: 7, url: 'u' }, summary: 'Opened pull request #7: u' }), {
    status: 'done',
    result: { number: 7, url: 'u', summary: 'Opened pull request #7: u' },
  })
  assert.deepEqual(executionOutcome({ ok: false, error: 'branch moved' }), { status: 'failed', result: { error: 'branch moved' } })
  assert.deepEqual(executionOutcome(undefined), { status: 'failed', result: { error: 'הפעולה נכשלה' } })
})

test('actionToolResult לפי סטטוס', () => {
  assert.deepEqual(actionToolResult({ toolUseId: 't1', status: 'done', result: { summary: 'Committed abc' } }), { type: 'tool_result', tool_use_id: 't1', content: 'Committed abc' })
  assert.deepEqual(actionToolResult({ toolUseId: 't1', status: 'done', result: { number: 3 } }).content, '{"number":3}')
  assert.deepEqual(actionToolResult({ toolUseId: 't2', status: 'failed', result: { error: 'boom' } }), { type: 'tool_result', tool_use_id: 't2', is_error: true, content: 'The action failed: boom' })
  assert.equal(actionToolResult({ toolUseId: 't3', status: 'rejected', result: null }).content, REJECTED_TEXT)
  assert.equal(actionToolResult({ toolUseId: 't3', status: 'rejected', result: autoRejectedResult() }).content, AUTO_REJECTED_TEXT)
  assert.equal(actionToolResult({ toolUseId: 't4', status: 'approved' }).content, INTERRUPTED_TEXT)
  assert.equal(actionToolResult({ toolUseId: 't4', status: 'failed', result: interruptedResult() }).content, INTERRUPTED_TEXT)
  assert.equal(actionToolResult({ toolUseId: 't5', status: 'pending' }).is_error, true)
})

test('buildToolResultsContent: טיוטה ואחריה הפעולות, בלי כפילויות ובלי בלוקים פגומים', () => {
  const draft = [{ type: 'tool_result', tool_use_id: 'r1', content: 'file' }, { type: 'text', text: 'x' }, null]
  const actions = [
    { toolUseId: 'w1', status: 'done', result: { summary: 'ok' } },
    { toolUseId: 'w2', status: 'rejected', result: autoRejectedResult() },
    { toolUseId: 'r1', status: 'done', result: { summary: 'dup' } },
  ]
  const out = buildToolResultsContent(draft, actions)
  assert.deepEqual(out.map((b) => b.tool_use_id), ['r1', 'w1', 'w2'])
  assert.equal(out[0].content, 'file')
  assert.equal(out[2].is_error, true)
  assert.deepEqual(buildToolResultsContent(undefined, undefined), [])
})

test('hasPendingActions', () => {
  assert.equal(hasPendingActions([{ status: 'done' }, { status: 'pending' }]), true)
  assert.equal(hasPendingActions([{ status: 'done' }, { status: 'approved' }]), false)
  assert.equal(hasPendingActions(null), false)
})
