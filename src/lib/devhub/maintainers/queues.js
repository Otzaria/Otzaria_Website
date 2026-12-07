/**
 * תור עבודה לכל מתחזק (מפרט הבעלים §36) — טהור. הקלט: רשומות אחריות (responsibility.js) ושורות WorkItem
 * (חוזה phase6/WORKITEM-CONTRACT.md) שכבר סוננו לפי מה שהצופה רשאי לראות. אין כאן קריאה מ-GitHub ואין שמירה.
 *
 * התור נגזר מ"המאגרים שבאחריותו":
 *   official   הצהרה רשמית (Owner / CODEOWNERS)
 *   estimated  הערכה מפעילות — מסומנת "לפי פעילות, לא רשמי" בכל פריט
 * הרשאה לבדה (Admin וכו') אינה יוצרת תור. שיוך לאחריות אינו מוציא issue מרשימת המשימות הפנויות (stillAvailableAsTask).
 */
import { ACTIVITY_LABEL, authorityOf } from './responsibility.js'

const FULL_ROLES = ['maintainer', 'domain-owner', 'backup']
export const SECTION_KEYS = Object.freeze(['triage', 'info', 'reviewMine', 'reviewUnassigned', 'ciFailing', 'blocked'])
export const SECTION_HE = Object.freeze({
  triage: 'לסיווג', info: 'להבהרה', reviewMine: 'סקירה שלי', reviewUnassigned: 'סקירה בלי סוקר', ciFailing: 'בדיקות נכשלו', blocked: 'חסומים',
})
const REVIEW_SECTIONS = new Set(['reviewMine', 'reviewUnassigned'])

const sameLogin = (a, b) => String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase()

/** @returns {'triage'|'info'|'reviewMine'|'reviewUnassigned'|'ciFailing'|'blocked'|null} */
export function sectionOf(item, login) {
  if (item.state !== 'open' || item.draft) return null
  if (item.blocked) return 'blocked'
  if (item.kind === 'pr') {
    if (item.ci === 'failing') return 'ciFailing'
    if (item.waitingOn === 'reviewer') {
      const requested = item.requestedReviewers ?? []
      if (requested.some((r) => sameLogin(r, login))) return 'reviewMine'
      return requested.length ? null : 'reviewUnassigned'
    }
    return null
  }
  if (item.status === 'ממתין למידע' || item.waitingOn === 'info') return 'info'
  if (item.status === 'ממתין לסיווג' || item.waitingOn === 'triage') return 'triage'
  return null
}

/** המאגרים והבסיס של האחריות של login: official > estimated; permissionOnly = הרשאה בלי אחריות */
function reposOf(login, responsibilities) {
  const mine = responsibilities.filter((r) => sameLogin(r.login, login))
  const out = []
  const permissionOnly = []
  for (const r of mine) {
    const a = authorityOf(r)
    if (a === 'official') out.push({ repo: r.repo, basis: 'official', roles: r.designations.map((d) => d.role) })
    else if (a === 'estimated') out.push({ repo: r.repo, basis: 'estimated', roles: ['maintainer'] })
    else if (a === 'permission-only') permissionOnly.push({ repo: r.repo, level: r.permission.level })
  }
  out.sort((a, b) => (a.basis === b.basis ? a.repo.localeCompare(b.repo) : a.basis === 'official' ? -1 : 1))
  return { repos: out, permissionOnly }
}

/**
 * @returns {{ login, repos, sections, entries, estimatedOnly, notice, empty, permissionOnlyRepos }}
 */
export function buildMaintainerQueue({ login, responsibilities, items }) {
  const { repos, permissionOnly } = reposOf(login, responsibilities)
  const sections = Object.fromEntries(SECTION_KEYS.map((k) => [k, []]))
  const base = { login, repos, sections, entries: [], estimatedOnly: false, notice: null, empty: null, permissionOnlyRepos: permissionOnly }
  if (!repos.length) return { ...base, empty: 'no-responsibility', notice: permissionOnly.length ? 'יש הרשאה במאגרים אבל לא הוצהרה אחריות: אין תור (הרשאה אינה אחריות)' : 'אין אחריות מתועדת: אין תור' }
  const byRepo = new Map(repos.map((r) => [r.repo, r]))
  for (const item of items) {
    const resp = byRepo.get(item.repo)
    if (!resp || item.state !== 'open' || item.draft) continue
    const fullAccess = resp.roles.some((r) => FULL_ROLES.includes(r))
    const entry = {
      repo: item.repo, number: item.number, key: item.key ?? `${item.repo}#${item.number}`, kind: item.kind, title: item.title, updatedAt: item.updatedAt,
      basis: resp.basis, basisLabel: resp.basis === 'estimated' ? ACTIVITY_LABEL : null,
      stillAvailableAsTask: item.kind === 'issue' && !(item.assignees ?? []).length,
    }
    base.entries.push(entry)
    const s = sectionOf(item, login)
    if (!s) continue
    if (!fullAccess && !REVIEW_SECTIONS.has(s)) continue // סוקר בלבד רואה רק סקירות
    sections[s].push({ ...entry, section: s })
  }
  for (const k of SECTION_KEYS) sections[k].sort((a, b) => String(a.updatedAt).localeCompare(String(b.updatedAt)) || a.number - b.number)
  const estimatedOnly = repos.every((r) => r.basis === 'estimated')
  return { ...base, estimatedOnly, notice: estimatedOnly ? `האחריות מוערכת בלבד (${ACTIVITY_LABEL}); עד ייצוא הרשאות והצהרה רשמית` : null }
}

/** שורת סיכום קצרה בעברית */
export function queueSummaryLine(q) {
  const official = q.repos.filter((r) => r.basis === 'official').length
  const est = q.repos.filter((r) => r.basis === 'estimated').length
  const repoPart = `${q.repos.length === 1 ? 'מאגר אחד' : `${q.repos.length} מאגרים`} (${official} רשמי, ${est} משוער — ${ACTIVITY_LABEL})`
  const parts = SECTION_KEYS.map((k) => `${SECTION_HE[k]} ${q.sections[k].length}`)
  return `${q.login}: ${repoPart} | ${parts.join(' | ')}`
}
