/**
 * תכנון טהור: מה לכתוב ל-Projects עבור פריט אחד, בהינתן מצבו ב-GitHub (IngestItem) ומה שנרשם עליו בעבר (tracked).
 * אין רשת ואין אחסון. הפלט הוא החלטה + פעולות (ops) + הרשומה החדשה שיש לשמור.
 *
 * ניתוב: סוג התוכן קובע את הלוח (projectForKind): issue ← Issues, PR ← Pull Requests. ה-op נושא `project` (מפתח הלוח)
 * ושם אפשרות/ערך, לא מזהי Project/שדה/אפשרות: אלה נפתרים רק בשלב הכתיבה מ-registry של אותו לוח (ולכן לא מתערבבים).
 *
 * מדיניות קליטה (בריף §15): כל issue ו-PR במאגר כלול נקלט. PR נקלט לפי מאגר היעד שלו בלבד, בלי קשר למיקום ענף המקור
 * (fork חיצוני, fork של הארגון, מאגר מקור שנמחק). בוטים וסוכנים נקלטים עם שדה מקור. פריט סגור/ממוזג נקלט רק אם לא
 * אוטומטי וסגור בתוך חלון (ברירת מחדל 30 יום). תוויות מוחרגות רק לפי תצורה (ברירת מחדל: אין; auto-report נקלט כאוטומציה ומוסתר בתצוגות). החלטה אנושית גוברת:
 * מצבה פעילה (הוסר ידנית מהלוח) או סטטוס שאדם קבע לא נדרסים.
 */
import crypto from 'node:crypto'
import { projectForKind } from '../projects/projectConfig.js'
import { automatedPolicyFor } from './repoPolicy.js'
import { repoDecision } from './repos.js'
import { SOURCE_OPTION_NAMES } from './source.js'

export const STATUS = Object.freeze({
  triage: 'ממתין לסיווג',
  prReview: 'בסקירה',
  prDraft: 'בעבודה',
  prMerged: 'מוזג',
  prClosed: 'נסגר',
})
const DAY = 24 * 3600 * 1000

const dateOf = (ms) => new Date(ms).toISOString().slice(0, 10)
const hash = (o) => crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex').slice(0, 24)

/** הסטטוס ההתחלתי/הנגזר של פריט, או null כשאין לכתוב (issue סגור: ההחלטה ב-project-sync, כי סגירה אינה "הושלם"). */
export function statusFor(item) {
  if (item.kind === 'issue') return item.state === 'open' ? STATUS.triage : null
  if (item.merged) return STATUS.prMerged
  if (item.state === 'closed') return STATUS.prClosed
  return item.draft ? STATUS.prDraft : STATUS.prReview
}

/** החלטת קליטה לפריט שעוד לא נרשם. */
export function intakeDecision(item, repoRec, { cfg, now, tombstone = null }) {
  const rd = repoDecision(repoRec, cfg)
  if (!rd.include) return { add: false, reason: rd.reason }
  if (tombstone) return { add: false, reason: 'removed_by_human' }
  const lab = item.labels.map((l) => l.toLowerCase()).find((l) => cfg.excludeLabels.includes(l))
  if (lab) return { add: false, reason: `excluded_label:${lab}` }
  if (item.source === 'automation' && !automatedPolicyFor(cfg.repoPolicy, repoRec).ingest) return { add: false, reason: 'automation_excluded_by_policy' }
  if (item.state === 'closed') {
    if (item.source === 'automation') return { add: false, reason: 'closed_automation' }
    const closedAt = item.closedAt ? Date.parse(item.closedAt) : Date.parse(item.updatedAt)
    if (now - closedAt > cfg.policy.closedWindowDays * DAY) return { add: false, reason: 'closed_outside_window' }
  }
  return { add: true, reason: 'ok' }
}

/** שדות רצויים לפריט (שם אפשרות או טקסט), לפי הסוג. */
export function desiredFields(item, repoRec, cfg, enrichment = {}) {
  const f = { source: { optionName: SOURCE_OPTION_NAMES[item.source] } }
  const st = statusFor(item)
  if (st) f.status = { optionName: st }
  const area = cfg.areaByRepo[repoRec?.name] ?? cfg.areaByRepo[repoRec?.fullName]
  if (area) f.area = { optionName: area }
  if (item.kind === 'pr') {
    if (item.author?.login) f.author = { text: item.author.login }
    for (const k of ['ci', 'review', 'conflicts', 'waiting']) if (enrichment[k]) f[k] = { optionName: enrichment[k] }
    if (enrichment.linkedIssues) f.linkedIssues = { text: enrichment.linkedIssues }
  }
  return f
}

