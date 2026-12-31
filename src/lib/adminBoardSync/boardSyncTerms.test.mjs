import { test } from 'node:test'
import assert from 'node:assert/strict'
import { alertTexts, detailRows, headlineNumbers, runRows, syncState } from './boardSyncTerms.js'
import { OPTIONAL_NAV_ITEMS, adminScreenTitle, visibleNavItems } from '../adminNav.js'

const side = (o = {}) => ({ openOnGithub: null, onBoard: 0, waiting: 0, removedByHuman: 0, missing: null, ...o })
const health = (o = {}) => ({
  mode: 'dry-run', killed: false, wiring: { hasGithub: true, canWrite: false },
  queue: { pending: 0, inProgress: 0, dead: 0 }, inbox: { pending: 0, inProgress: 0, dead: 0 },
  runs: {}, repos: { total: 0, accessible: 0, scanned: 0, notScanned: 0, failed: 0, excluded: 0 },
  items: { measuredAt: null, issues: side(), pullRequests: side() },
  writes: { lastHour: 0, lastMinute: 0, perHour: 400, perMinute: 60 }, breaker: null, alerts: [], ...o,
})

test('מצב השירות: עצור גובר על הכול, אחריו אין חיבור, בדיקה ופועל', () => {
  assert.equal(syncState(health({ killed: true, mode: 'live' })).title, 'הסנכרון עצור')
  assert.equal(syncState(health({ wiring: { hasGithub: false } })).title, 'אין חיבור ל-GitHub')
  assert.equal(syncState(health()).title, 'מצב בדיקה')
  assert.equal(syncState(health({ mode: 'live' })).title, 'הסנכרון פועל')
})

test('כשל סריקה מוצג כמספר, בלי שם המאגר (ייתכן שהוא פרטי)', () => {
  const texts = alertTexts([
    { code: 'repo_scan_failing', repo: 'Otzaria/secret-one', he: 'סריקת המאגר Otzaria/secret-one נכשלת 4 פעמים ברצף' },
    { code: 'repo_scan_failing', repo: 'Otzaria/secret-two', he: 'סריקת המאגר Otzaria/secret-two נכשלת 5 פעמים ברצף' },
    { code: 'sync_stale', task: 'hourly', he: 'x' },
    { code: 'dead_ops', count: 3, he: '3 פעולות כתיבה בתור המתים' },
  ]).map((a) => a.text)
  assert.equal(texts.length, 3)
  assert.doesNotMatch(texts.join(' '), /secret/)
  assert.match(texts[0], /השוואה שעתית/)
  assert.match(texts[1], /3 כתיבות ללוח נכשלו/)
  assert.match(texts[2], /2 מאגרים/)
})

test('מה שלא נמדד מוצג "עוד לא נמדד" ולא 0; חוסר ופעולות שנכשלו מסומנים', () => {
  assert.equal(headlineNumbers(health())[0].value, 'עוד לא נמדד')
  const n = headlineNumbers(health({ queue: { pending: 2, inProgress: 1, dead: 4 }, items: { measuredAt: 1, issues: side({ openOnGithub: 9, missing: 7 }), pullRequests: side({ openOnGithub: 3, missing: 0 }) } }))
  assert.deepEqual(n.map((x) => [x.value, x.warn]), [['7', true], ['0', false], ['3', false], ['4', true]])
})

test('הפסקת כתיבה מוצגת רק כשהיא בתוקף; משימה שלא רצה מוצגת "עוד לא"', () => {
  const has = (openUntil) => detailRows(health({ breaker: { openUntil } }), 1000).some(([label]) => label === 'הכתיבה בהפסקה עד')
  assert.deepEqual([has(2000), has(500)], [true, false])
  const rows = runRows(health({ runs: { tick: { ok: false, lastOkAt: null }, nightly: { ok: true, lastOkAt: 1766450000000 } } }))
  assert.deepEqual(rows.map((r) => [r.id, r.failed]), [['tick', true], ['incremental', false], ['hourly', false], ['nightly', false]])
  assert.equal(rows[0].lastOk, 'עוד לא')
  assert.notEqual(rows[3].lastOk, 'עוד לא')
})

test('הפריט בסרגל: רק כשהשירות פועל, ורק למנהל כללי', () => {
  const shown = (viewer) => visibleNavItems(viewer).some((i) => i.id === 'board-sync')
  assert.equal(shown({ role: 'admin' }), false)
  assert.equal(shown({ role: 'admin', features: ['boardSync'] }), true)
  for (const role of ['user', 'admin_books', 'admin_plugins', 'admin_ocr', 'model_trainer', 'developer']) assert.equal(shown({ role, features: ['boardSync'] }), false, role)
  assert.equal(adminScreenTitle('board-sync'), OPTIONAL_NAV_ITEMS['board-sync'].label)
})
