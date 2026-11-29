import Badge from '@/components/ui/Badge'
import Card from '@/components/ui/Card'
import Ltr from '@/components/ui/Ltr'
import ExternalLink from './ExternalLink'
import RepoName from './RepoName'
import { CI_LABELS, WAITING_ON } from '@/lib/devhub/prWaiting'

const CI_TONE = { none: 'neutral', failing: 'error', pending: 'neutral', passing: 'success', unknown: 'warning' }

/**
 * PR ברשימה (תור הסקירה, ה-PR שלי): על מי הוא מחכה ולמה, מצב הבדיקות (כולל "CI result" שדולג — הבדיקות
 * המלאות לא רצו), PR מוערם/טיוטה/אוטומטי, וקישורים ישירים ל-GitHub (ה-PR, הכותב, ה-issues שהוא סוגר).
 * @param {{ pr: object, names?: Record<string,string> }} props
 */
export default function PrCard({ pr, names }) {
  const waiting = WAITING_ON[pr.waitingOn] || WAITING_ON.maintainer
  const issueUrl = (c) => `https://github.com/Otzaria/${encodeURIComponent(c.repo)}/issues/${c.number}`
  return (
    <Card as="li" tone="raised" padding="sm" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="min-w-0 text-title-sm text-on-surface">
          <ExternalLink href={pr.url}>{pr.title}</ExternalLink>
        </h3>
        <div className="flex flex-wrap gap-1.5">
          <Badge tone={waiting.tone}>{waiting.label}</Badge>
          <Badge tone={CI_TONE[pr.ci]}>בדיקות: {CI_LABELS[pr.ci]}</Badge>
          {pr.ciDidNotRun && <Badge tone="warning" icon="warning">הבדיקות המלאות לא רצו</Badge>}
          {pr.draft && <Badge>טיוטה</Badge>}
          {pr.automated && <Badge icon="smart_toy">אוטומטי</Badge>}
        </div>
      </div>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm text-on-surface-variant">
        <span><RepoName repo={pr.repo} names={names} /> <Ltr>#{pr.number}</Ltr></span>
        {pr.author && <ExternalLink href={`https://github.com/${encodeURIComponent(pr.author)}`}><Ltr>{pr.author}</Ltr></ExternalLink>}
        {pr.ageDays != null && <span>פתוח {pr.ageDays} ימים</span>}
        {pr.idleDays != null && <span>קומיט אחרון לפני {pr.idleDays} ימים</span>}
        {pr.stackedOn && <span>מוערם על <Ltr>#{pr.stackedOn}</Ltr></span>}
        {!pr.stackedOn && pr.nonDefaultBase && <span>בסיס: <Ltr className="font-mono">{pr.base}</Ltr></span>}
      </p>
      <p className="text-body-sm text-on-surface">{pr.reasons.join(' · ')}</p>
      {(pr.reviewRequested?.length > 0 || pr.closes?.length > 0) && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm">
          {pr.reviewRequested?.length > 0 && <span>התבקשו לסקור: {pr.reviewRequested.map((r) => <Ltr key={r}>{r} </Ltr>)}</span>}
          {pr.closes?.map((c) => (
            <ExternalLink key={`${c.repo}#${c.number}`} href={issueUrl(c)}>סוגר <Ltr>{c.repo === pr.repo ? `#${c.number}` : `${c.repo}#${c.number}`}</Ltr></ExternalLink>
          ))}
        </p>
      )}
    </Card>
  )
}
