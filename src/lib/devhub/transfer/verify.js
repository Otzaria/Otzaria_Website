/**
 * אימות אחרי העברת issue (נייטיבית) — טהור: משווה את המצב לפני (snapshot מהתצוגה המקדימה + מצב הדיווח) למצב אחרי
 * (נקרא מ-GitHub ומהאתר) ומחזיר רשימת בדיקות. נתון שלא סופק הוא "לא ידוע", לא "עבר": ok דורש אפס כשלים ואפס "לא ידוע".
 * הנתונים כאן הם מזהים, מספרים וספירות בלבד — בלי כתובות מייל או תוכן של מדווחים.
 */
const lc = (s) => String(s ?? '').toLowerCase()
const has = (list, x) => (list || []).some((y) => lc(y) === lc(x))
const sameLoc = (a, b) => Boolean(a && b) && lc(a.repo) === lc(b.repo) && a.number === b.number

const PASS = 'pass'
const FAIL = 'fail'
const UNKNOWN = 'unknown'
const SKIPPED = 'skipped'

/**
 * @param {{
 *  expected: { targetRepo: string, keepLabels?: string[], keepAssignees?: string[], projectNumbers?: number[], projectStatuses?: Record<string, string|null>, commentsCount?: number|null },
 *  before: { repo: string, number: number, nodeId?: string|null, commentsCount?: number|null, report?: { reportId: string, historyLength: number, filesCount: number, contactLogCount: number, contentHash?: string|null, status: string }|null },
 *  after: { issue: { repo:string, number:number, nodeId?:string|null, state:string, labels:string[], assignees:string[], commentsCount?:number, projectItems:{projectNumber:number, status?:string|null}[] }|null,
 *           oldUrlRedirectsTo?: {repo:string, number:number}|null,
 *           report?: { reportId:string, repo:string, number:number, nodeId?:string|null, history:{repo:string, number:number}[], filesCount:number, contactLogCount:number, contentHash?:string|null, status:string }|null,
 *           notifications?: { reportId:string, kind:string, at?:string }[],
 *           bystander?: { reportId:string, status:string, contactLogCount:number, expectedContactLogCount:number }|null },
 * }} input
 */
