/**
 * סיבות החלקיות של רשימת מרכז העבודה (טהור, בטוח ללקוח): נגזרות מסיכום המאגרים, כך שהשרת (fetch.js) והלקוח (progressive.js,
 * אחרי מיזוג עמודי המשך) מפיקים בדיוק אותן הודעות. כל קיצוץ — מאגר שנכשל, מגבלת קצב, תקרת עמודים, תקרת פריטים, טעינה
 * שעדיין נמשכת — מדליק partial עם הסבר בעברית; אין שקט.
 */
import { describeGithubError } from '../githubErrors.js'

export const PAGE_SIZE = 100
const list = (names) => names.join(', ')

/**
 * @param {{ repos: {repo:string, ok:boolean, count:number, truncated:boolean, failKind?:string, resetAt?:number|null}[],
 *   maxPages: number, maxItems: number, capped?: boolean, ciDegraded?: boolean, pending?: number, moreFailed?: boolean, ciPending?: number }} input
 * @returns {{ reasons: {code:string, he:string, affectsCompleteness:boolean}[], partial: boolean }}
 */
export function buildReasons({ repos, maxPages, maxItems, capped = false, ciDegraded = false, pending = 0, moreFailed = false, ciPending = 0 }) {
  const reasons = []
  const failed = repos.filter((r) => !r.ok).map((r) => r.repo)
  const limited = repos.find((r) => !r.ok && r.failKind === 'rate-limit')
  const truncatedRepos = repos.filter((r) => r.ok && r.truncated).map((r) => r.repo)
  if (failed.length) reasons.push({ code: 'repo-failed', affectsCompleteness: true, he: `לא הצלחנו לטעון ${failed.length === 1 ? 'מאגר אחד' : `${failed.length} מאגרים`} (${list(failed)}), ולכן הרשימה חלקית.` })
  if (limited) {
    const info = describeGithubError({ kind: 'rate-limit', resetAt: limited.resetAt ?? null })
    reasons.push({ code: 'rate-limit', affectsCompleteness: true, he: `${info.title}. ${info.description}` })
  }
  if (truncatedRepos.length && !capped) {
    reasons.push({ code: 'truncated', affectsCompleteness: true, he: `${truncatedRepos.length === 1 ? 'במאגר' : 'במאגרים'} ${list(truncatedRepos)} יש יותר פריטים ממה שנטען (עד ${maxPages * PAGE_SIZE} פריטים למאגר), ולכן הרשימה חלקית.` })
  }
  if (capped) reasons.push({ code: 'max-items', affectsCompleteness: true, he: `נטענו ${maxItems} פריטים לכל היותר, ולכן הרשימה חלקית. צמצמו את בחירת המאגרים או את המסננים.` })
  if (moreFailed) reasons.push({ code: 'more-failed', affectsCompleteness: true, he: 'הטעינה ברקע של שאר הפריטים נכשלה, ולכן הרשימה חלקית. רעננו את הדף כדי לנסות שוב.' })
  else if (pending > 0) reasons.push({ code: 'loading-more', affectsCompleteness: true, he: `עדיין נטענים פריטים נוספים ${pending === 1 ? 'ממאגר אחד' : `מ-${pending} מאגרים`}, ולכן הרשימה חלקית בינתיים.` })
  if (ciPending > 0 && !ciDegraded) reasons.push({ code: 'ci-pending', affectsCompleteness: false, he: 'מצב הבדיקות (CI) של PR מקושרים עדיין נטען, ובינתיים מוצג כ"לא ידוע".' })
  if (ciDegraded) reasons.push({ code: 'ci-unavailable', affectsCompleteness: false, he: 'מצב הבדיקות של חלק מה-PR המקושרים לא נטען, והוא מוצג כ"לא ידוע".' })
  return { reasons, partial: reasons.some((r) => r.affectsCompleteness) }
}
