import Notice from '@/components/ui/Notice'

/**
 * חוסמים (אדום) ואזהרות (צהוב) של תוכנית העברה / שכפול / פיצול. כל פריט: { code, he }.
 * @param {{ blockers?: {code:string, he:string}[], warnings?: {code:string, he:string}[] }} props
 */
export default function BlockersAndWarnings({ blockers = [], warnings = [] }) {
  return (
    <div className="flex flex-col gap-2">
      {blockers.length > 0 && (
        <Notice tone="error" role="alert" title="הפעולה חסומה">
          <ul className="list-disc ps-5">{blockers.map((b) => <li key={b.code + b.he}>{b.he}</li>)}</ul>
        </Notice>
      )}
      {warnings.length > 0 && (
        <Notice tone="warning" title="כדאי לשים לב">
          <ul className="list-disc ps-5">{warnings.map((w) => <li key={w.code + w.he}>{w.he}</li>)}</ul>
        </Notice>
      )}
    </div>
  )
}
