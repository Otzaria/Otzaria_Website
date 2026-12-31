import Button from '@/components/ui/Button'

/**
 * שורת השמירה בתחתית לשונית עם טופס: "שמור" ו"בטל שינויים" — פעילים רק כשיש שינוי. ההודעה (שגיאה / נשמר)
 * מוכרזת לקורא המסך (role=status / alert).
 *
 * @param {{ dirty: boolean, busy: boolean, onSave: () => void, onReset: () => void, error?: string|null, saved?: boolean,
 *   saveLabel?: string }} props
 */
export default function SaveBar({ dirty, busy, onSave, onReset, error, saved = false, saveLabel = 'שמור שינויים' }) {
  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-outline-variant pt-4">
      <Button variant="filled" size="sm" icon="save" onClick={onSave} loading={busy} disabled={!dirty || busy}>{busy ? 'שומר…' : saveLabel}</Button>
      <Button variant="text" size="sm" onClick={onReset} disabled={!dirty || busy}>בטל שינויים</Button>
      {error ? (
        <p role="alert" className="text-body-sm font-semibold text-error">{error}</p>
      ) : (
        <p role="status" className="text-body-sm text-on-surface-variant">{saved && !dirty ? 'השינויים נשמרו.' : dirty ? 'יש שינויים שלא נשמרו.' : ''}</p>
      )}
    </div>
  )
}
