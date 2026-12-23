import Ltr from '@/components/ui/Ltr'
import ExternalLink from './ExternalLink'
import { shortRepo } from '@/lib/devhub/reportIssueRef'

/**
 * הפניה ל-issue של דיווח: ריפו + מספר (אחרי Transfer אותו מספר הוא issue אחר בריפו אחר), וקישור ישיר ל-GitHub.
 * בלי ריפו (שורה מהשרת הישן) — מספר בלבד, בלי קישור, כמו שהוצג קודם. הקישור מהשרת ולכן נבדק שהוא כתובת GitHub.
 * @param {{ label: string, number: number, repo?: string|null, url?: string|null }} props
 */
export default function ReportIssueRef({ label, number, repo = null, url = null }) {
  const text = repo ? `${shortRepo(repo)}#${number}` : `#${number}`
  const href = typeof url === 'string' && url.startsWith('https://github.com/') ? url : null
  const gap = label.endsWith('-') ? '' : ' '
  return <span>{label}{gap}{href ? <ExternalLink href={href}><Ltr>{text}</Ltr></ExternalLink> : <Ltr>{text}</Ltr>}</span>
}
