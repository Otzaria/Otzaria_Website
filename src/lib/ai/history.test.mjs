import test from 'node:test'
import assert from 'node:assert/strict'
import { senderLine, replayAssistantContent, effectiveToolUses, partialAssistantContent, assistantText, buildApiMessages, repairToolPairs } from './history.js'

test('senderLine: שם בתוך סוגריים, בלי שבירת הפורמט', () => {
  assert.equal(senderLine('יוסי'), '[מאת: יוסי]')
  assert.equal(senderLine('a]b\nc'), '[מאת: a b c]')
  assert.equal(senderLine(''), '[מאת: משתמש]')
})

test('buildApiMessages: שם השולח, קבצים לפני הטקסט, assistant כמו שהוא, הודעות רצופות מתמזגות', () => {
  const thinking = { type: 'thinking', thinking: '', signature: 'sig' }
  const out = buildApiMessages([
    { kind: 'user', text: 'שלום', userName: 'א', attachmentBlocks: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'x' } }] },
    { kind: 'assistant', content: [thinking, { type: 'text', text: 'היי' }] },
    { kind: 'user', text: 'שאלה', userName: 'ב' },
    { kind: 'user', text: 'עוד', userName: 'ג' },
  ])
  assert.equal(out.length, 3)
  assert.equal(out[0].content[0].type, 'image')
  assert.equal(out[0].content[1].text, '[מאת: א]\nשלום')
  assert.deepEqual(out[1].content[0], thinking)
  assert.equal(out[2].content.length, 2)
  assert.equal(out[2].content[1].text, '[מאת: ג]\nעוד')
})

test('buildApiMessages: תשובה ריקה (נכשלה לפני טקסט) מדולגת', () => {
  const out = buildApiMessages([
    { kind: 'user', text: 'א', userName: 'x' },
    { kind: 'assistant', content: [] },
    { kind: 'user', text: 'ב', userName: 'x' },
  ])
  assert.equal(out.length, 1)
  assert.equal(out[0].role, 'user')
})

test('buildApiMessages: טקסט שנשמר לפני אתחול או בהסתעפות בזמן כתיבה נשמר בהקשר של הודעת המשך', () => {
  const messages = [
    { kind: 'user', text: 'שאלה' },
    { kind: 'assistant', content: [], text: 'החלק שכבר התקבל' },
  ]
  assert.deepEqual(buildApiMessages([...messages, { kind: 'user', text: 'המשך מהנקודה הזו' }])[1], {
    role: 'assistant', content: [{ type: 'text', text: 'החלק שכבר התקבל' }],
  })
  assert.deepEqual(buildApiMessages(messages).map((m) => m.role), ['user'])
})

test('buildApiMessages: תשובות בסוף ההיסטוריה (ניסיון חוזר אחרי עצירה/שגיאה) לא נשלחות — אין prefill', () => {
  const tool = { type: 'tool_use', id: 't1', name: 'github_read_file', input: {} }
  // נעצרה עם טקסט חלקי, ואחריה ניסיון שנכשל לפני טקסט
  let out = buildApiMessages([
    { kind: 'user', text: 'א', userName: 'x' },
    { kind: 'assistant', content: [{ type: 'text', text: 'חלקי' }], stopReason: null },
    { kind: 'assistant', content: [], stopReason: null },
  ])
  assert.deepEqual(out.map((m) => m.role), ['user'])
  // באמצע סבב כלים: הסוף הוא תוצאות הכלים, והמודל ממשיך משם
  out = buildApiMessages([
    { kind: 'user', text: 'א', userName: 'x' },
    { kind: 'assistant', content: [tool], stopReason: 'tool_use' },
    { kind: 'tool_results', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] },
    { kind: 'assistant', content: [{ type: 'text', text: 'חלקי' }], stopReason: null },
  ])
  assert.deepEqual(out.map((m) => m.role), ['user', 'assistant', 'user'])
  assert.equal(out[2].content[0].tool_use_id, 't1')
  // תשובה שהושהתה (pause_turn) נשארת — ה-API ממשיך אותה; כך גם תשובה חלקית רק כשהיא לא בסוף
  out = buildApiMessages([
    { kind: 'user', text: 'א', userName: 'x' },
    { kind: 'assistant', content: [{ type: 'text', text: 'מחפש' }], stopReason: 'pause_turn' },
    { kind: 'assistant', content: [{ type: 'text', text: 'נכשל' }], stopReason: null },
  ])
  assert.deepEqual(out.map((m) => m.role), ['user', 'assistant'])
  assert.deepEqual(out[1].content, [{ type: 'text', text: 'מחפש' }])
  out = buildApiMessages([
    { kind: 'user', text: 'א', userName: 'x' },
    { kind: 'assistant', content: [{ type: 'text', text: 'חלקי' }], stopReason: null },
    { kind: 'user', text: 'ב', userName: 'x' },
  ])
  assert.deepEqual(out.map((m) => m.role), ['user', 'assistant', 'user'])
})