export function verifyTransferOutcome({ expected, before, after }) {
  const checks = []
  const add = (id, he, status, detail = '') => checks.push({ id, he, status, detail })
  const issue = after?.issue ?? null
  const hasReport = Boolean(before?.report)

  // 1. מיקום חדש
  if (!issue) add('location', 'מיקום חדש', FAIL, 'ה-issue לא נמצא במיקום החדש.')
  else if (lc(issue.repo) !== lc(expected.targetRepo)) add('location', 'מיקום חדש', FAIL, `ה-issue נמצא ב-${issue.repo} ולא ב-${expected.targetRepo}.`)
  else add('location', 'מיקום חדש', PASS, `${issue.repo}#${issue.number}`)

  // 2. מזהים
  if (!issue) add('identifiers', 'עדכון מזהים', UNKNOWN, 'אין issue לבדיקה.')
  else {
    const changed = before.nodeId && issue.nodeId && before.nodeId !== issue.nodeId
    const numberChanged = issue.number !== before.number
    add('identifiers', 'עדכון מזהים', PASS, `מספר ${before.number} ← ${issue.number}${numberChanged ? '' : ' (נשאר אותו מספר)'}; מזהה הצומת ${changed ? 'השתנה — נרשם בהיסטוריה' : 'לא השתנה'}.`)
  }

  // 3. הפניה מהכתובת הישנה
  if (after?.oldUrlRedirectsTo === undefined) add('old_url_redirect', 'הכתובת הישנה מפנה למקום החדש', UNKNOWN, 'לא נבדקה.')
  else if (issue && sameLoc(after.oldUrlRedirectsTo, issue)) add('old_url_redirect', 'הכתובת הישנה מפנה למקום החדש', PASS)
  else add('old_url_redirect', 'הכתובת הישנה מפנה למקום החדש', FAIL, after.oldUrlRedirectsTo ? `מפנה ל-${after.oldUrlRedirectsTo.repo}#${after.oldUrlRedirectsTo.number}.` : 'הכתובת הישנה לא מפנה.')

  // 4. קישור הדיווח (reportId יציב)
  const rep = after?.report
  if (!hasReport) add('report_link', 'קישור הדיווח נשמר', SKIPPED, 'ל-issue אין דיווח.')
  else if (!rep) add('report_link', 'קישור הדיווח נשמר', UNKNOWN, 'מצב הדיווח אחרי ההעברה לא נקרא.')
  else {
    const problems = []
    if (rep.reportId !== before.report.reportId) problems.push('מזהה הדיווח השתנה')
    if (!issue || !sameLoc({ repo: rep.repo, number: rep.number }, issue)) problems.push(`הדיווח מצביע על ${rep.repo}#${rep.number} ולא על המיקום החדש`)
    const added = (rep.history?.length ?? 0) - (before.report.historyLength ?? 0)
    if (added !== 1) problems.push(`נוספו ${added} רשומות להיסטוריית המיקומים (צפוי: אחת)`)
    else if (!sameLoc(rep.history.at(-1), before)) problems.push('הרשומה האחרונה בהיסטוריה אינה המיקום הקודם')
    add('report_link', 'קישור הדיווח נשמר', problems.length ? FAIL : PASS, problems.join('; '))
  }

  // 5. לוגים, צרופות, יומן פניות
  if (!hasReport) add('logs_preserved', 'לוגים, צרופות ויומן פניות נשמרו', SKIPPED, 'ל-issue אין דיווח.')
  else if (!rep) add('logs_preserved', 'לוגים, צרופות ויומן פניות נשמרו', UNKNOWN, 'מצב הדיווח אחרי ההעברה לא נקרא.')
  else {
    const problems = []
    if (rep.filesCount < before.report.filesCount) problems.push(`צרופות: ${before.report.filesCount} ← ${rep.filesCount}`)
    if (rep.contactLogCount < before.report.contactLogCount) problems.push(`יומן פניות: ${before.report.contactLogCount} ← ${rep.contactLogCount}`)
    if ((before.report.contentHash ?? null) !== (rep.contentHash ?? null)) problems.push('חתימת התוכן (contentHash) השתנתה')
    add('logs_preserved', 'לוגים, צרופות ויומן פניות נשמרו', problems.length ? FAIL : PASS, problems.join('; '))
  }

  // 6. Project
  const wantProjects = expected.projectNumbers || []
  if (!wantProjects.length) add('project', 'ה-issue מופיע ב-Project הנכון', SKIPPED, 'לא היה שיוך ל-Project.')
  else if (!issue) add('project', 'ה-issue מופיע ב-Project הנכון', UNKNOWN, 'אין issue לבדיקה.')
  else {
    const problems = []
    for (const n of wantProjects) {
      const items = (issue.projectItems || []).filter((p) => p.projectNumber === n)
      if (items.length === 0) problems.push(`Project #${n}: הפריט חסר`)
      else if (items.length > 1) problems.push(`Project #${n}: ${items.length} פריטים לאותו issue`)
      else if (expected.projectStatuses && n in expected.projectStatuses && (expected.projectStatuses[n] ?? null) !== (items[0].status ?? null)) problems.push(`Project #${n}: Status ${expected.projectStatuses[n] ?? '—'} ← ${items[0].status ?? '—'}`)
    }
    const extra = (issue.projectItems || []).map((p) => p.projectNumber).filter((n) => !wantProjects.includes(n))
    if (extra.length) problems.push(`שיוך ל-Project שלא היה קודם: ${[...new Set(extra)].map((n) => `#${n}`).join(', ')}`)
    add('project', 'ה-issue מופיע ב-Project הנכון', problems.length ? FAIL : PASS, problems.join('; '))
  }

  // 7. שלא נשלחה הודעה שגויה
  if (!hasReport) add('no_wrong_notification', 'לא נשלחה הודעה שגויה', SKIPPED, 'ל-issue אין דיווח.')
  else if (after?.notifications === undefined || after?.bystander === undefined) add('no_wrong_notification', 'לא נשלחה הודעה שגויה', UNKNOWN, 'יומן ההודעות או מצב הדיווח הזר לא נקראו.')
  else {
    const problems = []
    for (const n of after.notifications) {
      if (n.reportId !== before.report.reportId) problems.push(`הודעת ${n.kind} נשלחה לדיווח אחר (${n.reportId})`)
      else if (n.kind === 'closure' && issue?.state !== 'closed') problems.push('נשלח מייל סגירה למדווח כש-issue לא סגור')
    }
    const b = after.bystander
    if (b) {
      if (b.status !== 'open') problems.push(`דיווח זר (${b.reportId}) באותו מספר במאגר הישן שונה ל-${b.status}`)
      if (b.contactLogCount !== b.expectedContactLogCount) problems.push(`יומן הפניות של הדיווח הזר השתנה (${b.expectedContactLogCount} ← ${b.contactLogCount})`)
    }
    add('no_wrong_notification', 'לא נשלחה הודעה שגויה', problems.length ? FAIL : PASS, problems.join('; '))
  }

  // 8. תוויות ומטפלים שהתצוגה הבטיחה
  if (!issue) add('labels_assignees', 'תוויות ומטפלים שהובטחו נשמרו', UNKNOWN, 'אין issue לבדיקה.')
  else {
    const missL = (expected.keepLabels || []).filter((l) => !has(issue.labels, l))
    const missA = (expected.keepAssignees || []).filter((a) => !has(issue.assignees, a))
    const problems = [missL.length ? `תוויות חסרות: ${missL.join(', ')}` : '', missA.length ? `מטפלים חסרים: ${missA.join(', ')}` : ''].filter(Boolean)
    add('labels_assignees', 'תוויות ומטפלים שהובטחו נשמרו', problems.length ? FAIL : PASS, problems.join('; '))
  }

  // 9. תגובות
  const wantComments = expected.commentsCount ?? before?.commentsCount ?? null
  if (wantComments == null || issue?.commentsCount == null) add('comments', 'התגובות נשמרו', UNKNOWN, 'מספר התגובות לא ידוע.')
  else add('comments', 'התגובות נשמרו', issue.commentsCount >= wantComments ? PASS : FAIL, issue.commentsCount >= wantComments ? '' : `תגובות: ${wantComments} ← ${issue.commentsCount}`)

  const failures = checks.filter((c) => c.status === FAIL).length
  const unknown = checks.filter((c) => c.status === UNKNOWN).length
  return { ok: failures === 0 && unknown === 0, failures, unknown, checks }
}
