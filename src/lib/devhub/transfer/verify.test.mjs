// אימות אחרי העברה: מיקום חדש, מזהים, קישור הדיווח (reportId), לוגים, Project, ושלא נשלחה הודעה שגויה.
import test from 'node:test'
import assert from 'node:assert/strict'
import { verifyTransferOutcome } from './verify.js'

const expected = { targetRepo: 'xfer-b', keepLabels: ['bug'], keepAssignees: ['dev-a'], projectNumbers: [2], commentsCount: 3 }
const before = (o = {}) => ({
  repo: 'xfer-a', number: 5, nodeId: 'I_5', commentsCount: 3,
  report: { reportId: 'rep-1', historyLength: 0, filesCount: 2, contactLogCount: 4, contentHash: 'h1', status: 'open' }, ...o,
})
const good = () => ({
  issue: { repo: 'xfer-b', number: 9, nodeId: 'I_5', state: 'open', labels: ['bug'], assignees: ['dev-a'], commentsCount: 3, projectItems: [{ projectNumber: 2, status: 'בעבודה' }] },
  oldUrlRedirectsTo: { repo: 'xfer-b', number: 9 },
  report: { reportId: 'rep-1', repo: 'xfer-b', number: 9, nodeId: 'I_5', history: [{ repo: 'xfer-a', number: 5 }], filesCount: 2, contactLogCount: 4, contentHash: 'h1', status: 'open' },
  notifications: [],
  bystander: { reportId: 'rep-other', status: 'open', contactLogCount: 1, expectedContactLogCount: 1 },
})
const run = (after, b = before(), exp = expected) => verifyTransferOutcome({ expected: exp, before: b, after })
const byId = (r, id) => r.checks.find((c) => c.id === id)

test('הכול תקין: ok, בלי כשלים ובלי "לא ידוע"', () => {
  const r = run(good())
  assert.equal(r.ok, true)
  assert.equal(r.failures, 0)
  assert.equal(r.unknown, 0)
  for (const id of ['location', 'identifiers', 'old_url_redirect', 'report_link', 'logs_preserved', 'project', 'no_wrong_notification', 'labels_assignees', 'comments']) {
    assert.equal(byId(r, id).status, 'pass', id)
  }
})

test('ה-issue עדיין במקור / במאגר אחר — כשל במיקום', () => {
  const a = good()
  a.issue.repo = 'xfer-a'
  assert.equal(byId(run(a), 'location').status, 'fail')
  const c = good()
  c.issue.repo = 'xfer-c'
  assert.equal(byId(run(c), 'location').status, 'fail')
})

test('nodeId השתנה בהעברה: לא כשל — נרשם כמידע (זה אחד הדברים שהפיילוט צריך לברר)', () => {
  const a = good()
  a.issue.nodeId = 'I_new'
  a.report.nodeId = 'I_new'
  const r = run(a)
  assert.equal(byId(r, 'identifiers').status, 'pass')
  assert.match(byId(r, 'identifiers').detail, /השתנה/)
  assert.equal(r.ok, true)
})

test('הדיווח לא עודכן למיקום החדש, או ההיסטוריה לא נרשמה / נרשמה פעמיים — כשל בקישור הדיווח', () => {
  const stale = good()
  stale.report.number = 5
  stale.report.repo = 'xfer-a'
  assert.equal(byId(run(stale), 'report_link').status, 'fail')
  const noHistory = good()
  noHistory.report.history = []
  assert.equal(byId(run(noHistory), 'report_link').status, 'fail')
  const twice = good()
  twice.report.history = [{ repo: 'xfer-a', number: 5 }, { repo: 'xfer-a', number: 5 }]
  assert.equal(byId(run(twice), 'report_link').status, 'fail')
  const otherId = good()
  otherId.report.reportId = 'rep-zzz'
  assert.equal(byId(run(otherId), 'report_link').status, 'fail')
})

test('לוגים וצרופות: אובדן קבצים, יומן פניות או שינוי contentHash — כשל', () => {
  for (const patch of [{ filesCount: 1 }, { contactLogCount: 3 }, { contentHash: 'other' }]) {
    const a = good()
    Object.assign(a.report, patch)
    assert.equal(byId(run(a), 'logs_preserved').status, 'fail', JSON.stringify(patch))
  }
})

