import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import WorkspacePageLink from './WorkspacePageLink'

/** כרטיס ספר במרכז העבודה: שם, סוג (אישי/ציבורי), העמודים והכנת כל הספר בלחיצה */
export default function WorkspaceBookCard({ book, online, busy, onPrepareBook }) {
  const pending = book.pages.filter(page => page.state === 'not-prepared').length
  const headingId = `workspace-book-${book.id}`
  return (
    <section aria-labelledby={headingId} className="rounded-2xl border border-outline-subtle bg-surface-container-low p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h2 id={headingId} className="truncate text-title-md font-bold text-on-surface">{book.name}</h2>
          <Badge tone={book.personal ? 'primary' : 'neutral'}>{book.personal ? 'ספר אישי' : 'מרחב ציבורי'}</Badge>
        </div>
        {online && pending > 0 && (
          <Button size="sm" variant="tonal" icon="download" disabled={busy} onClick={() => onPrepareBook(book.path)}>
            הכנת {pending === 1 ? 'העמוד' : `${pending} העמודים`} לעבודה מקומית
          </Button>
        )}
      </div>
      {book.pages.length === 0 ? (
        <p className="text-body-sm text-on-surface-variant">אין בספר עמודים פתוחים לעריכה.</p>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {book.pages.map(page => (
            <WorkspacePageLink key={page.pageNumber} bookPath={book.path} page={page} disabled={!online && page.state === 'not-prepared'} />
          ))}
        </ul>
      )}
    </section>
  )
}
