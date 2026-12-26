import CopyButton from '@/components/ui/CopyButton'
import { FOCUS_RING_INSET } from '@/components/ui/focusRing'
import { cx } from '@/components/ui/cx'
import { stripTrailingNewline } from './markdownUtils'

/**
 * בלוק קוד בתשובת צ'אט ה-AI: שורת כותרת (שם השפה בהתחלה, כפתור העתקה בסוף) וגוף הקוד.
 * בלי הדגשת תחביר. הקוד תמיד LTR וגולל אופקית בתוך הבלוק — לעולם לא מרחיב את העמוד;
 * הכותרת נשארת בכיוון של הדף.
 *
 * code     — הקוד; ירידת שורה אחת בסוף (ש-react-markdown משאיר) מוסרת.
 * language — שם השפה (למשל "js"); בלי שפה — התווית "קוד".
 *
 * @param {{ code: string, language?: string }} props
 */
export default function CodeBlock({ code, language }) {
  const text = stripTrailingNewline(code)
  const lang = typeof language === 'string' ? language.trim() : ''

  return (
    <div className="my-3 max-w-full min-w-0 rounded-card border border-outline-subtle bg-surface-container-high first:mt-0 last:mb-0">
      <div className="flex items-center justify-between gap-2 rounded-t-card border-b border-outline-subtle bg-surface-container ps-3 pe-1">
        {lang ? (
          <span dir="ltr" className="truncate font-code text-label-md text-on-surface-variant">
            {lang}
          </span>
        ) : (
          <span className="text-label-md text-on-surface-variant">קוד</span>
        )}
        <CopyButton text={text} label="העתקת הקוד" copiedLabel="הקוד הועתק" className="shrink-0" />
      </div>
      <pre
        dir="ltr"
        tabIndex={0}
        role="region"
        aria-label={lang ? `בלוק קוד ${lang}` : 'בלוק קוד'}
        className={cx(
          'scrollbar-thin m-0 max-w-full overflow-x-auto rounded-b-card p-3 text-start font-code text-body-sm leading-relaxed text-on-surface',
          FOCUS_RING_INSET
        )}
      >
        <code className="font-code">{text}</code>
      </pre>
    </div>
  )
}