test('Project: פריט חסר, או כפול באותו Project — כשל; Status שונה — אזהרה בפרטים אבל לא כשל', () => {
  const missing = good()
  missing.issue.projectItems = []
  assert.equal(byId(run(missing), 'project').status, 'fail')
  const dup = good()
  dup.issue.projectItems = [{ projectNumber: 2, status: 'בעבודה' }, { projectNumber: 2, status: 'בעבודה' }]
  assert.equal(byId(run(dup), 'project').status, 'fail')
  const reset = good()
  reset.issue.projectItems = [{ projectNumber: 2, status: null }]
  const r = run(reset, before({ projectStatus: 'בעבודה' }), { ...expected, projectStatuses: { 2: 'בעבודה' } })
  assert.equal(byId(r, 'project').status, 'fail', 'Status נעלם — צריך להיראות ככשל כשהצפוי היה ידוע')
})

test('הודעה שגויה: מייל סגירה למדווח אחר, או מייל ל-issue שלא נסגר, או שינוי בדיווח זר באותו מספר — כשל', () => {
  const wrongRecipient = good()
  wrongRecipient.notifications = [{ reportId: 'rep-other', kind: 'closure', at: '2026-12-07T10:00:00Z' }]
  assert.equal(byId(run(wrongRecipient), 'no_wrong_notification').status, 'fail')
  const wrongKind = good()
  wrongKind.notifications = [{ reportId: 'rep-other', kind: 'reply', at: '2026-12-07T10:00:00Z' }]
  assert.equal(byId(run(wrongKind), 'no_wrong_notification').status, 'fail')
  const closureWhileOpen = good()
  closureWhileOpen.notifications = [{ reportId: 'rep-1', kind: 'closure', at: '2026-12-07T10:00:00Z' }]
  assert.equal(byId(run(closureWhileOpen), 'no_wrong_notification').status, 'fail')
  const bystanderClosed = good()
  bystanderClosed.bystander.status = 'closed'
  assert.equal(byId(run(bystanderClosed), 'no_wrong_notification').status, 'fail')
  const bystanderMail = good()
  bystanderMail.bystander.contactLogCount = 2
  assert.equal(byId(run(bystanderMail), 'no_wrong_notification').status, 'fail')
  const closedLegit = good()
  closedLegit.issue.state = 'closed'
  closedLegit.report.status = 'closed'
  closedLegit.notifications = [{ reportId: 'rep-1', kind: 'closure', at: '2026-12-07T10:00:00Z' }]
  assert.equal(byId(run(closedLegit), 'no_wrong_notification').status, 'pass')
})

test('תוויות ומטפלים שהתצוגה הבטיחה, ותגובות: חסרים — כשל', () => {
  const a = good()
  a.issue.labels = []
  a.issue.assignees = []
  assert.equal(byId(run(a), 'labels_assignees').status, 'fail')
  const c = good()
  c.issue.commentsCount = 2
  assert.equal(byId(run(c), 'comments').status, 'fail')
})

test('נתון חסר: "לא ידוע" ולא "עבר"; ok מחייב אפס כשלים ואפס "לא ידוע"', () => {
  const a = good()
  delete a.notifications
  delete a.oldUrlRedirectsTo
  const r = run(a)
  assert.equal(byId(r, 'no_wrong_notification').status, 'unknown')
  assert.equal(byId(r, 'old_url_redirect').status, 'unknown')
  assert.equal(r.ok, false)
  assert.equal(r.unknown, 2)
  assert.equal(run({ ...good(), issue: null }).ok, false)
})

test('issue בלי דיווח: בדיקות הדיווח מדולגות, והשאר נבדק', () => {
  const b = before({ report: null })
  const a = good()
  a.report = null
  delete a.bystander
  delete a.notifications
  const r = run(a, b)
  for (const id of ['report_link', 'logs_preserved', 'no_wrong_notification']) assert.equal(byId(r, id).status, 'skipped', id)
  assert.equal(r.ok, true)
})

test('כל התוצאות והפירוט בעברית', () => {
  const r = run(good())
  assert.ok(r.checks.every((c) => /[א-ת]/.test(c.he)))
})
