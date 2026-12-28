// תצוגה מקדימה להעברה נייטיבית (GitHub transferIssue): מה נשמר, מה אובד, מה חוסם, ומה צריך לאמת אחרי.
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildTransferPreview } from './preflight.js'

const NOW = Date.parse('2026-12-07T12:00:00Z')
const source = (o = {}) => ({
  repo: 'otzaria', number: 12, nodeId: 'I_12', title: 'ספר חסר בספרייה', state: 'open', visibility: 'public',
  labels: ['bug', 'good first issue', 'חיפוש'], assignees: ['dev-a', 'dev-b'], milestone: 'v1.10.0', issueType: 'Bug',
  projectItems: [{ projectNumber: 2, status: 'בעבודה', area: 'ספרייה' }], linkedPrs: [], reportLink: null, commentsCount: 3, ...o,
})
const target = (o = {}) => ({
  repo: 'otzaria-library', found: true, archived: false, visibility: 'public', issuesEnabled: true,
  labels: ['bug', 'good first issue'], assignableLogins: ['dev-a'], issueTypes: ['Bug', 'Feature'], milestones: [], ...o,
})
const viewer = { login: 'maint', sourcePermission: 'write', targetPermission: 'write' }
const build = (o = {}) => buildTransferPreview({ source: source(), target: target(), viewer, history: [], env: {}, now: NOW, ...o })
const codes = (list) => list.map((x) => x.code)

test('העברה רגילה: אפשר להמשיך; תוויות ומטפלים שנשמרים מול אלה שאובדים; milestone ו-Project באזהרות', () => {
  const p = build()
  assert.equal(p.canProceed, true)
  assert.deepEqual(p.blockers, [])
  assert.deepEqual(p.labels.keep, ['bug', 'good first issue'])
  assert.deepEqual(p.labels.lost, ['חיפוש'])
  assert.deepEqual(p.assignees.keep, ['dev-a'])
  assert.deepEqual(p.assignees.lost, ['dev-b'])
  assert.equal(p.milestone.kept, false)
  assert.equal(p.issueType.kept, true)
  assert.ok(codes(p.warnings).includes('milestone_lost'))
  assert.ok(codes(p.warnings).includes('project_unverified'))
  assert.equal(p.from, 'otzaria#12')
  assert.equal(p.to, 'otzaria-library')
  assert.ok(p.lines.every((l) => typeof l === 'string' && l.length > 0))
  assert.ok(p.lines.some((l) => /חיפוש/.test(l)), 'התווית שאובדת מוצגת')
})

test('חוסמים: יעד לא נמצא / בארכיון / Issues כבויים / אותו מאגר / אין הרשאה במקור או ביעד', () => {
  assert.deepEqual(codes(build({ target: target({ found: false }) }).blockers), ['target_missing'])
  assert.ok(codes(build({ target: target({ archived: true }) }).blockers).includes('target_archived'))
  assert.ok(codes(build({ target: target({ issuesEnabled: false }) }).blockers).includes('issues_disabled'))
  assert.ok(codes(build({ target: target({ repo: 'otzaria' }) }).blockers).includes('same_repo'))
  assert.ok(codes(build({ viewer: { ...viewer, targetPermission: 'triage' } }).blockers).includes('target_permission'))
  assert.ok(codes(build({ viewer: { ...viewer, sourcePermission: null } }).blockers).includes('source_permission'))
  const p = build({ target: target({ issuesEnabled: false }) })
  assert.equal(p.canProceed, false)
  assert.match(p.blockers[0].he, /Issues/)
})

test('נראות: פרטי ← ציבורי חסום (GitHub אינו מאפשר); ציבורי ← פרטי באזהרה', () => {
  const a = build({ source: source({ visibility: 'private' }), target: target({ visibility: 'public' }) })
  assert.ok(codes(a.blockers).includes('private_to_public'))
  const b = build({ source: source({ visibility: 'public' }), target: target({ visibility: 'private' }) })
  assert.equal(b.canProceed, true)
  assert.ok(codes(b.warnings).includes('public_to_private'))
})

