import Badge from '@/components/ui/Badge'
import Card from '@/components/ui/Card'
import Ltr from '@/components/ui/Ltr'
import RelativeTime from '@/components/ui/RelativeTime'
import ExternalLink from './ExternalLink'
import RepoName from './RepoName'

/**
 * issue ברשימה (משימות פתוחות, המשימות שלי): כותרת כקישור ישיר ל-GitHub, מאגר ומספר, תוויות,
 * תגובות ועדכון אחרון.
 * @param {{ issue: object, names?: Record<string,string>, as?: 'li'|'div' }} props
 */
export default function IssueCard({ issue, names, as = 'li' }) {
  return (
    <Card as={as} tone="raised" padding="sm" className="flex flex-col gap-2">
      <h3 className="text-title-sm text-on-surface">
        <ExternalLink href={issue.url}>{issue.title}</ExternalLink>
      </h3>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm text-on-surface-variant">
        <span><RepoName repo={issue.repo} names={names} /> <Ltr>#{issue.number}</Ltr></span>
        {issue.author && <span>נפתח ע״י <Ltr>{issue.author}</Ltr></span>}
        <span>{issue.comments === 1 ? 'תגובה אחת' : `${issue.comments || 0} תגובות`}</span>
        {issue.updatedAt && <RelativeTime date={issue.updatedAt} prefix="עודכן" />}
      </p>
      {issue.labels?.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="תוויות">
          {issue.labels.map((l) => <li key={l}><Badge><Ltr>{l}</Ltr></Badge></li>)}
        </ul>
      )}
    </Card>
  )
}
