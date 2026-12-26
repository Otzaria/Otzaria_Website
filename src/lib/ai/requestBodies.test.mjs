import test from 'node:test'
import assert from 'node:assert/strict'
import { parseSendBody, parseDecisionBody, parseTitle, parseCreateBody, parseForkBody, normalizeQuery, MAX_TEXT_CHARS } from './requestBodies.js'

const ID = 'a'.repeat(24)
const ID2 = 'b'.repeat(24)

test('parseSendBody: הודעה רגילה עם טקסט וקבצים', () => {
  const r = parseSendBody({ text: 'שלום', attachments: [ID, ID.toUpperCase(), ID2], model: 'claude-opus-5-5', clientRequestId: '3f2b-11aa_x' })
  assert.equal(r.ok, true)
  assert.deepEqual(r.value, { text: 'שלום', attachments: [ID, ID2], model: 'claude-opus-5-5', clientRequestId: '3f2b-11aa_x', retry: false })
})

test('parseSendBody: קבצים בלבד מותר, הודעה ריקה אסורה', () => {
  assert.equal(parseSendBody({ text: '', attachments: [ID], clientRequestId: 'r1' }).ok, true)
  const empty = parseSendBody({ text: '   \n', clientRequestId: 'r1' })
  assert.equal(empty.ok, false)
  assert.match(empty.error, /ריקה/)
})

test('parseSendBody: מזהה בקשה חובה ובפורמט בטוח', () => {
  assert.equal(parseSendBody({ text: 'x' }).ok, false)
  assert.equal(parseSendBody({ text: 'x', clientRequestId: 'a b' }).ok, false)
  assert.equal(parseSendBody({ text: 'x', clientRequestId: 'x'.repeat(101) }).ok, false)
  assert.equal(parseSendBody({ text: 'x', clientRequestId: { $ne: null } }).ok, false)
})

test('parseSendBody: מגבלות אורך, מספר קבצים ומזהים', () => {
  assert.equal(parseSendBody({ text: 'x'.repeat(MAX_TEXT_CHARS), clientRequestId: 'r' }).ok, true)
  assert.equal(parseSendBody({ text: 'x'.repeat(MAX_TEXT_CHARS + 1), clientRequestId: 'r' }).ok, false)
  const six = ['1', '2', '3', '4', '5', '6'].map((d) => d.repeat(24))
  assert.match(parseSendBody({ text: 'x', attachments: six, clientRequestId: 'r' }).error, /עד 5/)
  assert.equal(parseSendBody({ text: 'x', attachments: ['nope'], clientRequestId: 'r' }).ok, false)
  assert.equal(parseSendBody({ text: 'x', attachments: 'nope', clientRequestId: 'r' }).ok, false)
  assert.equal(parseSendBody({ text: 5, clientRequestId: 'r' }).ok, false)
  assert.equal(parseSendBody({ text: 'x', model: 'Bad Model!', clientRequestId: 'r' }).ok, false)
  assert.equal(parseSendBody(null).ok, false)
  assert.equal(parseSendBody([]).ok, false)
})

test('parseSendBody: retry בלי טקסט ובלי קבצים', () => {
  const r = parseSendBody({ retry: true, clientRequestId: 'r', text: '' })
  assert.deepEqual(r.value, { text: '', attachments: [], model: null, clientRequestId: 'r', retry: true })
  assert.equal(parseSendBody({ retry: true, clientRequestId: 'r', text: 'שוב' }).ok, false)
  assert.equal(parseSendBody({ retry: true, clientRequestId: 'r', attachments: [ID] }).ok, false)
  assert.equal(parseSendBody({ retry: 'yes', clientRequestId: 'r', text: 'x' }).ok, false)
})

test('parseDecisionBody', () => {
  assert.deepEqual(parseDecisionBody({ messageId: ID, toolUseId: 'toolu_01AbC', decision: 'approve' }).value, { messageId: ID, toolUseId: 'toolu_01AbC', decision: 'approve' })
  assert.equal(parseDecisionBody({ messageId: ID, toolUseId: 'toolu_01', decision: 'maybe' }).ok, false)
  assert.equal(parseDecisionBody({ messageId: 'x', toolUseId: 'toolu_01', decision: 'reject' }).ok, false)
  assert.equal(parseDecisionBody({ messageId: ID, toolUseId: '', decision: 'reject' }).ok, false)
  assert.equal(parseDecisionBody({ messageId: ID, toolUseId: 'a/b', decision: 'reject' }).ok, false)
})

test('parseTitle / parseCreateBody', () => {
  assert.equal(parseTitle('  שיחה   על\nקוד  ').value, 'שיחה על קוד')
  assert.equal(parseTitle('   ').ok, false)
  assert.equal(parseTitle('x'.repeat(120)).ok, true)
  assert.equal(parseTitle('x'.repeat(121)).ok, false)
  assert.equal(parseTitle(7).ok, false)
  assert.deepEqual(parseCreateBody(undefined).value, { title: null })
  assert.deepEqual(parseCreateBody({}).value, { title: null })
  assert.deepEqual(parseCreateBody({ title: ' בדיקה ' }).value, { title: 'בדיקה' })
  assert.equal(parseCreateBody({ title: 'x'.repeat(200) }).ok, false)
  assert.equal(parseCreateBody('x').ok, false)
})

test('parseForkBody', () => {
  assert.deepEqual(parseForkBody({ messageId: ID }).value, { messageId: ID, inclusive: true })
  assert.deepEqual(parseForkBody({ messageId: ID, inclusive: false }).value, { messageId: ID, inclusive: false })
  assert.equal(parseForkBody({ messageId: ID, inclusive: 'no' }).ok, false)
  assert.equal(parseForkBody({}).ok, false)
})

test('normalizeQuery: trim ועד 200 תווים', () => {
  assert.equal(normalizeQuery(null), null)
  assert.equal(normalizeQuery('   '), null)
  assert.equal(normalizeQuery(' אוצריא '), 'אוצריא')
  assert.equal(normalizeQuery('x'.repeat(500)).length, 200)
})
