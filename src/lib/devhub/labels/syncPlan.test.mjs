/**
 * תוכנית סנכרון תוויות מול סטטוס (syncPlan.js): מתג כיבוי, dry-run, זיהוי מקור האירוע, מניעת לולאות, idempotency, יומן.
 * הרצה: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/lib/devhub/labels/syncPlan.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  actorKindOf, describePlan, eventKey, planBatch, planItemSync, readSyncConfig, runLabelSync, tagOrigin, validateLabelOps,
} from './syncPlan.js'
import { STATUS } from './statusDerivation.js'

const MAP = { [STATUS.triage]: 'awaiting-triage', [STATUS.work]: 'in-progress' }
const cfg = (over = {}) => ({ ...readSyncConfig({ OTZ_LABEL_SYNC_ENABLED: 'true', OTZ_LABEL_SYNC_STATUS_LABELS: JSON.stringify(MAP) }), ...over })
const item = (o = {}) => ({
  key: 'otzaria#12', kind: 'issue', labels: ['bug', 'awaiting-triage'], repoLabels: ['bug', 'awaiting-triage', 'in-progress'],
  facts: { state: 'open', stateReason: null, assignees: 1, linkedPrs: [], waitingOnReporter: false }, projectStatus: STATUS.triage, manual: false, ...o,
})
const ev = (o = {}) => ({ name: 'issues', action: 'assigned', sender: 'some-human', at: '2026-12-07T10:00:00Z', number: 12, deliveryId: 'd-1', ...o })
const NOW = '2026-12-07T10:00:05Z'

test('readSyncConfig: כבוי כברירת מחדל; כתיבה אמיתית רק עם מתג הפעלה וגם DRY_RUN=false מפורש', () => {
  assert.deepEqual(
    (({ enabled, dryRun, writesEnabled }) => ({ enabled, dryRun, writesEnabled }))(readSyncConfig({})),
    { enabled: false, dryRun: true, writesEnabled: false })
  assert.equal(readSyncConfig({ OTZ_LABEL_SYNC_ENABLED: 'true' }).writesEnabled, false)
  assert.equal(readSyncConfig({ OTZ_LABEL_SYNC_ENABLED: 'true', OTZ_LABEL_SYNC_DRY_RUN: '0' }).writesEnabled, false)
  assert.equal(readSyncConfig({ OTZ_LABEL_SYNC_ENABLED: 'true', OTZ_LABEL_SYNC_DRY_RUN: 'false' }).writesEnabled, true)
  assert.equal(readSyncConfig({ OTZ_LABEL_SYNC_ENABLED: 'false', OTZ_LABEL_SYNC_DRY_RUN: 'false' }).writesEnabled, false)
})

test('readSyncConfig: מפת מראה שגויה (תווית מוגנת) מבטלת את הסנכרון ומדווחת, לא נטענת', () => {
  const c = readSyncConfig({ OTZ_LABEL_SYNC_ENABLED: 'true', OTZ_LABEL_SYNC_DRY_RUN: 'false', OTZ_LABEL_SYNC_STATUS_LABELS: JSON.stringify({ [STATUS.work]: 'run-ci' }) })
  assert.equal(c.writesEnabled, false)
  assert.deepEqual(c.statusLabels, {})
  assert.match(c.configError, /run-ci/)
  const j = readSyncConfig({ OTZ_LABEL_SYNC_ENABLED: 'true', OTZ_LABEL_SYNC_STATUS_LABELS: '{not json' })
  assert.match(j.configError, /JSON/)
})

test('מתג כיבוי: שום תוכנית, גם כשיש מה לשנות', () => {
  const r = planItemSync({ event: ev(), item: item(), config: readSyncConfig({}), actionLog: [], now: NOW })
  assert.equal(r.decision, 'skipped')
  assert.equal(r.skipped, 'kill-switch')
  assert.deepEqual(r.labelOps, { add: [], remove: [], blocked: [] })
  assert.equal(r.log.decision, 'skipped')
})

test('לפני/אחרי מדויק: הוקצה מטפל — סטטוס ממתין לסיווג ← בעבודה, תווית awaiting-triage ← in-progress', () => {
  const r = planItemSync({ event: ev(), item: item(), config: cfg(), actionLog: [], now: NOW })
  assert.equal(r.decision, 'plan')
  assert.deepEqual(r.statusOp, { field: 'Status', from: STATUS.triage, to: STATUS.work, reason: 'הוקצה מטפל', via: 'project-sync' })
  assert.deepEqual(r.labelOps, { add: ['in-progress'], remove: ['awaiting-triage'], blocked: [] })
  assert.deepEqual(describePlan(r), [
    'otzaria#12 | סטטוס: ממתין לסיווג -> בעבודה (הוקצה מטפל) | תוויות: +in-progress -awaiting-triage | הרצה יבשה',
  ])
})

test('dry-run כברירת מחדל: ההחלטה would-apply ולא apply, ושום קריאת כתיבה לא מתבצעת', async () => {
  const calls = []
  const io = { addLabel: async (...a) => calls.push(['add', ...a]), removeLabel: async (...a) => calls.push(['remove', ...a]), log: async (e) => calls.push(['log', e.decision]), seen: async () => false, markSeen: async () => {} }
  const r = await runLabelSync(ev(), item(), io, cfg(), { now: NOW, actionLog: [] })
  assert.equal(r.decision, 'would-apply')
  assert.deepEqual(calls, [['log', 'would-apply']])
})

test('כתיבה אמיתית (רק בבדיקה, io מדומה): מסירה ומוסיפה בדיוק לפי התוכנית, ורושמת ביומן', async () => {
  const calls = []
  const io = {
    addLabel: async (key, l) => calls.push(`add ${key} ${l}`), removeLabel: async (key, l) => calls.push(`remove ${key} ${l}`),
    log: async (e) => calls.push(`log ${e.decision} ${e.add.join(',')} ${e.remove.join(',')}`), seen: async () => false, markSeen: async (id) => calls.push(`seen ${id}`),
  }
  const c = { ...cfg(), dryRun: false, writesEnabled: true }
  const r = await runLabelSync(ev(), item(), io, c, { now: NOW, actionLog: [] })
  assert.equal(r.decision, 'apply')
  assert.deepEqual(calls, ['remove otzaria#12 awaiting-triage', 'add otzaria#12 in-progress', 'log apply in-progress awaiting-triage', 'seen d-1'])
})

test('כתיבה כושלת באמצע: לא נרשם seen (כדי שהאירוע ינוסה שוב), והשגיאה מתועדת', async () => {
  const calls = []
  const io = {
    addLabel: async () => { throw new Error('HTTP 502') }, removeLabel: async (k, l) => calls.push(`remove ${l}`),
    log: async (e) => calls.push(`log ${e.decision} ${e.error ?? ''}`), seen: async () => false, markSeen: async () => calls.push('seen'),
  }
  const c = { ...cfg(), dryRun: false, writesEnabled: true }
  await assert.rejects(() => runLabelSync(ev(), item(), io, c, { now: NOW, actionLog: [] }), /502/)
  assert.deepEqual(calls, ['remove awaiting-triage', 'log error HTTP 502'])
})

test('זיהוי מקור האירוע: אדם, אוטומציה, סוכן, וזהות עצמית', () => {
  assert.equal(actorKindOf('someone'), 'human')
  assert.equal(actorKindOf('dependabot[bot]'), 'automation')
  assert.equal(actorKindOf('github-actions[bot]'), 'automation')
  assert.equal(actorKindOf('copilot-swe-agent[bot]'), 'agent')
  assert.equal(actorKindOf('chatgpt-codex-connector[bot]'), 'agent')
  assert.equal(actorKindOf(null), 'unknown')
  assert.equal(actorKindOf(''), 'unknown')
})

test('אירוע של הבוט שלנו: self רק כשיש רשומה תואמת ביומן (אותו פריט, תווית ופעולה, בתוך החלון)', () => {
  const log = [{ at: '2026-12-07T10:00:00Z', item: 'otzaria#12', decision: 'apply', add: ['in-progress'], remove: [] }]
  const e = ev({ action: 'labeled', label: 'in-progress', sender: 'otzaria-bot[bot]' })
  assert.equal(tagOrigin(e, 'otzaria#12', log, cfg(), NOW).origin, 'self')
  // אותה זהות בלי רשומה תואמת: לא self (ייתכן סנכרון אחר של אותו בוט) — אוטומציה
  assert.equal(tagOrigin(e, 'otzaria#12', [], cfg(), NOW).origin, 'automation')
  // רשומה על פריט אחר
  assert.equal(tagOrigin(e, 'otzaria#13', log, cfg(), NOW).origin, 'automation')
  // פעולה הפוכה (הסרה) לא תואמת רשומת הוספה
  assert.equal(tagOrigin({ ...e, action: 'unlabeled' }, 'otzaria#12', log, cfg(), NOW).origin, 'automation')
  // רשומה ישנה מהחלון
  assert.equal(tagOrigin(e, 'otzaria#12', log, cfg(), '2026-12-07T11:00:00Z').origin, 'automation')
})

test('מניעת לולאה (1): אירוע שנגרם מהכתיבה שלנו לא מתכנן כלום', () => {
  const log = [{ at: '2026-12-07T10:00:00Z', item: 'otzaria#12', decision: 'apply', add: ['in-progress'], remove: ['awaiting-triage'] }]
  const e = ev({ action: 'labeled', label: 'in-progress', sender: 'otzaria-bot[bot]', deliveryId: 'd-2' })
  const r = planItemSync({ event: e, item: item({ labels: ['bug', 'in-progress'] }), config: cfg(), actionLog: log, now: NOW })
  assert.equal(r.skipped, 'own-event')
  assert.equal(r.origin, 'self')
})

test('מניעת לולאה (2): מפסק מעגל אחרי N כתיבות באותו פריט בחלון הזמן', () => {
  const log = Array.from({ length: 6 }, (_, i) => ({ at: `2026-12-07T09:5${i}:30Z`, item: 'otzaria#12', decision: 'apply', add: ['x'], remove: [] }))
  const r = planItemSync({ event: ev({ deliveryId: 'd-9' }), item: item(), config: cfg(), actionLog: log, now: NOW })
  assert.equal(r.skipped, 'loop-guard')
  // חלון שעבר: שוב מותר
  const later = planItemSync({ event: ev({ deliveryId: 'd-9', at: '2026-12-07T12:00:00Z' }), item: item(), config: cfg(), actionLog: log, now: '2026-12-07T12:00:05Z' })
  assert.equal(later.decision, 'plan')
  // dry-run לא נספר ככתיבה
  const dry = Array.from({ length: 6 }, (_, i) => ({ at: `2026-12-07T09:5${i}:30Z`, item: 'otzaria#12', decision: 'would-apply', add: ['x'], remove: [] }))
  assert.equal(planItemSync({ event: ev(), item: item(), config: cfg(), actionLog: dry, now: NOW }).decision, 'plan')
})

test('אדם מסיר ידנית את תווית המראה: מוחזרת (התווית נגזרת מהסטטוס), עם הערה לשנות את הסטטוס', () => {
  const e = ev({ action: 'unlabeled', label: 'in-progress', sender: 'some-human', deliveryId: 'd-3' })
  const it = item({ labels: ['bug'], projectStatus: STATUS.work, facts: { state: 'open', assignees: 1, linkedPrs: [] } })
  const r = planItemSync({ event: e, item: it, config: cfg(), actionLog: [], now: NOW })
  assert.equal(r.origin, 'human')
  assert.deepEqual(r.labelOps, { add: ['in-progress'], remove: [], blocked: [] })
  assert.equal(r.statusOp, null)
  assert.ok(r.notes.includes('derived-label-edited'))
})

test('onDerivedLabelEdit=ignore: עריכת אדם בתווית מראה לא מתוקנת', () => {
  const e = ev({ action: 'unlabeled', label: 'in-progress', sender: 'some-human' })
  const it = item({ labels: ['bug'], projectStatus: STATUS.work })
  const r = planItemSync({ event: e, item: it, config: cfg({ onDerivedLabelEdit: 'ignore' }), actionLog: [], now: NOW })
  assert.equal(r.skipped, 'derived-label-edit-ignored')
})

test('idempotency: כשהמצב כבר נכון אין שום פעולה (noop), והרצה חוזרת על האירוע אותו דבר', () => {
  const settled = item({ labels: ['bug', 'in-progress'], projectStatus: STATUS.work })
  const a = planItemSync({ event: ev(), item: settled, config: cfg(), actionLog: [], now: NOW })
  assert.equal(a.decision, 'noop')
  assert.deepEqual(a.labelOps, { add: [], remove: [], blocked: [] })
  assert.equal(a.statusOp, null)
  // אחרי החלת התוכנית הראשונה, תוכנית שנייה ריקה
  const first = planItemSync({ event: ev(), item: item(), config: cfg(), actionLog: [], now: NOW })
  const applied = item({ labels: ['bug', 'in-progress'], projectStatus: first.statusOp.to })
  assert.equal(planItemSync({ event: ev({ deliveryId: 'd-5' }), item: applied, config: cfg(), actionLog: [], now: NOW }).decision, 'noop')
})

test('שליחה חוזרת של אותה אספקה (deliveryId) ואותו מפתח אירוע נדלגת', () => {
  const log = [{ at: '2026-12-07T10:00:01Z', item: 'otzaria#12', deliveryId: 'd-1', eventKey: eventKey(ev()), eventAt: '2026-12-07T10:00:00Z', decision: 'would-apply', add: [], remove: [] }]
  assert.equal(planItemSync({ event: ev(), item: item(), config: cfg(), actionLog: log, now: NOW }).skipped, 'duplicate-delivery')
  assert.equal(planItemSync({ event: ev({ deliveryId: 'd-77' }), item: item(), config: cfg(), actionLog: log, now: NOW }).skipped, 'duplicate-event')
})

test('החלטה ידנית של מתחזק בסטטוס נשמרת, והתווית עוקבת אחרי הסטטוס הידני — אין סתירה', () => {
  const it = item({ projectStatus: STATUS.ready, manual: true, manualAt: '2026-12-07T09:00:00Z', labels: ['bug'] })
  const r = planItemSync({ event: ev(), item: it, config: cfg(), actionLog: [], now: NOW })
  assert.equal(r.effective.status, STATUS.ready)
  assert.equal(r.statusOp, null)
  assert.deepEqual(r.labelOps, { add: [], remove: [], blocked: [] })
})

test('תווית מראה שלא קיימת במאגר: חסומה ולא נוצרת, בלי כישלון', () => {
  const it = item({ repoLabels: ['bug'] })
  const r = planItemSync({ event: ev(), item: it, config: cfg(), actionLog: [], now: NOW })
  assert.deepEqual(r.labelOps, { add: [], remove: ['awaiting-triage'], blocked: [{ label: 'in-progress', why: 'missing-in-repo' }] })
  assert.ok(describePlan(r)[0].includes('חסומות (לא נוצרות): in-progress'))
})

test('בלי מפת מראה (המצב היום): התוכנית נוגעת בסטטוס בלבד ובשום תווית', () => {
  const c = readSyncConfig({ OTZ_LABEL_SYNC_ENABLED: 'true' })
  const r = planItemSync({ event: ev(), item: item({ labels: ['bug', 'run-ci'] }), config: c, actionLog: [], now: NOW })
  assert.deepEqual(r.labelOps, { add: [], remove: [], blocked: [] })
  assert.equal(r.statusOp.to, STATUS.work)
})

test('issue סגור: הסטטוס הושלם נגזר מהעובדה, ולעולם אין פעולת סגירה או פתיחה', () => {
  const it = item({ projectStatus: STATUS.work, labels: ['in-progress'], facts: { state: 'closed', stateReason: 'completed', assignees: 1, linkedPrs: [] } })
  const r = planItemSync({ event: ev({ name: 'issues', action: 'closed' }), item: it, config: cfg(), actionLog: [], now: NOW })
  assert.equal(r.statusOp.to, STATUS.done)
  assert.deepEqual(r.labelOps.remove, ['in-progress'])
  assert.deepEqual(Object.keys(r.labelOps).sort(), ['add', 'blocked', 'remove'])
  assert.equal(r.statusOp.field, 'Status')
})

test('PR לא מקבל תוויות מראה (הסטטוס שלו נפרד)', () => {
  const r = planItemSync({ event: ev(), item: item({ kind: 'pr' }), config: cfg(), actionLog: [], now: NOW })
  assert.equal(r.skipped, 'pr-not-mirrored')
})

test('מגבלת יעדים: אצווה גדולה נחתכת למקסימום, והנדחים מדווחים (לא נעלמים בשקט)', () => {
  const entries = Array.from({ length: 120 }, (_, i) => ({ event: ev({ deliveryId: 'b-' + i }), item: item({ key: 'otzaria#' + (i + 1) }) }))
  const r = planBatch(entries, { config: cfg({ maxTargets: 50 }), actionLog: [], now: NOW })
  assert.equal(r.plans.length, 50)
  assert.equal(r.deferred, 70)
  assert.deepEqual(r.deferredKeys.slice(0, 2), ['otzaria#51', 'otzaria#52'])
})

test('validateLabelOps: אסור לשנות שם, ליצור, למחוק או לצבוע מחדש; תווית מוגנת לא עוברת add/remove', () => {
  const ok = validateLabelOps([{ type: 'add-label', item: 'otzaria#1', label: 'in-progress' }], { mirrorGroup: ['in-progress'] })
  assert.deepEqual(ok, { ok: true, errors: [] })
  for (const type of ['rename-label', 'create-label', 'delete-label', 'update-color']) {
    const r = validateLabelOps([{ type, label: 'run-ci' }])
    assert.equal(r.ok, false, type)
    assert.match(r.errors[0], /אסור/)
  }
  for (const label of ['run-ci', 'automerge', 'goldens-approved', 'ui-baseline', 'flaky-ci']) {
    const r = validateLabelOps([{ type: 'remove-label', item: 'otzaria#1', label }], { mirrorGroup: [] })
    assert.equal(r.ok, false, label)
    assert.match(r.errors[0], /מוגנת/)
  }
  // תווית שאינה בקבוצת המראה (גם אם אינה מוגנת)
  assert.equal(validateLabelOps([{ type: 'add-label', item: 'otzaria#1', label: 'question' }], { mirrorGroup: ['in-progress'] }).ok, false)
})

test('validateLabelOps: תיאור — לא דורסים תיאור עברי קיים, לא עוברים 100 תווים, ושם ללא שינוי', () => {
  const existing = { 'run-ci': { description: 'הרצת בדיקות מלאות' }, bug: { description: "Something isn't working" }, question: { description: '' } }
  assert.equal(validateLabelOps([{ type: 'set-description', label: 'bug', to: 'באג: משהו לא עובד' }], { existing }).ok, true)
  assert.equal(validateLabelOps([{ type: 'set-description', label: 'run-ci', to: 'משהו אחר' }], { existing }).ok, false)
  assert.equal(validateLabelOps([{ type: 'set-description', label: 'question', to: 'א'.repeat(101) }], { existing }).ok, false)
  assert.equal(validateLabelOps([{ type: 'set-description', label: 'not-exist', to: 'שלום' }], { existing }).ok, false)
})

test('eventKey: יציב באספקה חוזרת, ומבדיל תוויות שונות', () => {
  assert.equal(eventKey(ev({ action: 'labeled', label: 'bug' })), 'issues.labeled#12:bug')
  assert.equal(eventKey(ev()), 'issues.assigned#12')
  assert.notEqual(eventKey(ev({ action: 'labeled', label: 'a' })), eventKey(ev({ action: 'labeled', label: 'b' })))
})

test('route:* מוגנת: אי אפשר להוסיף/להסיר אותה בסנכרון, והיא לא משתנה כשהסטטוס משתנה', () => {
  const r = validateLabelOps([{ type: 'remove-label', item: 'otzaria#1', label: 'route:triage' }], { mirrorGroup: ['in-progress'] })
  assert.equal(r.ok, false)
  assert.match(r.errors[0], /מוגנת/)
  const p = planItemSync({ event: ev(), item: item({ labels: ['bug', 'route:triage', 'awaiting-triage'], repoLabels: ['bug', 'route:triage', 'awaiting-triage', 'in-progress'] }), config: cfg(), actionLog: [], now: NOW })
  assert.deepEqual(p.labelOps, { add: ['in-progress'], remove: ['awaiting-triage'], blocked: [] })
})
