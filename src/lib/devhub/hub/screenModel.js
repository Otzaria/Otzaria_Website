/**
 * צינור המסך בצד הלקוח, משותף ל-issues ול-PR (§24: "הפילטר צריך לחול באופן עקבי על Issues ו-PRs"): בחירת מאגרים →
 * סיכומי אפשרויות → מסננים → מיון. טהור. אין כאן חישוב הרשאות: מה שלא נמצא במתארים (שנבנו בשרת מהנראה לצופה) לא קיים
 * בבחירה, ולכן גם פריט ממאגר כזה לעולם אינו מוצג (הגנה בעומק, גם אם הגיע בטעות).
 */
import { applyFilters, filterFacets } from './filters.js'
import { resolveScope } from './repoScope.js'
import { sortWorkItems } from './sorting.js'

/**
 * @param {{ items: object[], descriptors: object[], state: { scope: object, filters: object, sort: object[] },
 *   prefs: { groups: object[], favorites: string[] }, viewerLogin: string|null, predicate?: ((item: object) => boolean)|null }} input
 * predicate — תנאי נוסף על השורות (לשוניות "שלי"): חל לפני האפשרויות והמסננים, כך שגם הם משקפים את הלשונית.
 */
export function buildScreenModel({ items, descriptors, state, prefs, viewerLogin, predicate = null }) {
  const { repos } = resolveScope(state.scope, { descriptors, groups: prefs.groups, favorites: prefs.favorites, viewerLogin })
  const inScopeRepos = new Set(repos.map((r) => r.toLowerCase()))
  const known = new Set(descriptors.map((d) => d.repo.toLowerCase()))
  const inScope = items.filter((i) => known.has(String(i.repo).toLowerCase()) && inScopeRepos.has(String(i.repo).toLowerCase()) && (!predicate || predicate(i)))
  const filtered = applyFilters(inScope, state.filters, { viewerLogin })
  // הדירוג של גרסאות מחושב על כל מה שנטען, כדי שבחירה או סינון לא ישנו את הסדר היחסי
  const rows = sortWorkItems(filtered, state.sort, { universe: items })
  return { scopeRepos: repos, inScope, rows, facets: filterFacets(inScope), counts: { total: inScope.length, shown: rows.length } }
}
