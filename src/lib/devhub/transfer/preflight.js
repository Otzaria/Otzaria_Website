/**
 * תצוגה מקדימה להעברת issue בין מאגרים בפעולת ה-Transfer הנייטיבית של GitHub (transferIssue) — טהור: מקבל עובדות שנאספו
 * (github.js → loadTransferFacts) ומחזיר מודל: חוסמים, אזהרות, מה נשמר ומה אובד, ו-snapshot לאימות אחרי הפעולה.
 *
 * מה ש-GitHub מבטיח ומה לא (לפי התיעוד; לא נבדק חי — זה בדיוק מה שהפיילוט מאמת):
 *  - תגובות נשארות; תווית נשמרת רק אם קיימת ביעד באותו שם (או אם נבקש createLabelsIfMissing — לא נבקש אוטומטית);
 *    milestone לא עובר; מטפל נשמר רק אם יש לו גישה ביעד; Issue Type הוא ברמת הארגון.
 *  - אי אפשר להעביר מ-private ל-public.
 *  - שיוך ל-Project: אין הבטחה מתועדת, ולכן הוא תמיד "לאימות אחרי ההעברה".
 */
import { createHash } from 'node:crypto'
import { permissionAtLeast } from '../../devhubActions/definitions.js'
import { stableStringify } from '../automation/idempotent.js'
import { evaluateTransferGate, isReportBearing } from './gate.js'

const REPORT_LABELS = ['from-app', 'auto-report']
const RECENT_MS = 10 * 60_000
const lc = (s) => String(s ?? '').toLowerCase()
const has = (list, x) => (list || []).some((y) => lc(y) === lc(x))

/**
 * @param {{
 *  source: { repo:string, number:number, nodeId?:string, title?:string, state:'open'|'closed', visibility:string, labels:string[], assignees:string[],
 *            milestone:string|null, issueType:string|null, projectItems:{projectNumber:number, status?:string|null, area?:string|null}[],
 *            linkedPrs:{key:string, state:string}[], reportLink:{reportId:string}|null, commentsCount?:number },
 *  target: { repo:string, found:boolean, archived:boolean, visibility:string, issuesEnabled:boolean, labels:string[], assignableLogins:string[], issueTypes:string[], milestones:string[] },
 *  viewer: { login?:string, sourcePermission:string|null, targetPermission:string|null },
 *  history?: { repo:string|null, number:number|null, movedAt?:string }[],  (repo:null — מאגר שהצופה לא רשאי לראות)
 *  env?: object, now?: number, pilotEvidence?: { ok: boolean }|null,
 * }} input
 */