/** תקציר האותות שנשמר ברשומה (לדוח כיסוי ולבחירת מה לרענן): בלי כותרות או טקסט. */
function signalsRecord(e, now, tracked = null) {
  if (!e || e.ci === undefined) return tracked ? {} : { signals: null, signalsAt: null, signalsStale: false }
  return { signals: { mergeReady: Boolean(e.mergeReady), mergeBlockers: e.mergeBlockers ?? [], reviewRequests: e.reviewRequests ?? [], mergeState: e.mergeState ?? null, mergeabilityPending: Boolean(e.mergeabilityPending), hasBranchProtection: Boolean(e.hasBranchProtection) }, signalsAt: now, signalsStale: false }
}

export function makeOp({ type, project, item, fields, reason }) {
  const supersedeKey = `${type}:${project.key}:${item.nodeId}`
  return {
    opKey: `${supersedeKey}:${hash(fields)}`,
    supersedeKey,
    type,
    project: project.key,
    content: { nodeId: item.nodeId, kind: item.kind, repoNodeId: item.repoNodeId, number: item.number, key: item.key },
    fields,
    reason,
  }
}

const stateChangedOf = (tracked, item) => tracked.state !== item.state || tracked.merged !== item.merged
const sameField = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/**
 * @param {object} p
 * @param {object} p.item IngestItem
 * @param {object|null} p.tracked רשומת פריט קיימת (store.getItem) או null
 * @param {object|null} p.repoRec רשומת מאגר
 * @param {object} p.projectsCfg תצורת Projects (projectConfig.js)
 * @param {object} p.cfg תצורת קליטה
 * @param {number} p.now
 * @param {object|null} [p.tombstone]
 * @param {object} [p.enrichment] ci/review/conflicts/linkedIssues אם נטענו
 * @param {object} [p.copyFields] שדות מפריט ישן (העברת issue): status/area/waiting
 * @returns {{action:'add'|'update'|'noop'|'skip', reason:string, ops:object[], record:object|null}}
 */
