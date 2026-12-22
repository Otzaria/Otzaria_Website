import Notice from '@/components/ui/Notice'
import RelativeTime from '@/components/ui/RelativeTime'

/**
 * הודעת שלמות הרשימה (§ "לעולם לא להציג רשימה חלקית כשלמה"). כשהטעינה חלקית — אזהרה בולטת עם הסיבות; כששלמה — שורת
 * אישור שקטה עם מספר הפריטים והמאגרים וזמן הטעינה. סיבה שלא משפיעה על שלמות (למשל מצב CI לא ידוע) מוצגת כהערה נפרדת.
 * @param {{ partial: boolean, reasons: {code:string, he:string, affectsCompleteness?:boolean}[], total: number, repoCount: number,
 *   fetchedAt?: string, kind: 'issues'|'prs' }} props
 */
export default function PartialNotice({ partial, reasons, total, repoCount, fetchedAt, kind }) {
  const incomplete = reasons.filter((r) => r.affectsCompleteness !== false)
  const notes = reasons.filter((r) => r.affectsCompleteness === false)
  const noun = kind === 'issues' ? 'איסויים' : 'PR'
  const nounDef = kind === 'issues' ? 'האיסויים' : 'ה-PR'
  return (
    <div className="flex flex-col gap-2">
      {partial ? (
        <Notice tone="warning" role="alert" title="הרשימה חלקית, לא כל הפריטים נטענו">
          <p>המספרים והמסננים מתייחסים רק למה שנטען ({total} {noun}); ייתכנו פריטים נוספים שאינם מופיעים.</p>
          {incomplete.length > 0 && <ul className="mt-1 list-disc ps-5">{incomplete.map((r) => <li key={r.code}>{r.he}</li>)}</ul>}
        </Notice>
      ) : (
        <p className="text-label-md text-on-surface-variant" role="status">
          נטענו כל {nounDef} של {repoCount === 1 ? 'מאגר אחד' : `${repoCount} מאגרים`} ({total}){fetchedAt && <> · <RelativeTime date={fetchedAt} prefix="נכון ל" /></>}
        </p>
      )}
      {notes.map((r) => <Notice key={r.code} tone="info" role={null}>{r.he}</Notice>)}
    </div>
  )
}
