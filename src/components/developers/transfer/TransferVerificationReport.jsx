import Badge from '@/components/ui/Badge'
import Card from '@/components/ui/Card'

const STATUS = { pass: { label: 'עבר', tone: 'success' }, fail: { label: 'נכשל', tone: 'error' }, unknown: { label: 'לא ידוע', tone: 'warning' }, skipped: { label: 'לא רלוונטי', tone: 'neutral' } }

/**
 * תוצאת אימות אחרי העברה (verify.verifyTransferOutcome). "לא ידוע" אינו "עבר".
 * @param {{ verification: { ok: boolean, failures: number, unknown: number, checks: { id:string, he:string, status:string, detail?:string }[] } }} props
 */
export default function TransferVerificationReport({ verification }) {
  return (
    <Card as="section" tone="raised" padding="md" className="flex flex-col gap-3" aria-label="אימות אחרי העברה">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-title-md text-on-surface">אימות אחרי העברה</h3>
        <Badge tone={verification.ok ? 'success' : 'error'}>
          {verification.ok ? 'כל הבדיקות עברו' : `${verification.failures} נכשלו, ${verification.unknown} לא ידועות`}
        </Badge>
      </div>
      <ul className="flex flex-col gap-2">
        {verification.checks.map((c) => (
          <li key={c.id} className="flex flex-wrap items-start gap-2 text-body-sm">
            <Badge tone={STATUS[c.status]?.tone}>{STATUS[c.status]?.label}</Badge>
            <span className="font-medium text-on-surface">{c.he}</span>
            {c.detail && <span className="text-on-surface-variant">{c.detail}</span>}
          </li>
        ))}
      </ul>
    </Card>
  )
}
