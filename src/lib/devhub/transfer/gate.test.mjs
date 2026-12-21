// שער ההעברה: דיווח אמיתי מהתוכנה מועבר רק כשתיקון #322 נפרס, אומת בפיילוט, והופעל דגל מפורש — ובמאגרי בדיקה בלבד בפיילוט.
import test from 'node:test'
import assert from 'node:assert/strict'
import { isTransferEnabled, isTransferFeatureEnabled, isTransferDryRun, transferTestRepos, realWriteScope } from './flags.js'
import { evaluateTransferGate, isReportBearing } from './gate.js'
import { isTransferFixDeployed } from '../transferQueue.js'

const ON = { DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_TRANSFER_ENABLED: '1' }
// ראיית פיילוט שנרשמה (pilotEvidence.js): דגל האימות לבדו אינו מספיק — ראו pilotEvidence.test.mjs
const PILOT = { ok: true }
const ALL_THREE = { DEVELOPER_HUB_TRANSFER_FIX_DEPLOYED: '1', DEVELOPER_HUB_TRANSFER_FIX_VERIFIED: '1', DEVELOPER_HUB_TRANSFER_REAL_REPORTS: '1' }
const reportIssue = { labels: ['from-app', 'bug'], hasReportLink: false }

test('ברירות מחדל: הכול כבוי, dry-run דולק, אין מאגרי בדיקה', () => {
  assert.equal(isTransferEnabled({}), false)
  assert.equal(isTransferEnabled({ DEVELOPER_HUB_TRANSFER_ENABLED: '1' }), false, 'בלי DEVELOPER_HUB_ENABLED')
  assert.equal(isTransferEnabled(ON), true)
  assert.equal(isTransferFeatureEnabled('CLONE', ON), false)
  assert.equal(isTransferFeatureEnabled('CLONE', { ...ON, DEVELOPER_HUB_TRANSFER_CLONE: '1' }), true)
  assert.equal(isTransferFeatureEnabled('NOPE', { ...ON, DEVELOPER_HUB_TRANSFER_NOPE: '1' }), false)
  assert.equal(isTransferDryRun({}), true)
  assert.equal(isTransferDryRun({ DEVELOPER_HUB_TRANSFER_DRY_RUN: '0' }), false)
  assert.deepEqual(transferTestRepos({}), [])
  assert.deepEqual(transferTestRepos({ DEVELOPER_HUB_TRANSFER_TEST_REPOS: 'Xfer-A, xfer-b ,bad name,' }), ['xfer-a', 'xfer-b'])
})

test('כתיבה אמיתית: רק למאגרי בדיקה, אלא אם הופעלו כתיבות ייצור במפורש; מתג חירום עוצר הכול', () => {
  const env = { DEVELOPER_HUB_TRANSFER_TEST_REPOS: 'xfer-a,xfer-b' }
  assert.equal(realWriteScope(['xfer-a', 'XFER-B'], env).allowed, true)
  const prod = realWriteScope(['xfer-a', 'otzaria'], env)
  assert.equal(prod.allowed, false)
  assert.match(prod.he, /מאגר בדיקה/)
  assert.equal(realWriteScope(['otzaria'], {}).allowed, false, 'בלי מאגרי בדיקה ובלי דגל ייצור')
  assert.equal(realWriteScope(['otzaria'], { DEVELOPER_HUB_TRANSFER_PRODUCTION_WRITES: '1' }).allowed, true)
  assert.equal(realWriteScope(['xfer-a'], { ...env, DEVELOPER_HUB_TRANSFER_KILL: '1' }).allowed, false)
  assert.equal(realWriteScope([], env).allowed, false, 'בלי מאגרים — אין מה לאשר')
})

test('זיהוי issue שנושא דיווח: תווית from-app / auto-report, או קישור דיווח (גם בלי תווית)', () => {
  assert.equal(isReportBearing({ labels: ['from-app'] }), true)
  assert.equal(isReportBearing({ labels: ['Auto-Report'] }), true)
  assert.equal(isReportBearing({ labels: ['bug'], hasReportLink: true }), true)
  assert.equal(isReportBearing({ labels: ['bug'] }), false)
  assert.equal(isReportBearing({}), false)
})