test('buildApiMessages: תשובה עם toolResultsDraft בלי הודעת תוצאות (הועתקה בהסתעפות) — תוצאות הקריאה נשמרות', () => {
  const read = { type: 'tool_use', id: 'r1', name: 'github_read_file', input: {} }
  const write = { type: 'tool_use', id: 'w1', name: 'github_commit_changes', input: {} }
  const draft = [{ type: 'tool_result', tool_use_id: 'r1', content: 'קובץ' }]
  const out = buildApiMessages([
    { kind: 'user', text: 'א', userName: 'x' },
    { kind: 'assistant', content: [read, write], stopReason: 'tool_use', toolResultsDraft: draft },
    { kind: 'user', text: 'ב', userName: 'x' },
  ])
  assert.deepEqual(out.map((m) => m.role), ['user', 'assistant', 'user'])
  const results = out[2].content.filter((b) => b.type === 'tool_result')
  assert.deepEqual(results.map((r) => [r.tool_use_id, Boolean(r.is_error)]), [['r1', false], ['w1', true]])
  assert.equal(results[0].content, 'קובץ')
  assert.equal(out[2].content.at(-1).text, '[מאת: x]\nב')
  // כשכבר יש הודעת תוצאות (נסגרה בשיחה עצמה) — הטיוטה לא נשלחת פעמיים
  const closed = buildApiMessages([
    { kind: 'user', text: 'א', userName: 'x' },
    { kind: 'assistant', content: [read, write], stopReason: 'tool_use', toolResultsDraft: draft },
    { kind: 'tool_results', content: [...draft, { type: 'tool_result', tool_use_id: 'w1', is_error: true, content: 'נדחה' }] },
  ])
  assert.equal(closed[2].content.length, 2)
})

test('repairToolPairs: tool_use בלי תוצאה מקבל שגיאה; תוצאה יתומה נזרקת; תוצאות קודמות לטקסט', () => {
  const out = repairToolPairs([
    { role: 'user', content: [{ type: 'text', text: 'q' }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'a', input: {} }, { type: 'tool_use', id: 't2', name: 'b', input: {} }] },
    { role: 'user', content: [{ type: 'text', text: 'הודעה חדשה' }, { type: 'tool_result', tool_use_id: 't2', content: 'ok' }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'zzz', content: 'orphan' }, { type: 'text', text: 'x' }] },
  ])
  // הודעות user רצופות נשארות נפרדות כאן (ה-API מאחד אותן); buildApiMessages ממזג לפני כן
  assert.equal(out.length, 4)
  const results = out[2].content
  assert.equal(results[0].tool_use_id, 't1')
  assert.equal(results[0].is_error, true)
  assert.equal(results[1].tool_use_id, 't2')
  assert.equal(results[1].content, 'ok')
  assert.equal(results[2].type, 'text')
  assert.deepEqual(out[3].content, [{ type: 'text', text: 'x' }])
})

test('repairToolPairs: tool_use בסוף ההיסטוריה (אין הודעה אחריו) — נוספת הודעת תוצאות', () => {
  const out = repairToolPairs([
    { role: 'user', content: [{ type: 'text', text: 'q' }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'a', input: {} }] },
  ])
  assert.equal(out.length, 3)
  assert.equal(out[2].content[0].tool_use_id, 't1')
})

test('replayAssistantContent: אחרי fallback — בלי thinking/tool_use שלפניו; server_tool_use רק עם תוצאה', () => {
  const content = [
    { type: 'thinking', thinking: '', signature: 's1' },
    { type: 'text', text: 'חלקי' },
    { type: 'tool_use', id: 'u1', name: 'x', input: {} },
    { type: 'server_tool_use', id: 's-ok', name: 'web_search', input: {} },
    { type: 'web_search_tool_result', tool_use_id: 's-ok', content: [] },
    { type: 'server_tool_use', id: 's-open', name: 'web_search', input: {} },
    { type: 'fallback', from: { model: 'a' }, to: { model: 'b' } },
    { type: 'thinking', thinking: '', signature: 's2' },
    { type: 'text', text: 'המשך' },
  ]
  const out = replayAssistantContent(content)
  assert.deepEqual(out.map((b) => b.type), ['text', 'server_tool_use', 'web_search_tool_result', 'fallback', 'thinking', 'text'])
  assert.equal(out[1].id, 's-ok')
  // בלי fallback — כמו שהוא (אותו מערך)
  const plain = [{ type: 'thinking', thinking: '', signature: 's' }]
  assert.equal(replayAssistantContent(plain), plain)
})

test('effectiveToolUses: רק אחרי ה-fallback האחרון', () => {
  const content = [
    { type: 'tool_use', id: 'before' },
    { type: 'fallback' },
    { type: 'tool_use', id: 'after' },
  ]
  assert.deepEqual(effectiveToolUses(content).map((b) => b.id), ['after'])
  assert.deepEqual(effectiveToolUses([{ type: 'tool_use', id: 'a' }]).map((b) => b.id), ['a'])
})

test('partialAssistantContent + assistantText', () => {
  const content = [{ type: 'thinking', thinking: 'x' }, { type: 'text', text: 'א' }, { type: 'tool_use', id: 'u' }, { type: 'text', text: '  ' }, { type: 'text', text: 'ב' }]
  assert.deepEqual(partialAssistantContent(content), [{ type: 'text', text: 'א' }, { type: 'text', text: 'ב' }])
  // tool_use בין הבלוקים — שורה ריקה; חשיבה לא מפרידה
  assert.equal(assistantText(content), 'א\n\n  ב')
  assert.equal(assistantText([{ type: 'text', text: 'פס' }, { type: 'text', text: 'קה' }]), 'פסקה')
  assert.equal(assistantText([{ type: 'thinking', thinking: 'x' }, { type: 'text', text: 'א' }]), 'א')
  assert.deepEqual(partialAssistantContent(null), [])
})
