import { cx } from '@/components/ui/cx'
import { FOCUS_RING } from '@/components/ui/focusRing'
import ExternalLink from '@/components/developers/ExternalLink'
import RepoName from '@/components/developers/RepoName'

const REASONS = [
  { id: 'fork', test: (d) => d.fork, he: 'מאגרי Fork: עותקים של פרויקטים חיצוניים, ולכן הפריטים שלהם אינם נטענים כאן.' },
  { id: 'archived', test: (d) => d.archived, he: 'מאגרים ארכיוניים: נטענים רק כשמסומן "כולל מאגרים ארכיוניים" בבחירת המאגרים.' },
  { id: 'other', test: () => true, he: 'לא נטענו בטעינה הזו. רעננו את הדף כדי לנסות שוב.' },
]

/** המאגרים שבבחירה ושאינם בטעינה (מאגר שנכשל כן בטעינה, ok=false, ומדווח ב-PartialNotice). רק ממתארים שהצופה רשאי לראות */
export function unscannedRepos(scopeRepos, descriptors, loadedRepos) {
  const loaded = new Set(loadedRepos.map((r) => r.repo.toLowerCase()))
  const scope = new Set(scopeRepos.map((r) => r.toLowerCase()))
  return descriptors.filter((d) => scope.has(d.repo.toLowerCase()) && !loaded.has(d.repo.toLowerCase()))
}

/**
 * דוח "מאגר לא נסרק": בלי זה בחירה של מאגר Fork נראית כמו מאגר בלי איסויים, והמספר בבורר ("79 מאגרים") אינו מתאים למספר שנטען.
 * סגור כברירת מחדל; open — כשאין בבחירה אף מאגר שנסרק. מאגר מוצג תחת הסיבה הראשונה שמתאימה לו, עם קישור לרשימה שלו ב-GitHub.
 * @param {{ repos: object[], kind: 'issues'|'prs', open?: boolean }} props
 */
export default function UnscannedRepos({ repos, kind, open = false }) {
  if (!repos.length) return null
  const groups = REASONS.map((r) => ({ ...r, repos: repos.filter((d) => REASONS.find((x) => x.test(d)).id === r.id) })).filter((g) => g.repos.length)
  return (
    <details open={open} className="text-body-sm text-on-surface-variant">
      <summary className={cx('w-fit cursor-pointer rounded text-label-md', FOCUS_RING)}>{repos.length === 1 ? 'מאגר אחד בבחירה אינו נסרק' : `${repos.length} מאגרים בבחירה אינם נסרקים`}</summary>
      <ul className="mt-2 flex flex-col gap-2">
        {groups.map((g) => (
          <li key={g.id}>
            <p>{g.he}</p>
            <p className="flex flex-wrap gap-x-4">
              {g.repos.map((d) => <ExternalLink key={d.repo} href={`https://github.com/Otzaria/${encodeURIComponent(d.repo)}/${kind === 'issues' ? 'issues' : 'pulls'}`}><RepoName repo={d.repo} names={d.heName ? { [d.repo]: d.heName } : undefined} /></ExternalLink>)}
            </p>
          </li>
        ))}
      </ul>
    </details>
  )
}
