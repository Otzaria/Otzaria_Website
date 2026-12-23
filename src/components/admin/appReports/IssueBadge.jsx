import Badge from '@/components/ui/Badge'
import { issueBadge, issueRefText } from '@/lib/adminAppReportsScreen/appReportsTerms'

/**
 * הכרטיס ב-GitHub של הדיווח: "ממתין לפתיחה" (עם השגיאה האחרונה בריחוף), מצב הבדיקה האוטומטית,
 * או מספר הכרטיס (קישור, בלשונית חדשה) ומצבו. "לא נפתח" עם מספר — הכפילות שהדיווח קושר אליה.
 * בלי כרטיס — כלום. linked=false — בלי קישור (כשהשורה כולה כבר לחיצה).
 */
export default function IssueBadge({ report, linked = true }) {
  const issue = issueBadge(report)
  if (!issue) return null
  if (issue.state === 'pending') {
    return <Badge tone="warning"><span title={report.issueError || undefined}>{issue.label}</span></Badge>
  }
  if (!issue.number) return <Badge tone={issue.tone}>{issue.label}</Badge>
  // "כרטיס otzaria#1400" — ברור שזה הכרטיס ב-GitHub (והמצב שלידו הוא שלו), לא מצב הדיווח אצלנו. עם שם הריפו:
  // אחרי העברה בין ריפוים מספר לבדו אינו מזהה.
  const ref = issueRefText(report)
  const number = <>כרטיס <bdi dir="ltr">{ref}</bdi></>
  return (
    <span className="inline-flex items-center gap-2">
      {linked && issue.url ? (
        <a href={issue.url} target="_blank" rel="noopener noreferrer" className="text-primary underline-offset-2 hover:underline"
          aria-label={`כרטיס ${issue.number} ב-GitHub, ${ref} (בלשונית חדשה)`}>
          {number}
        </a>
      ) : number}
      <Badge tone={issue.tone}>{issue.label}</Badge>
    </span>
  )
}
