/**
 * ראיית פיילוט להעברת דיווח אמיתי (pilotEvidence.js + gate.js): דגל סביבה (DEVELOPER_HUB_TRANSFER_FIX_VERIFIED) אינו הוכחה
 * שהפיילוט רץ. ההוכחה היא תוצאת transfer-verify שעברה (אפס כשלים, אפס "לא ידוע") על דיווח בדיקה בין מאגרי בדיקה, ונרשמה
 * במסד. בלעדיה דיווח אמיתי חסום גם כשכל שלושת הדגלים דלוקים. הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryStore } from '../automation/store.js'
import { evaluateTransferGate } from './gate.js'
import { loadPilotEvidence, recordPilotEvidence } from './pilotEvidence.js'

const ALL_THREE = { DEVELOPER_HUB_TRANSFER_FIX_DEPLOYED: '1', DEVELOPER_HUB_TRANSFER_FIX_VERIFIED: '1', DEVELOPER_HUB_TRANSFER_REAL_REPORTS: '1' }
const reportIssue = { labels: ['from-app'] }
const gate = (extra = {}) => evaluateTransferGate({ issue: reportIssue, sourceRepo: 'otzaria', targetRepo: 'otzaria-library', env: ALL_THREE, ...extra })
const EVIDENCE = { ok: true, at: '2026-12-21T10:00:00.000Z', sourceRepo: 'xfer-a', targetRepo: 'xfer-b', reportId: 'rep-1', snapshotKey: 's1' }

test('שלושת הדגלים בלי ראיית פיילוט שנרשמה — חסום (pilot_evidence_missing)', () => {
  const g = gate()
  assert.equal(g.allowed, false)
  assert.deepEqual(g.blockers.map((b) => b.code), ['pilot_evidence_missing'])
  assert.match(g.blockers[0].he, /[א-ת]/)
})

test('שלושת הדגלים וראיית פיילוט שעברה — מותר', () => {
  const g = gate({ pilotEvidence: EVIDENCE })
  assert.equal(g.allowed, true)
  assert.equal(g.mode, 'report-real')
})

test('ראיה שלא עברה (ok:false) או חסרת מבנה אינה ראיה', () => {
  for (const bad of [{ ...EVIDENCE, ok: false }, {}, null, undefined, 'ok', { ok: 'true' }]) {
    assert.equal(gate({ pilotEvidence: bad }).allowed, false, JSON.stringify(bad))
  }
})

test('ראיה בלי דגל האימות של הבעלים — עדיין חסום (שני התנאים נדרשים)', () => {
  const env = { ...ALL_THREE }
  delete env.DEVELOPER_HUB_TRANSFER_FIX_VERIFIED
  const g = evaluateTransferGate({ issue: reportIssue, sourceRepo: 'otzaria', targetRepo: 'x', env, pilotEvidence: EVIDENCE })
  assert.equal(g.allowed, false)
  assert.deepEqual(g.blockers.map((b) => b.code), ['fix_not_verified'])
})

test('issue רגיל ופיילוט במאגרי בדיקה לא תלויים בראיה', () => {
  assert.equal(evaluateTransferGate({ issue: { labels: ['bug'] }, sourceRepo: 'a', targetRepo: 'b', env: {} }).allowed, true)
  assert.equal(evaluateTransferGate({ issue: reportIssue, sourceRepo: 'xfer-a', targetRepo: 'xfer-b', env: { DEVELOPER_HUB_TRANSFER_TEST_REPOS: 'xfer-a,xfer-b' } }).mode, 'pilot')
})

const SNAP = { sourceRepo: 'xfer-a', sourceNumber: 5, reportId: 'rep-1' }
const OK = { ok: true, failures: 0, unknown: 0, checks: [{ id: 'location', status: 'pass' }, { id: 'project', status: 'skipped' }] }
const TEST_ENV = { DEVELOPER_HUB_TRANSFER_TEST_REPOS: 'xfer-a,xfer-b' }

test('record: אימות שעבר על דיווח בדיקה בין מאגרי בדיקה נרשם, ו-load מחזיר אותו', async () => {
  const store = createMemoryStore()
  assert.equal(await loadPilotEvidence({ store }), null)
  const r = await recordPilotEvidence({ store, env: TEST_ENV, snapshotKey: 's1', snapshot: SNAP, location: { repo: 'xfer-b', number: 9 }, verification: OK, actor: 'dev-a', now: () => Date.parse('2026-12-21T10:00:00Z') })
  assert.equal(r.recorded, true)
  const ev = await loadPilotEvidence({ store })
  assert.equal(ev.ok, true)
  assert.deepEqual([ev.sourceRepo, ev.targetRepo, ev.reportId, ev.snapshotKey, ev.actor], ['xfer-a', 'xfer-b', 'rep-1', 's1', 'dev-a'])
  assert.deepEqual([ev.pass, ev.skipped], [1, 1])
  assert.equal(gate({ pilotEvidence: ev }).allowed, true)
})

test('record: לא נרשם — אימות שנכשל / עם "לא ידוע", ללא דיווח, או מאגר שאינו מאגר בדיקה', async () => {
  const cases = [
    ['נכשל', { verification: { ...OK, ok: false, failures: 1 } }],
    ['לא ידוע', { verification: { ...OK, ok: false, unknown: 1 } }],
    ['בלי דיווח', { snapshot: { ...SNAP, reportId: null } }],
    ['יעד שאינו מאגר בדיקה', { location: { repo: 'otzaria', number: 9 } }],
    ['מקור שאינו מאגר בדיקה', { snapshot: { ...SNAP, sourceRepo: 'otzaria' } }],
    ['מתג חירום', { env: { ...TEST_ENV, DEVELOPER_HUB_TRANSFER_KILL: '1' } }],
  ]
  for (const [name, over] of cases) {
    const store = createMemoryStore()
    const r = await recordPilotEvidence({ store, env: TEST_ENV, snapshotKey: 's1', snapshot: SNAP, location: { repo: 'xfer-b', number: 9 }, verification: OK, actor: 'dev-a', ...over })
    assert.equal(r.recorded, false, name)
    assert.equal(await loadPilotEvidence({ store }), null, name)
  }
})

test('load: מחזיר רק רשומה עם ok === true, החדשה ביותר', async () => {
  const store = createMemoryStore()
  await store.insertIfAbsent('transfer-pilot', 'p-old', { ...EVIDENCE, ok: false })
  assert.equal(await loadPilotEvidence({ store }), null)
  await store.insertIfAbsent('transfer-pilot', 'p-new', { ...EVIDENCE, snapshotKey: 'new' })
  assert.equal((await loadPilotEvidence({ store })).snapshotKey, 'new')
  assert.equal(await loadPilotEvidence({ store: null }), null)
})
