import Badge from '@/components/ui/Badge'
import Card from '@/components/ui/Card'
import Ltr from '@/components/ui/Ltr'
import { cx } from '@/components/ui/cx'
import { FOCUS_RING } from '@/components/ui/focusRing'
import { INFERRED_LABEL } from '@/lib/devhub/newcomerTasks'
import ExternalLink from './ExternalLink'
import RepoName from './RepoName'

function Part({ title, children }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h4 className="text-title-sm text-on-surface">{title}</h4>
      {children}
    </section>
  )
}

// לא Ltr: הוא whitespace-nowrap, ונתיב קובץ ארוך הרחיב את הדף בטלפון
const List = ({ items, ltr = false }) => (
  <ul className="flex list-disc flex-col gap-1 ps-5 text-body-md text-on-surface">
    {items.map((x) => <li key={x}>{ltr ? <bdi dir="ltr" className="font-mono text-body-sm [overflow-wrap:anywhere]">{x}</bdi> : x}</li>)}
  </ul>
)

/**
 * משימה למתחילים עם הדרכה (§13): תיאור ברור, רקע טכני, קישור למאגר, הכנת סביבה, קבצים רלוונטיים, בדיקות
 * נדרשות, תנאי קבלה ופנייה למתחזק. הפירוט נפתח ב-<details> (מקלדת: Enter/רווח על הכותרת).
 * איש קשר משוער מסומן "לפי פעילות, לא רשמי"; בלי שם בטבלה — "מתחזק המאגר", והפנייה תמיד דרך ה-issue.
 * @param {{ task: object, names?: Record<string,string> }} props
 */
export default function NewcomerTaskCard({ task, names }) {
  const { contact } = task
  return (
    <Card as="li" tone="raised" padding="sm" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="min-w-0 text-title-md text-on-surface">
          <ExternalLink href={task.url}>{task.title}</ExternalLink>
        </h3>
        <div className="flex flex-wrap gap-1.5">
          <Badge tone="primary">{task.area}</Badge>
          {task.kind && <Badge>{task.kind}</Badge>}
        </div>
      </div>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm text-on-surface-variant">
        <span><RepoName repo={task.repo} names={names} /> <Ltr>#{task.number}</Ltr></span>
        {task.workRepo !== task.repo && <span>העבודה עצמה ב-<RepoName repo={task.workRepo} names={names} /></span>}
      </p>
      <p className="text-body-md text-on-surface">{task.summary}</p>
      <details className="group flex flex-col gap-3">
        <summary className={cx('w-fit cursor-pointer select-none rounded-(--radius-control) py-1 text-label-lg text-primary', FOCUS_RING)}>
          כל הפרטים: רקע, הכנה, קבצים, בדיקות ותנאי קבלה
        </summary>
        <div className="mt-3 flex flex-col gap-4 [overflow-wrap:anywhere]">
          <Part title="רקע טכני"><p className="text-body-md text-on-surface">{task.background}</p></Part>
          <Part title="המאגר">
            <p className="text-body-md"><ExternalLink href={task.repoUrl}><Ltr>Otzaria/{task.workRepo}</Ltr></ExternalLink></p>
          </Part>
          {task.setup && (
            <Part title={task.setup.title || 'הכנת הסביבה'}>
              <ol className="flex list-decimal flex-col gap-1 ps-5 text-body-md text-on-surface">
                {task.setup.steps.map((s) => <li key={s}>{s}</li>)}
              </ol>
              {task.setup.readme && <p className="text-body-sm"><ExternalLink href={task.setup.readme}>ההוראות המלאות ב-README</ExternalLink></p>}
            </Part>
          )}
          <Part title="קבצים רלוונטיים"><List items={task.files} ltr /></Part>
          <Part title="בדיקות נדרשות"><List items={task.tests} /></Part>
          <Part title="תנאי קבלה"><List items={task.acceptance} /></Part>
          <Part title="פנייה למתחזק">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body-md text-on-surface">
              {contact.logins.length ? (
                <>
                  {contact.logins.map((l) => (
                    <ExternalLink key={l} href={`https://github.com/${encodeURIComponent(l)}`}><Ltr>{l}</Ltr></ExternalLink>
                  ))}
                  {contact.inferred && <Badge tone="warning">{INFERRED_LABEL}</Badge>}
                </>
              ) : <span>{contact.label}</span>}
            </p>
            <p className="text-body-sm text-on-surface-variant">
              לפני שמתחילים — כותבים תגובה ב-<ExternalLink href={task.url}>issue</ExternalLink> שאתם לוקחים את המשימה, ושם שואלים שאלות.
            </p>
          </Part>
        </div>
      </details>
    </Card>
  )
}