export function planItem({ item, tracked, repoRec, projectsCfg, cfg, now, tombstone = null, enrichment = {}, copyFields = null }) {
  const project = projectForKind(projectsCfg, item.kind)
  const phaseNew = cfg.dryRun ? 'planned' : 'queued'
  const onBoard = tracked && (tracked.phase === 'queued' || tracked.phase === 'added')

  if (!tracked || tracked.phase === 'planned' || tracked.phase === 'skipped') {
    const d = intakeDecision(item, repoRec, { cfg, now, tombstone })
    if (!d.add) return { action: 'skip', reason: d.reason, ops: [], record: null }
    const fields = { ...desiredFields(item, repoRec, cfg, enrichment) }
    if (fields.waiting) fields.waitingSince = { date: dateOf(Date.parse(item.updatedAt) || now) } // קירוב: מועד הפעילות האחרונה
    if (copyFields) for (const k of ['status', 'area', 'waiting']) if (copyFields[k]) fields[k] = copyFields[k]
    const record = {
      projectKey: project.key, nodeId: item.nodeId, kind: item.kind, repoNodeId: item.repoNodeId, number: item.number, key: item.key,
      state: item.state, merged: item.merged, draft: item.draft, source: item.source, phase: phaseNew, projectItemId: null,
      fields, statusBy: 'ingest', lastEventAt: Date.parse(item.updatedAt) || now, firstSeenAt: tracked?.firstSeenAt ?? now,
      transferredFrom: tracked?.transferredFrom ?? copyFields?.__from ?? null, transferredTo: tracked?.transferredTo ?? null,
      hidden: item.source === 'automation' && automatedPolicyFor(cfg.repoPolicy, repoRec).hideInViews,
      ...signalsRecord(enrichment, now),
    }
    return { action: 'add', reason: d.reason, ops: [makeOp({ type: 'add_item', project, item, fields, reason: copyFields ? 'transfer_copy' : 'new_item' })], record }
  }

  if (tracked.phase === 'removed_by_human' || tracked.phase === 'dead' || tracked.phase === 'deleted') return { action: 'noop', reason: `tracked_${tracked.phase}`, ops: [], record: null }

  // כבר ברשומות: אירוע ישן לא מחזיר אחורה (נשלח שוב / הגיע שלא לפי הסדר).
  const ts = Date.parse(item.updatedAt) || now
  if (ts < (tracked.lastEventAt ?? 0)) return { action: 'noop', reason: 'stale_event', ops: [], record: null }

  const want = desiredFields(item, repoRec, cfg, enrichment)
  const have = tracked.fields ?? {}
  const delta = {}
  // סטטוס שאדם קבע נשמר, חוץ מעובדה: PR שמוזג או נסגר מסומן כך (לסטטוס של PR אין משמעות אחרי סגירה).
  const progress = item.kind === 'issue' && tracked.phase === 'added' ? enrichment.issueProgress : null
  // Pending progress is written to the tracked record before it reaches GitHub.
  // A second event seeing the original value is not a human edit.
  const pendingProgress = have.status && Object.hasOwn(have.status, 'progressExpected')
  const knownStatus = progress && (progress.current === (have.status?.optionName ?? null) ||
    (pendingProgress && progress.current === have.status.progressExpected))
  const manualDrift = Boolean(progress && (!progress.onBoard || !knownStatus))
  const humanStatus = manualDrift || (tracked.statusBy === 'human' && !(item.kind === 'pr' && item.state === 'closed' && stateChangedOf(tracked, item)))
  const reopened = tracked.state === 'closed' && item.state === 'open'
  const draftChanged = item.kind === 'pr' && tracked.draft !== item.draft
  const stateChanged = stateChangedOf(tracked, item)
  if (progress && !humanStatus && progress.onBoard && progress.desired !== progress.current) {
    const next = { optionName: progress.desired, progressExpected: progress.current }
    if (!sameField(next, have.status)) delta.status = next
  } else if (!progress && want.status && !humanStatus && (reopened || draftChanged || stateChanged || !have.status) && !sameField(want.status, have.status)) delta.status = want.status
  if (want.source && !sameField(want.source, have.source)) delta.source = want.source
  for (const k of ['ci', 'review', 'conflicts', 'waiting', 'linkedIssues', 'author', 'area']) if (want[k] && !sameField(want[k], have[k]) && (k !== 'area' || !have.area)) delta[k] = want[k]

  if (delta.waiting) delta.waitingSince = { date: dateOf(now) }
  const fields = { ...have, ...delta }
  // The write already landed, became unnecessary, or a different human value
  // appeared. Invalidate the obsolete intent without enqueueing another write.
  if (progress?.onBoard && !delta.status && (manualDrift || (pendingProgress && progress.current === progress.desired))) {
    if (progress.current) fields.status = { optionName: progress.current }; else delete fields.status
  }
  const record = {
    ...tracked, ...signalsRecord(enrichment, now, tracked), hidden: item.source === 'automation' && automatedPolicyFor(cfg.repoPolicy, repoRec).hideInViews, state: item.state, merged: item.merged, draft: item.draft, source: item.source, lastEventAt: Math.max(tracked.lastEventAt ?? 0, ts),
    key: item.key, statusBy: manualDrift ? 'human' : delta.status ? 'ingest' : tracked.statusBy, fields,
  }
  if (!Object.keys(delta).length) return { action: 'noop', reason: 'unchanged', ops: [], record }
  const type = onBoard && tracked.phase === 'added' ? 'set_fields' : 'add_item'
  const reason = reopened ? 'reopened' : stateChanged ? 'state_changed' : draftChanged ? 'draft_changed' : 'field_changed'
  // add_item ממתין בתור: משלבים את השינוי באותה פעולה (supersedeKey זהה). planned = עדיין לא בלוח.
  const fieldsForOp = type === 'add_item' ? record.fields : delta
  return { action: 'update', reason, ops: [makeOp({ type, project, item, fields: fieldsForOp, reason })], record }
}

/** מספר צעדי הכתיבה (מוטציות) של op: הוספה (אם add_item) + שדה לכל ערך. */
export const opWriteCount = (op) => (op.type === 'add_item' ? 1 : 0) + Object.keys(op.fields).length