test('דיווח מהתוכנה: ללא תיקון מאומת — חסום עם סיבות השער; בין שני מאגרי בדיקה — מותר במצב פיילוט', () => {
  const reportSrc = source({ labels: ['from-app', 'bug'], reportLink: { reportId: 'rep-77' } })
  const blocked = build({ source: reportSrc })
  assert.equal(blocked.canProceed, false)
  assert.ok(codes(blocked.blockers).includes('fix_not_verified'))
  assert.equal(blocked.reports.linked, true)
  const env = { DEVELOPER_HUB_TRANSFER_TEST_REPOS: 'otzaria,otzaria-library' }
  const pilot = build({ source: reportSrc, env })
  assert.equal(pilot.canProceed, true)
  assert.equal(pilot.reports.mode, 'pilot')
  assert.ok(pilot.lines.some((l) => /reportId/.test(l) || /מזהה הדיווח/.test(l)))
})

test('העברה חוזרת: אזהרה, חזרה למאגר קודם מפורשת, ובדיווח — חסימה כשההעברה הקודמת אחרונה מדי', () => {
  const old = [{ repo: 'otzaria-library', number: 3, movedAt: '2026-12-01T10:00:00Z' }]
  const p = build({ history: old, source: source({ repo: 'xfer-b' }), target: target({ repo: 'otzaria-library' }) })
  assert.ok(codes(p.warnings).includes('repeated_transfer'))
  assert.ok(codes(p.warnings).includes('returns_to_previous'))
  const recent = [{ repo: 'xfer-a', number: 3, movedAt: new Date(NOW - 2 * 60_000).toISOString() }]
  const env = { DEVELOPER_HUB_TRANSFER_TEST_REPOS: 'otzaria,otzaria-library' }
  const r = build({ history: recent, env, source: source({ labels: ['from-app'] }) })
  assert.ok(codes(r.blockers).includes('recent_transfer'))
  const plain = build({ history: recent })
  assert.ok(codes(plain.blockers).every((c) => c !== 'recent_transfer'), 'ל-issue בלי דיווח זו רק אזהרה')
  assert.ok(codes(plain.warnings).includes('recent_transfer'))
})

test('PR מקושר פתוח, issue סגור ושינוי שם Issue Type — אזהרות; Project מוצג עם מה שצריך לאמת', () => {
  const p = build({ source: source({ state: 'closed', linkedPrs: [{ key: 'otzaria#40', state: 'open' }, { key: 'otzaria#30', state: 'merged' }], issueType: 'Epic' }) })
  assert.ok(codes(p.warnings).includes('open_linked_prs'))
  assert.ok(codes(p.warnings).includes('closed_issue'))
  assert.equal(p.issueType.kept, false)
  assert.deepEqual(p.projects.map((x) => x.number), [2])
  assert.deepEqual(p.linkedPrs.open, ['otzaria#40'])
})

test('נתיב ה-snapshot לאימות: מכיל מזהים ומספרים בלבד — בלי כתובות מייל או שמות מדווחים', () => {
  const p = build({ source: source({ labels: ['from-app', 'bug'], reportLink: { reportId: 'rep-77' } }), env: { DEVELOPER_HUB_TRANSFER_TEST_REPOS: 'otzaria,otzaria-library' } })
  assert.equal(p.snapshot.reportId, 'rep-77')
  assert.equal(p.snapshot.sourceNodeId, 'I_12')
  assert.deepEqual(p.snapshot.expected.keepLabels, ['bug'])
  assert.deepEqual(p.snapshot.expected.keepAssignees, ['dev-a'])
  assert.deepEqual(p.snapshot.expected.projectNumbers, [2])
  assert.doesNotMatch(JSON.stringify(p), /@[a-z0-9-]+\.[a-z]{2,}/i)
})

test('digest יציב לאותו מצב, ומשתנה כשהתוויות משתנות (זיהוי שינוי בין התצוגה לאישור)', () => {
  const a = build()
  const b = build()
  assert.equal(a.digest, b.digest)
  assert.notEqual(a.digest, build({ source: source({ labels: ['bug'] }) }).digest)
  assert.match(a.digest, /^[0-9a-f]{64}$/)
})
