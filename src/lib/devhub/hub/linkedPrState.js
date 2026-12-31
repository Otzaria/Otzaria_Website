/**
 * "ממתין ל-" של issue ומצב ה-CI של ה-PR המקושרים. טהור ומותר בדפדפן: useProgressiveHub מריץ את זה בצד הלקוח, ולכן זה נפרד
 * מ-workItems.js, שקורא דרך issueMeta.js את תצורת הלוחות של השרת.
 */
/** "הבא בתור": על מי מחכה issue — היוריסטיקה מתועדת, לא עובדה רשמית */
export function deriveIssueWaitingOn(issue) {
  if (issue.state === 'closed') return 'none'
  if (issue.status === 'ממתין לסיווג') return 'triage'
  if (issue.status === 'ממתין למידע') return 'info'
  if (issue.status === 'מוזג – טרם שוחרר') return 'release'
  const open = (issue.linkedPrs || []).filter((p) => p.state === 'open' && !p.merged)
  if (open.length) {
    if (open.some((p) => p.draft || p.ci === 'failing')) return 'author'
    if (open.some((p) => p.ci === 'pending')) return 'ci'
    return 'reviewer'
  }
  if (issue.status === 'בסקירה') return 'reviewer'
  return issue.assignees?.length ? 'none' : 'maintainer'
}

/**
 * מצב ה-CI של PR מקושר לכל issue, מתוך ה-PR שנטענו (אחרת "לא ידוע"), וחישוב מחדש של "ממתין ל-". לא משנה את הקלט.
 * @param {object[]} issues  WorkItem של issue
 * @param {object[]} prs  WorkItem של PR
 */
export function attachLinkedPrState(issues, prs) {
  const byKey = new Map(prs.map((p) => [p.key, p]))
  return issues.map((issue) => {
    if (!issue.linkedPrs.length) return issue
    const linkedPrs = issue.linkedPrs.map((l) => {
      const pr = byKey.get(l.key)
      return pr ? { ...l, ci: pr.ci, draft: pr.draft } : l
    })
    const next = { ...issue, linkedPrs }
    return { ...next, waitingOn: deriveIssueWaitingOn(next) }
  })
}
