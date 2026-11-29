import Badge from '@/components/ui/Badge'
import Card from '@/components/ui/Card'
import Ltr from '@/components/ui/Ltr'
import { INFERRED_LABEL } from '@/lib/devhub/catalog'
import ExternalLink from './ExternalLink'
import IssueCard from './IssueCard'
import PrCard from './PrCard'
import RepoName from './RepoName'

const SHOW = 15

/** קטע אחד בתצוגת המתחזק: כותרת עם מונה, עד 15 פריטים, וקישור לאותה רשימה ב-GitHub */
export function MaintainerBucket({ id, title, hint, rows, kind, names, githubUrl, empty }) {
  return (
    <section className="flex flex-col gap-3" aria-labelledby={id}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={id} className="flex flex-wrap items-center gap-2 text-title-lg text-on-surface">{title} <Badge>{rows.length}</Badge></h2>
        {githubUrl && <ExternalLink href={githubUrl} className="text-body-sm">ב-GitHub</ExternalLink>}
      </div>
      {hint && <p className="text-body-sm text-on-surface-variant">{hint}</p>}
      {rows.length ? (
        <ul className="flex flex-col gap-3">
          {rows.slice(0, SHOW).map((r) => (kind === 'pr'
            ? <PrCard key={`${r.repo}#${r.number}`} pr={r} names={names} />
            : <IssueCard key={`${r.repo}#${r.number}`} issue={r} names={names} />))}
        </ul>
      ) : <p className="text-body-md text-on-surface-variant">{empty}</p>}
      {rows.length > SHOW && <p className="text-body-sm text-on-surface-variant">מוצגים {SHOW} מתוך {rows.length}. השאר — בקישור ל-GitHub.</p>}
    </section>
  )
}

const DEP_KIND_TONE = { code: 'primary', workflow: 'neutral', trigger: 'info' }

/** תלויות בין מאגרים (צילום מסקר הארגון) — יוצאות ונכנסות */
export function DependencyList({ deps, kinds, names }) {
  const groups = [
    { key: 'outgoing', title: 'המאגרים שלו תלויים ב:', rows: deps.outgoing },
    { key: 'incoming', title: 'מאגרים שתלויים במאגרים שלו:', rows: deps.incoming },
  ]
  return (
    <section className="flex flex-col gap-3" aria-labelledby="maintainer-deps">
      <h2 id="maintainer-deps" className="text-title-lg text-on-surface">תלויות בין מאגרים</h2>
      <p className="text-body-sm text-on-surface-variant">מסריקת קבצי התלויות וה-workflows בסקר הארגון (צילום, מאגרים ציבוריים בלבד). שינוי שובר במאגר אחד עלול להשפיע על המאגרים שתלויים בו.</p>
      {groups.map((g) => (
        <div key={g.key} className="flex flex-col gap-2">
          <h3 className="text-title-sm text-on-surface">{g.title}</h3>
          {g.rows.length ? (
            <ul className="flex flex-col gap-2">
              {g.rows.map((d) => (
                <Card as="li" key={`${d.from}>${d.to}:${d.type}`} padding="sm" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm">
                  <span><RepoName repo={d.from} names={names} /> תלוי ב-<RepoName repo={d.to} names={names} /></span>
                  <Badge tone={DEP_KIND_TONE[d.kind]}>{kinds[d.kind]}</Badge>
                  {/* לא Ltr: הוא whitespace-nowrap, ונתיבים ארוכים גרמו לגלילה אופקית ב-390px */}
                  <code dir="ltr" className="min-w-0 break-all font-mono text-on-surface-variant">{d.evidence}</code>
                </Card>
              ))}
            </ul>
          ) : <p className="text-body-md text-on-surface-variant">אין.</p>}
        </div>
      ))}
    </section>
  )
}

/** המאגרים של המתחזק — תמיד עם התווית "לפי פעילות, לא רשמי" */
export function MaintainerRepoList({ login, repos, visible, names }) {
  return (
    <section className="flex flex-col gap-3" aria-labelledby="maintainer-repos">
      <h2 id="maintainer-repos" className="flex flex-wrap items-center gap-2 text-title-lg text-on-surface">
        המאגרים של <Ltr>{login}</Ltr> <Badge tone="warning">{INFERRED_LABEL}</Badge>
      </h2>
      <ul className="flex flex-wrap gap-2">
        {repos.map((r) => (
          <li key={r}>
            <Card padding="sm" className="flex items-center gap-2 text-body-md">
              <ExternalLink href={`https://github.com/Otzaria/${encodeURIComponent(r)}`}><RepoName repo={r} names={names} /></ExternalLink>
              {!visible.includes(r) && <Badge>אין הרשאה לצפייה</Badge>}
            </Card>
          </li>
        ))}
      </ul>
    </section>
  )
}