export function buildTransferPreview({ source, target, viewer, history = [], env = process.env, now = Date.now(), pilotEvidence = null }) {
  const blockers = []
  const warnings = []
  const block = (code, he) => blockers.push({ code, he })
  const warn = (code, he) => warnings.push({ code, he })

  if (!target?.found) block('target_missing', 'מאגר היעד לא נמצא (או שאין גישה אליו).')
  if (target?.found && target.archived) block('target_archived', 'מאגר היעד בארכיון — אי אפשר להעביר אליו.')
  if (target?.found && !target.issuesEnabled) block('issues_disabled', 'ב-Issues של מאגר היעד כבויים. מפעילים אותם בהגדרות המאגר לפני ההעברה.')
  if (lc(source.repo) === lc(target?.repo)) block('same_repo', 'מאגר היעד זהה למאגר המקור.')
  if (!permissionAtLeast(viewer?.sourcePermission, 'write')) block('source_permission', 'לחשבון ה-GitHub המקושר אין הרשאת כתיבה במאגר המקור.')
  if (target?.found && !permissionAtLeast(viewer?.targetPermission, 'write')) block('target_permission', 'לחשבון ה-GitHub המקושר אין הרשאת כתיבה במאגר היעד.')
  if (source.visibility === 'private' && target?.visibility === 'public') block('private_to_public', 'GitHub אינו מאפשר להעביר issue ממאגר פרטי למאגר ציבורי.')
  if (source.visibility === 'public' && target?.visibility && target.visibility !== 'public') warn('public_to_private', 'היעד אינו ציבורי: התוכן יראה רק למי שיש לו גישה ליעד, והמדווח הציבורי לא יוכל לעקוב אחריו.')

  // שער #322
  const reportBearing = isReportBearing({ labels: source.labels, reportLink: source.reportLink })
  const gate = evaluateTransferGate({ issue: { labels: source.labels, reportLink: source.reportLink }, sourceRepo: source.repo, targetRepo: target?.repo, env, pilotEvidence })
  for (const b of gate.blockers) block(b.code, b.he)

  // העברות קודמות
  const last = history.at(-1)
  if (history.length) {
    warn('repeated_transfer', `ה-issue כבר הועבר ${history.length === 1 ? 'פעם אחת' : `${history.length} פעמים`}${history[0].repo ? ` (המיקום הראשון: ${history[0].repo}#${history[0].number})` : ''}.`)
    if (history.some((h) => h.repo && lc(h.repo) === lc(target?.repo))) warn('returns_to_previous', `היעד ${target.repo} הוא מאגר שבו ה-issue כבר היה. ייווצר מספר חדש, והמספר הישן לא יחזור.`)
    const recent = last?.movedAt && now - Date.parse(last.movedAt) < RECENT_MS
    if (recent) {
      const he = 'ההעברה הקודמת הייתה לפני פחות מ-10 דקות. כדאי להמתין עד שהאירוע שלה נקלט באתר.'
      if (reportBearing) block('recent_transfer', he)
      else warn('recent_transfer', he)
    }
  }

  // תוויות, מטפלים, milestone, סוג
  const targetLabels = target?.labels || []
  const keepLabels = (source.labels || []).filter((l) => has(targetLabels, l))
  const lostLabels = (source.labels || []).filter((l) => !has(targetLabels, l))
  const reportLabelsLost = lostLabels.filter((l) => REPORT_LABELS.includes(lc(l)))
  if (reportLabelsLost.length) warn('report_labels_missing', `התוויות ${reportLabelsLost.join(', ')} לא קיימות ביעד ולכן יאבדו; בלעדיהן המערכת לא תזהה את ה-issue כדיווח. יוצרים אותן ביעד קודם.`)
  const keepAssignees = (source.assignees || []).filter((a) => has(target?.assignableLogins, a))
  const lostAssignees = (source.assignees || []).filter((a) => !has(target?.assignableLogins, a))
  const milestoneKept = false
  if (source.milestone) warn('milestone_lost', `ה-milestone "${source.milestone}" לא עובר למאגר אחר. יש לקבוע גרסת יעד ביעד אחרי ההעברה.`)
  if (lostLabels.length && !reportLabelsLost.length) warn('labels_lost', `תוויות שלא יישמרו (לא קיימות ביעד): ${lostLabels.join(', ')}.`)
  if (lostAssignees.length) warn('assignees_lost', `מטפלים ללא גישה ליעד לא יישמרו: ${lostAssignees.join(', ')}.`)
  const typeKept = !source.issueType || has(target?.issueTypes, source.issueType)
  if (!typeKept) warn('issue_type_lost', `סוג ה-issue "${source.issueType}" לא קיים ביעד ולא יישמר.`)

  // Project, PRs, סגור
  const projects = (source.projectItems || []).map((p) => ({ number: p.projectNumber, status: p.status ?? null, area: p.area ?? null }))
  if (projects.length) warn('project_unverified', 'שיוך ה-issue ל-Project: GitHub אינו מבטיח אותו בהעברה. אחרי ההעברה בודקים שהפריט נשאר פעם אחת, עם אותו Status ותחום.')
  const openPrs = (source.linkedPrs || []).filter((p) => p.state === 'open').map((p) => p.key)
  if (openPrs.length) warn('open_linked_prs', `יש PR פתוח מקושר (${openPrs.join(', ')}): מילת סגירה ב-PR לא תסגור issue שעבר למאגר אחר.`)
  if (source.state === 'closed') warn('closed_issue', 'ה-issue סגור. הוא יועבר סגור, ובדיווח מהתוכנה לא יישלח מייל נוסף.')

  const reports = {
    linked: Boolean(source.reportLink?.reportId) || reportBearing,
    reportId: source.reportLink?.reportId ?? null,
    mode: gate.mode,
    note: reportBearing ? 'הדיווח נשאר מקושר דרך reportId היציב. הכתובת והמספר ב-GitHub מתעדכנים והמיקום הקודם נשמר בהיסטוריה.' : null,
  }

  const lines = [
    `מקור: ${source.repo}#${source.number}`,
    `יעד: ${target?.repo ?? '—'}`,
    `הרשאות: במקור ${viewer?.sourcePermission || 'אין'}, ביעד ${viewer?.targetPermission || 'אין'}`,
    `Issues ביעד: ${target?.issuesEnabled ? 'מופעלים' : 'כבויים'}`,
    `נראות: ${source.visibility} ← ${target?.visibility ?? '?'}`,
    `תוויות שיישמרו: ${keepLabels.length ? keepLabels.join(', ') : 'אין'}${lostLabels.length ? ` | יאבדו: ${lostLabels.join(', ')}` : ''}`,
    `מטפלים שיישמרו: ${keepAssignees.length ? keepAssignees.join(', ') : 'אין'}${lostAssignees.length ? ` | יאבדו: ${lostAssignees.join(', ')}` : ''}`,
    `Milestone: ${source.milestone ? `"${source.milestone}" לא יישמר` : 'אין'}`,
    `Project: ${projects.length ? projects.map((p) => `#${p.number}${p.status ? ` (${p.status})` : ''}`).join(', ') + ' — לאימות אחרי ההעברה' : 'אין שיוך'}`,
    `דיווח מהתוכנה: ${reports.linked ? `כן${reports.reportId ? `, מזהה הדיווח ${reports.reportId}` : ''} — ${reports.note}` : 'אין'}`,
    `PR מקושרים: ${openPrs.length ? `${openPrs.length} פתוחים` : 'אין פתוחים'}`,
  ]

  const expected = {
    targetRepo: target?.repo ?? null,
    keepLabels,
    keepAssignees,
    projectNumbers: projects.map((p) => p.number),
    projectStatuses: Object.fromEntries(projects.map((p) => [p.number, p.status])),
    commentsCount: source.commentsCount ?? null,
  }
  const snapshot = {
    sourceRepo: source.repo, sourceNumber: source.number, sourceNodeId: source.nodeId ?? null,
    reportId: reports.reportId, historyLength: history.length, expected, projectItems: projects,
  }
  const digest = createHash('sha256').update(stableStringify({
    s: [source.repo, source.number, source.state, source.labels, source.assignees, source.milestone, source.issueType, projects, openPrs],
    t: [target?.repo, target?.found, target?.archived, target?.issuesEnabled, target?.visibility],
    v: [viewer?.sourcePermission, viewer?.targetPermission],
  })).digest('hex')

  return {
    canProceed: blockers.length === 0,
    from: `${source.repo}#${source.number}`,
    to: target?.repo ?? null,
    blockers, warnings, lines, digest, snapshot,
    gate: { mode: gate.mode },
    permissions: { source: viewer?.sourcePermission ?? null, target: viewer?.targetPermission ?? null },
    visibility: { source: source.visibility, target: target?.visibility ?? null },
    labels: { keep: keepLabels, lost: lostLabels },
    assignees: { keep: keepAssignees, lost: lostAssignees },
    milestone: { name: source.milestone ?? null, kept: milestoneKept },
    issueType: { name: source.issueType ?? null, kept: typeKept },
    projects,
    reports,
    linkedPrs: { open: openPrs, total: (source.linkedPrs || []).length },
    history: { count: history.length },
  }
}
