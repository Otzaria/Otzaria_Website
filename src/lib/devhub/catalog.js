/**
 * קטלוג המאגרים ומילון המונחים של אזור המפתחים — סינון, מיון וספירות. טהור, משמש בצד הלקוח.
 * הנתונים עצמם ב-src/data/developers/*.json (הצעות מסקר הארגון — לא מאושרות).
 */
import { matches, compareHe } from './heNormalize.js'

/**
 * התווית של כל אחריות שמוסקת מפעילות ב-GitHub (מי מיזג / סקר לאחרונה) — עד שתתפרסם טבלת ההרשאות הרשמית
 * (OA-02), מתחזק משוער לעולם אינו מוצג כרשמי.
 */
export const INFERRED_LABEL = 'לפי פעילות, לא רשמי'

export const REPO_SORTS = Object.freeze([
  { value: 'name', label: 'שם בעברית' },
  { value: 'repo', label: 'שם המאגר ב-GitHub' },
  { value: 'newcomer', label: 'מתאים למתחילים קודם' },
])

const FORK_KIND = 'Fork'

/** שם התצוגה: השם המוצע בעברית, ובלעדיו שם המאגר */
export const repoDisplayName = (r) => r.heName || r.repo

/** כל הטקסט שהחיפוש עובר עליו */
export function repoSearchText(r) {
  return [r.repo, r.heName, r.heDescription, r.technology, r.area, r.kind, ...(r.maintainersUnconfirmed || [])].filter(Boolean).join(' ')
}

/**
 * @param {Array<object>} repos
 * @param {{q?:string, area?:string|null, technology?:string|null, newcomer?:boolean, includeForks?:boolean}} f
 */
export function filterRepos(repos, { q = '', area = null, technology = null, newcomer = false, includeForks = false } = {}) {
  return repos.filter((r) =>
    (includeForks || r.kind !== FORK_KIND)
    && (!area || r.area === area)
    && (!technology || r.technology === technology)
    && (!newcomer || r.newcomerFit)
    && matches(repoSearchText(r), q))
}

export function sortRepos(repos, sort = 'name') {
  const byName = (a, b) => compareHe(repoDisplayName(a), repoDisplayName(b)) || a.repo.localeCompare(b.repo)
  const cmp = {
    repo: (a, b) => a.repo.localeCompare(b.repo, 'en', { sensitivity: 'base' }),
    newcomer: (a, b) => Number(b.newcomerFit) - Number(a.newcomerFit) || byName(a, b),
    name: byName,
  }[sort] || byName
  return [...repos].sort(cmp)
}

/** אפשרויות לבורר (SelectMenu) עם מונה, בלי ערכים ריקים, ממוינות בעברית */
export function facetOptions(items, key) {
  const counts = new Map()
  for (const it of items) {
    const v = it[key]
    if (v) counts.set(v, (counts.get(v) || 0) + 1)
  }
  return [...counts].map(([value, count]) => ({ value, label: value, count })).sort((a, b) => compareHe(a.label, b.label))
}

// ===== מילון המונחים =====

export function termSearchText(t) {
  return [t.en, t.he, t.explanation, t.usage].filter(Boolean).join(' ')
}

/** @param {{q?:string, group?:string|null}} f */
export function filterTerms(terms, { q = '', group = null } = {}) {
  return terms.filter((t) => (!group || t.group === group) && matches(termSearchText(t), q))
}

/** הקבוצות לפי סדר הופעתן בנתונים, עם מונה */
export function termGroups(terms) {
  const groups = new Map()
  for (const t of terms) {
    const g = groups.get(t.group) || { value: t.group, label: t.groupHe, count: 0 }
    g.count += 1
    groups.set(t.group, g)
  }
  return [...groups.values()]
}

/** קישור לתווית ב-GitHub (רשימת ה-issues הפתוחים עם התווית) במאגר נתון */
export function labelSearchUrl(label, repo = 'otzaria') {
  const q = `is:open label:"${label}"`
  return `https://github.com/Otzaria/${encodeURIComponent(repo)}/issues?q=${encodeURIComponent(q)}`
}

// ===== אינדקסים לדפים שמציגים נתוני GitHub =====

/** repo → השם המוצע בעברית (רק מאגרים שיש להם) */
export function repoHebrewNames(repos) {
  return Object.fromEntries(repos.filter((r) => r.heName).map((r) => [r.repo, r.heName]))
}

/** repo → המתחזקים המשוערים (לא מאושרים) */
export function maintainersByRepo(repos) {
  return Object.fromEntries(repos.filter((r) => r.maintainersUnconfirmed?.length).map((r) => [r.repo, r.maintainersUnconfirmed]))
}

/** repo → התחום המוצע של המאגר (לסינון "תחום" כשה-issue אינו בלוח העבודה) */
export function repoAreas(repos) {
  return Object.fromEntries(repos.filter((r) => r.area).map((r) => [r.repo, r.area]))
}
