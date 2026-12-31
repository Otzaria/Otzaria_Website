/**
 * מיזוג שלבי הטעינה המדורגת של מרכז העבודה (טהור, בטוח ללקוח — בלי רשת). השרת מחזיר שלב ראשון (עמוד קטן לכל מאגר) ו-continuation;
 * הלקוח מבקש המשכים (loadHubMore) וממזג כאן. הכלל: הרשימה מוצגת כשלמה רק כשכל ההמשכים הסתיימו בהצלחה, ובכל מאגר מספר הפריטים
 * הייחודיים שנצברו אינו קטן מ-totalCount האחרון שדווח — אחרת partial עם סיבה בעברית (reasons.js), ואף פעם לא "שלמה".
 */
import { buildReasons } from './reasons.js'
import { attachLinkedPrState } from './linkedPrState.js'

/**
 * @typedef {{ items: Map<string, object>, repos: Map<string, object>, continuation: {repo:string, cursor:string, pages:number}[]|null,
 *   totals: Record<string, number>, ciDegraded: boolean, capped: boolean, moreFailed: boolean, ciWanted: Set<string>, ciDone: Set<string>,
 *   ci: Map<string, {key:string, ci:string, draft:boolean}> }} Progress
 */

/** @returns {Progress} */
export function startProgress(data) {
  return applyMore({ items: new Map(), repos: new Map(), continuation: null, totals: {}, ciDegraded: false, capped: false, moreFailed: false, ciWanted: new Set(), ciDone: new Set(), ci: new Map() }, data)
}

/**
 * מוסיף שלב (תשובת השרת) למצב. פריט שכבר קיים (לפי key) מוחלף בגרסה החדשה ושומר את מקומו.
 * @param {Progress} prev
 * @param {{ items: object[], repos: object[], continuation: object[]|null, totals?: Record<string,number>, ciDegraded?: boolean, capped?: boolean }} page
 * @returns {Progress}
 */
export function applyMore(prev, page) {
  const items = new Map(prev.items)
  for (const item of page.items || []) items.set(item.key, item)
  const repos = new Map(prev.repos)
  for (const info of page.repos || []) repos.set(info.repo, info)
  return {
    items,
    repos,
    continuation: page.continuation?.length ? page.continuation : null,
    totals: { ...prev.totals, ...(page.totals || {}) },
    ciDegraded: prev.ciDegraded || Boolean(page.ciDegraded),
    capped: prev.capped || Boolean(page.capped),
    moreFailed: false,
    ciWanted: new Set([...prev.ciWanted, ...(page.ciRepos || [])]),
    ciDone: prev.ciDone,
    ci: prev.ci,
  }
}

/** מאגרים שמצב ה-CI של ה-PR שלהם עוד לא התבקש (נמסרו ב-ciRepos של שלב כלשהו) */
export function pendingCi(progress) {
  return [...progress.ciWanted].filter((r) => !progress.ciDone.has(r))
}

/** תשובת מצב ה-CI למאגרים repos (fetchCiStates): מצטברת; degraded מסמן "לא ידוע" בלי לפגוע בשלמות */
export function applyCi(prev, ci, repos) {
  const map = new Map(prev.ci)
  for (const p of ci?.prs || []) map.set(p.key, p)
  return { ...prev, ci: map, ciDone: new Set([...prev.ciDone, ...repos]), ciDegraded: prev.ciDegraded || Boolean(ci?.degraded) }
}

/** בקשת ה-CI נכשלה: לא מנסים שוב, ה-CI "לא ידוע" */
export function failCi(prev, repos) {
  return { ...prev, ciDone: new Set([...prev.ciDone, ...repos]), ciDegraded: true }
}

/** בקשת ההמשך נכשלה (רשת / שרת): מפסיקים לנסות, והרשימה נשארת חלקית עם הסבר */
export function failMore(prev) {
  return { ...prev, continuation: null, moreFailed: true }
}

/**
 * התצוגה הנגזרת: פריטים, מאגרים (עם ספירה ייחודית), partial וסיבות.
 * @param {Progress} progress
 * @param {{ maxPages: number, maxItems: number }} limits
 */
export function summarize(progress, { maxPages, maxItems }) {
  const raw = [...progress.items.values()]
  const items = progress.ci.size ? attachLinkedPrState(raw, [...progress.ci.values()]) : raw
  const counts = new Map()
  for (const item of items) counts.set(item.repo, (counts.get(item.repo) || 0) + 1)
  const pending = progress.continuation?.length ?? 0
  const finished = pending === 0 && !progress.moreFailed && !progress.capped
  const repos = [...progress.repos.values()].map((info) => {
    const count = counts.get(info.repo) || 0
    const expected = progress.totals[info.repo]
    // פחות פריטים ייחודיים ממה ש-GitHub דיווח (פריט שזז בין עמודים, או נחתך) — לא מצהירים על שלמות
    const short = finished && info.ok && expected != null && count < expected
    return { ...info, count, truncated: info.truncated || short }
  })
  const { reasons, partial } = buildReasons({ repos, maxPages, maxItems, capped: progress.capped, ciDegraded: progress.ciDegraded, pending, moreFailed: progress.moreFailed, ciPending: pendingCi(progress).length })
  return { items, total: items.length, repos, partial, incomplete: partial, reasons, pending, continuation: progress.continuation, loading: pending > 0 }
}
