import { clarityLabel, scriptLabel } from '@/lib/bookSuggestions/rules'
import { formatNumber } from '@/lib/adminTerms'

/** התשובות שבטופס, כרשימת פרטים — באזור האישי ובמסך הניהול. linkNote — הערה ליד הקישור (בניהול) */
export default function SuggestionDetails({ suggestion, linkNote }) {
  const rows = [
    ['דור המחבר', suggestion.authorEra],
    ['עמודים שהמציע ייקח על עצמו', formatNumber(suggestion.pagesCommitment)],
    ['האם הכתב ברור', clarityLabel(suggestion.clarity)],
    ['סוג הכתב', scriptLabel(suggestion.scriptType)],
    ['זרמי טקסט בדף', formatNumber(suggestion.textStreams)],
  ]
  return (
    <dl className="grid gap-x-6 gap-y-2 text-body-md sm:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-body-sm text-on-surface-variant">{label}</dt>
          <dd className="text-on-surface [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
      <div className="min-w-0 sm:col-span-2">
        <dt className="text-body-sm text-on-surface-variant">קישור לסריקה</dt>
        <dd className="[overflow-wrap:anywhere]">
          <a href={suggestion.link} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2"><bdi dir="ltr">{suggestion.link}</bdi></a>
          {linkNote}
        </dd>
      </div>
    </dl>
  )
}