test('issue רגיל: מותר (השערים של הפעולה עצמה נשארים בהנדלר)', () => {
  const g = evaluateTransferGate({ issue: { labels: ['bug'] }, sourceRepo: 'otzaria', targetRepo: 'otzaria-library', env: {} })
  assert.equal(g.allowed, true)
  assert.equal(g.mode, 'normal')
})

test('באג שנסגר: דגל "נפרס" הקיים לבדו כבר לא מספיק להעברת דיווח אמיתי', () => {
  const env = { DEVELOPER_HUB_TRANSFER_FIX_DEPLOYED: '1' }
  assert.equal(isTransferFixDeployed(env), true, 'השער הישן היה נפתח כאן')
  const g = evaluateTransferGate({ issue: reportIssue, sourceRepo: 'otzaria', targetRepo: 'otzaria-library', env })
  assert.equal(g.allowed, false)
  assert.deepEqual(g.blockers.map((b) => b.code).sort(), ['fix_not_verified', 'real_reports_flag_off'])
})

test('דיווח אמיתי: דורש נפרס + אומת + דגל מפורש, ולכל חסר יש הסבר בעברית', () => {
  for (const missing of Object.keys(ALL_THREE)) {
    const env = { ...ALL_THREE }
    delete env[missing]
    const g = evaluateTransferGate({ issue: reportIssue, sourceRepo: 'otzaria', targetRepo: 'otzaria-library', env, pilotEvidence: PILOT })
    assert.equal(g.allowed, false, missing)
    assert.equal(g.blockers.length, 1, missing)
    assert.match(g.blockers[0].he, /[א-ת]/)
  }
  const ok = evaluateTransferGate({ issue: reportIssue, sourceRepo: 'otzaria', targetRepo: 'otzaria-library', env: ALL_THREE, pilotEvidence: PILOT })
  assert.equal(ok.allowed, true)
  assert.equal(ok.mode, 'report-real')
})

test('קישור דיווח בלי תווית from-app: עדיין חסום', () => {
  const g = evaluateTransferGate({ issue: { labels: ['bug'], hasReportLink: true }, sourceRepo: 'otzaria', targetRepo: 'x', env: {} })
  assert.equal(g.allowed, false)
})

test('פיילוט: דיווח בדיקה בין שני מאגרי בדיקה מותר בלי דגלי הייצור; מאגר אחד בדיקה — חסום', () => {
  const env = { DEVELOPER_HUB_TRANSFER_TEST_REPOS: 'xfer-a,xfer-b' }
  const pilot = evaluateTransferGate({ issue: reportIssue, sourceRepo: 'xfer-a', targetRepo: 'xfer-b', env })
  assert.equal(pilot.allowed, true)
  assert.equal(pilot.mode, 'pilot')
  const mixed = evaluateTransferGate({ issue: reportIssue, sourceRepo: 'xfer-a', targetRepo: 'otzaria', env })
  assert.equal(mixed.allowed, false)
  const mixed2 = evaluateTransferGate({ issue: reportIssue, sourceRepo: 'otzaria', targetRepo: 'xfer-a', env })
  assert.equal(mixed2.allowed, false)
})

test('מתג חירום חוסם גם פיילוט ודיווח שאומת', () => {
  const env = { ...ALL_THREE, DEVELOPER_HUB_TRANSFER_TEST_REPOS: 'a,b', DEVELOPER_HUB_TRANSFER_KILL: '1' }
  assert.equal(evaluateTransferGate({ issue: reportIssue, sourceRepo: 'a', targetRepo: 'b', env }).allowed, false)
  assert.equal(evaluateTransferGate({ issue: { labels: [] }, sourceRepo: 'a', targetRepo: 'b', env }).allowed, false)
})
