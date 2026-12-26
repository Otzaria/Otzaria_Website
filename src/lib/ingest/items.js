/**
 * נרמול issue / PR לרשומת קליטה אחת (IngestItem), מנתוני REST או מ-payload של webhook (אותו מבנה).
 *
 * זהות: nodeId של התוכן (I_... ל-issue, PR_... ל-PR), לעולם לא מספר בלבד. מספר הוא תצוגה, וייחודי רק בתוך מאגר:
 * `repoNodeId + number`. issue שמועבר בין מאגרים מקבל nodeId חדש.
 * פרטיות: הרשומה לא מכילה כותרת, גוף או טקסט תווית של אדם. הגוף משמש לסיווג מקור בלבד ונזרק, וכותרות מוצגות על ידי
 * GitHub עצמו (שדה Title של הלוח) לפי הרשאות הצופה.
 */
import { assertIdKind } from '../projects/projectConfig.js'
import { classifySource } from './source.js'

const ISO = (v) => (v ? new Date(v).toISOString() : null)

/** מזהה לתצוגה ולוג: `repo#123` (שם המאגר בלי הארגון). */
export const displayKey = (repoFullName, number) => `${String(repoFullName).split('/').pop()}#${number}`

/** רשומת מאגר מנורמלת מתוך אובייקט repository של REST/webhook. */
export function normalizeRepo(raw) {
  if (!raw || typeof raw !== 'object') throw new TypeError('normalizeRepo: חסר אובייקט מאגר')
  assertIdKind('repo', raw.node_id, 'repository.node_id')
  const fullName = raw.full_name ?? `${raw.owner?.login}/${raw.name}`
  return {
    nodeId: raw.node_id,
    id: raw.id ?? null,
    name: raw.name ?? String(fullName).split('/').pop(),
    fullName,
    ownerLogin: raw.owner?.login ?? String(fullName).split('/')[0],
    private: Boolean(raw.private),
    fork: Boolean(raw.fork),
    archived: Boolean(raw.archived),
    disabled: Boolean(raw.disabled),
    openIssuesCount: Number.isInteger(raw.open_issues_count) ? raw.open_issues_count : null,
    pushedAt: ISO(raw.pushed_at),
  }
}

/**
 * @param {'issue'|'pr'} kind
 * @param {object} raw issue (REST /issues בלי pull_request, או webhook issue) או pull request
 * @param {object} [repoRaw] אובייקט repository (ל-PR ברירת המחדל: base.repo)
 */
export function normalizeItem(kind, raw, repoRaw) {
  if (kind !== 'issue' && kind !== 'pr') throw new TypeError(`normalizeItem: סוג לא מוכר ${kind}`)
  if (!raw || typeof raw !== 'object') throw new TypeError('normalizeItem: חסר תוכן')
  assertIdKind(kind === 'issue' ? 'issue' : 'pullRequest', raw.node_id, `${kind}.node_id`)
  const repoSrc = repoRaw ?? raw.base?.repo
  if (!repoSrc) throw new TypeError('normalizeItem: חסר מאגר')
  const repo = normalizeRepo(repoSrc)
  const labels = (raw.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name)).filter(Boolean)
  const author = raw.user ? { login: raw.user.login ?? null, type: raw.user.type ?? null } : null
  const headRef = kind === 'pr' ? raw.head?.ref ?? null : null
  const headRepoNodeId = kind === 'pr' ? raw.head?.repo?.node_id ?? null : null
  const merged = kind === 'pr' && Boolean(raw.merged_at || raw.merged === true || raw.pull_request?.merged_at)
  const src = classifySource({ author, headRef: headRef ?? '', labels, body: raw.body ?? '' })
  return {
    kind,
    nodeId: raw.node_id,
    repoNodeId: repo.nodeId,
    repoFullName: repo.fullName,
    repoPrivate: repo.private,
    number: raw.number,
    key: displayKey(repo.fullName, raw.number),
    url: raw.html_url ?? null,
    state: raw.state === 'closed' ? 'closed' : 'open',
    stateReason: kind === 'issue' ? raw.state_reason ?? null : null,
    merged,
    draft: kind === 'pr' ? Boolean(raw.draft) : false,
    author,
    headRef,
    headRepoNodeId,
    // PR מכוון למאגר הארגון מתוך fork (חיצוני או של הארגון), או שמאגר המקור נמחק: לא משנה למדיניות הקליטה.
    isCrossRepository: kind === 'pr' ? headRepoNodeId !== repo.nodeId : false,
    labels,
    source: src.key,
    sourceReason: src.reason,
    createdAt: ISO(raw.created_at),
    updatedAt: ISO(raw.updated_at),
    closedAt: ISO(raw.closed_at ?? (merged ? raw.merged_at ?? raw.pull_request?.merged_at : null)),
  }
}

/** האם רשומת REST של /issues היא בעצם PR (GitHub מחזיר PRs גם ב-/issues). */
export const isPullRequestIssue = (raw) => Boolean(raw?.pull_request)

/** מפתח רשומת פריט בטבלת המצב: לוח + nodeId של התוכן. מזהים של לוחות שונים אינם מתערבבים. */
export const itemRecordId = (projectKey, nodeId) => `${projectKey}:${nodeId}`
