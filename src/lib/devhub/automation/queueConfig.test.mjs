// תצורת תורי הניהול (routing-queues.json): אימות טיוטה, סימון "לא מאומת" לבעלים, וסידור לקובץ. טהור, בלי רשת ובלי כתיבה.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeQueues } from './freeTasksLoader.js'
import { addSuggestedQueues, describeQueues, serializeQueues, validateQueuesDraft, QUEUE_NAME_RE } from './queueConfig.js'

test('קובץ ריק {} תקין: אין תורים ואין בעיות (המסך מסביר זאת, לא מציג שגיאה)', () => {
  const r = validateQueuesDraft({})
  assert.deepEqual(r.queues, {})
  assert.deepEqual(r.problems, [])
})

test('טיוטה תקינה: שם תור, שם בעברית ובעלים — והתוצאה זהה למה ש-normalizeQueues טוען באתר', () => {
  const raw = { 'library-data': { he: 'נתוני ספרייה', owners: ['dev-a', 'Dev-B'] } }
  const r = validateQueuesDraft(raw)
  assert.deepEqual(r.problems, [])
  assert.deepEqual(r.queues, normalizeQueues(raw))
})

test('כל ערך ש-normalizeQueues היה זורק בשקט מדווח כבעיה (אין "נבלע")', () => {
  const r = validateQueuesDraft({
    'Bad Name': { he: 'x', owners: [] },
    ok: { he: '', owners: ['good', 'bad owner', 'x'.repeat(40), 7] },
    'not-obj': 'text',
  })
  const by = (queue, field) => r.problems.filter((p) => p.queue === queue && p.field === field)
  assert.equal(by('Bad Name', 'name').length, 1)
  assert.equal(by('ok', 'he').length, 1, 'שם בעברית חסר')
  assert.equal(by('ok', 'owners').length, 3, 'שלושה בעלים לא תקינים')
  assert.equal(by('not-obj', 'queue').length, 1)
  assert.ok(!('Bad Name' in r.queues) && !('not-obj' in r.queues))
  assert.deepEqual(r.queues.ok.owners, ['good'])
})

test('לא ממציאים: מבנה שאינו אובייקט (מערך, null, מחרוזת) נדחה בבעיה אחת', () => {
  for (const bad of [[], null, 'x', 3]) {
    const r = validateQueuesDraft(bad)
    assert.deepEqual(r.queues, {})
    assert.equal(r.problems.length, 1)
    assert.equal(r.problems[0].field, 'root')
  }
})

test('בעלים כפול בתור אחד (באותיות שונות) מדווח, ונשמר פעם אחת', () => {
  const r = validateQueuesDraft({ q1: { he: 'א', owners: ['Dev-A', 'dev-a'] } })
  assert.equal(r.queues.q1.owners.length, 1)
  assert.ok(r.problems.some((p) => p.field === 'owners' && /כפול/.test(p.message)))
})

test('המסך מציג בדיוק את הבעלים שהאתר טוען גם בקובץ עם ערכים פגומים וכפילויות', () => {
  for (const owners of ['known-dev', null, {}, 7, ['Dev-A', 'dev-a', 'bad owner'], [{ toString: null }], undefined]) {
    const raw = { queue: { he: 'תור', owners } }
    const result = validateQueuesDraft(raw)
    assert.deepEqual(result.queues, normalizeQueues(raw))
    if (owners !== undefined && !Array.isArray(owners)) {
      assert.deepEqual(result.queues.queue.owners, [])
      assert.ok(result.problems.some((p) => p.field === 'owners'))
    }
  }
  const raw = { queue: [] }
  assert.deepEqual(validateQueuesDraft(raw).queues, normalizeQueues(raw))
})

test('describeQueues: בעלים שמופיע בטבלת המתחזקים — "בטבלה (לא מאושר)"; אחר — "לא מאומת"; בלי להמציא סמכות', () => {
  const rows = describeQueues({ q1: { he: 'א', owners: ['known-dev', 'ghost'] } }, { catalogLogins: new Set(['known-dev']) })
  assert.equal(rows.length, 1)
  assert.deepEqual(rows[0].owners.map((o) => [o.login, o.status]), [['known-dev', 'in-table'], ['ghost', 'unverified']])
  assert.equal(rows[0].ownerless, false)
})

test('describeQueues: תור בלי בעלים מסומן ownerless (לא מקצה אף אחד)', () => {
  const rows = describeQueues({ q1: { he: 'א', owners: [] } }, { catalogLogins: new Set() })
  assert.equal(rows[0].ownerless, true)
})

test('השוואת בעלים לא תלויית רישיות מול הטבלה', () => {
  const rows = describeQueues({ q1: { he: 'א', owners: ['Known-Dev'] } }, { catalogLogins: new Set(['known-dev']) })
  assert.equal(rows[0].owners[0].status, 'in-table')
})

test('serializeQueues: יציב וממוין, שני רווחים, שורה סופית, ו-round-trip בלי שינוי', () => {
  const queues = { zeta: { he: 'ז', owners: ['b', 'a'] }, alpha: { he: 'א', owners: [] } }
  const text = serializeQueues(queues)
  assert.ok(text.endsWith('\n'))
  assert.ok(text.indexOf('"alpha"') < text.indexOf('"zeta"'))
  assert.deepEqual(JSON.parse(text), { alpha: { he: 'א', owners: [] }, zeta: { he: 'ז', owners: ['b', 'a'] } })
  assert.equal(serializeQueues(JSON.parse(text)), text)
  assert.equal(serializeQueues({}), '{}\n')
})

test('QUEUE_NAME_RE זהה לכלל של normalizeQueues', () => {
  for (const ok of ['a', 'a-b', '0x', 'a'.repeat(41)]) assert.ok(QUEUE_NAME_RE.test(ok), ok)
  for (const bad of ['', 'A', '-a', 'a b', 'a'.repeat(42), 'א']) assert.ok(!QUEUE_NAME_RE.test(bad), bad)
})

test('maps retain label/repo/description metadata across serialization and reject collisions', () => {
  const raw = { core: { he: 'ליבה', owners: [], repos: ['otzaria'], labels: ['area:ui'], description: 'ממשק' } }
  const parsed = validateQueuesDraft(raw)
  assert.deepEqual(parsed.problems, [])
  assert.deepEqual(JSON.parse(serializeQueues(parsed.queues)), raw)
  const bad = validateQueuesDraft({ ...raw, other: { he: 'אחר', repos: ['OTZARIA'], labels: ['AREA:UI'] } })
  assert.equal(bad.problems.length, 2)
  assert.deepEqual(addSuggestedQueues({ core: { he: 'ליבה', owners: ['maint'] } }, raw).core, { ...raw.core, owners: ['maint'] })
})
