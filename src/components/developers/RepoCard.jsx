import Badge from '@/components/ui/Badge'
import Card from '@/components/ui/Card'
import Ltr from '@/components/ui/Ltr'
import ExternalLink from './ExternalLink'
import { INFERRED_LABEL, labelSearchUrl, repoDisplayName } from '@/lib/devhub/catalog'

/**
 * כרטיס מאגר בקטלוג: שם בעברית (הצעה) ושם המאגר ב-GitHub, תיאור, טכנולוגיה ותחום, מתחזקים משוערים
 * (מסומנים "לא מאושר"), וקישורים ישירים ל-GitHub (המאגר, issues, PR, משימות למתחילים).
 * @param {{ repo: object }} props
 */
export default function RepoCard({ repo }) {
  const name = repoDisplayName(repo)
  const base = repo.url
  return (
    <Card as="li" tone="raised" padding="md" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-title-md text-on-surface">{name}</h3>
          {repo.heName && (
            <p className="text-body-sm text-on-surface-variant">
              <Ltr className="font-mono">{repo.repo}</Ltr>
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {repo.newcomerFit && <Badge tone="success" icon="waving_hand">מתאים למתחילים</Badge>}
          {repo.kind === 'Fork' && <Badge>Fork</Badge>}
          {repo.heName && <Badge tone="info">שם מוצע</Badge>}
        </div>
      </div>

      {repo.heDescription ? (
        <p className="text-body-md text-on-surface" dir={repo.descriptionSource === 'github' ? 'auto' : undefined}>
          {repo.heDescription}
          {repo.descriptionSource === 'proposed' && <span className="text-body-sm text-on-surface-variant"> (תיאור מוצע)</span>}
        </p>
      ) : (
        <p className="text-body-sm text-on-surface-variant">אין עדיין תיאור.</p>
      )}

      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-body-sm">
        {repo.technology && (<><dt className="text-on-surface-variant">טכנולוגיה</dt><dd><Ltr>{repo.technology}</Ltr></dd></>)}
        {repo.area && (<><dt className="text-on-surface-variant">תחום</dt><dd>{repo.area}</dd></>)}
        {repo.maintenance && (<><dt className="text-on-surface-variant">תחזוקה</dt><dd>{repo.maintenance}</dd></>)}
        {repo.maintainersUnconfirmed?.length > 0 && (
          <>
            <dt className="text-on-surface-variant">מתחזקים</dt>
            <dd className="flex flex-wrap items-center gap-1.5">
              {repo.maintainersUnconfirmed.map((m) => (
                <ExternalLink key={m} href={`https://github.com/${encodeURIComponent(m)}`}><Ltr>{m}</Ltr></ExternalLink>
              ))}
              <Badge tone="warning">{INFERRED_LABEL}</Badge>
            </dd>
          </>
        )}
      </dl>

      <div className="mt-auto flex flex-wrap gap-x-4 gap-y-2 border-t border-outline-variant pt-3 text-body-sm">
        <ExternalLink href={base}>המאגר</ExternalLink>
        <ExternalLink href={`${base}/issues`}>Issues</ExternalLink>
        <ExternalLink href={`${base}/pulls`}>Pull requests</ExternalLink>
        <ExternalLink href={labelSearchUrl('good first issue', repo.repo)}>משימות למתחילים</ExternalLink>
        <ExternalLink href={`${base}#readme`}>הוראות (README)</ExternalLink>
      </div>
    </Card>
  )
}
