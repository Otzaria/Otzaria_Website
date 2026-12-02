'use client'

import Button from '@/components/ui/Button'
import Tooltip from '@/components/ui/Tooltip'
import Badge from '@/components/ui/Badge'
import { DISPLAY_SHEET_ID } from './DisplaySettingsSheet'

/**
 * הכותרת של עמוד הדוגמה (/library/books/[path]/example) — באותו מראה כמו EditorTopBar של עורך
 * העמוד, אבל לקריאה בלבד: אין מצב שמירה, תפיסה או סיום.
 *
 * בצד ההתחלה (ימין): חזרה לספר, שם הספר (OT Vilna, משקל 400 בלבד) ו"עמוד דוגמה · עמוד X".
 * בצד הסוף: תג "לצפייה בלבד" וכפתור התצוגה (אותו גיליון תצוגה של העורך).
 *
 * @param {{ bookTitle: string, bookHref: string, pageNumber: number,
 *   onOpenDisplay: () => void, displayOpen?: boolean }} props
 */
export default function ExampleTopBar({ bookTitle, bookHref, pageNumber, onOpenDisplay, displayOpen }) {
  return (
    <header
      aria-label="כותרת עמוד הדוגמה"
      className="flex min-h-(--editor-topbar-height) items-center gap-2 border-b border-outline-subtle bg-surface px-2 sm:gap-3 sm:px-4"
    >
      <Tooltip content="חזרה לספר" compact>
        {/* arrow_forward מצביע ימינה — "אחורה" ב-RTL */}
        <Button href={bookHref} variant="text" size="tool" iconOnly icon="arrow_forward" aria-label={`חזרה לספר ${bookTitle}`} />
      </Tooltip>

      <div className="flex min-w-0 items-center gap-2.5">
        <h1 className="truncate font-display text-title-lg font-normal text-on-surface">{bookTitle}</h1>
        <span aria-hidden="true" className="hidden text-on-surface-variant sm:inline">‹</span>
        <span className="hidden whitespace-nowrap text-body-sm text-on-surface-variant sm:inline">
          עמוד דוגמה · עמוד <span className="text-on-surface tabular-nums">{pageNumber}</span>
        </span>
        <span className="shrink-0 whitespace-nowrap rounded-(--radius-pill) bg-surface-container px-2 text-label-md text-on-surface-variant sm:hidden">
          דוגמה · עמ׳ <span className="text-on-surface tabular-nums">{pageNumber}</span>
        </span>
      </div>

      <span className="flex-1" />

      <Badge tone="neutral" icon="visibility" className="shrink-0 max-sm:hidden">לצפייה בלבד</Badge>

      <Tooltip content="תצוגה ונוחות עיניים" compact>
        <Button
          variant="text"
          size="tool"
          iconOnly
          icon="format_size"
          aria-label="תצוגה ונוחות עיניים"
          aria-expanded={displayOpen}
          aria-controls={displayOpen ? DISPLAY_SHEET_ID : undefined}
          onClick={onOpenDisplay}
        />
      </Tooltip>
    </header>
  )
}
