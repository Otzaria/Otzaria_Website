import { FOCUS_RING } from '@/components/ui/focusRing'
import { cx } from '@/components/ui/cx'

/**
 * הטיפוגרפיה של תשובות צ'אט ה-AI (MarkdownContent). צפופה יותר מהמדריכים (docs/proseClasses):
 * גוף body-md בכל הרוחבים, כותרות קטנות, ריווח קצר. רק טוקנים. מאפיינים לוגיים בלבד (ps-, border-s),
 * כי כיוון הטקסט נקבע לפי התוכן (dir="auto" אצל ההורה). הצבע עובר בירושה מהמכל.
 */
export const MD = {
  /** המכל. מתמטיקה (KaTeX) תמיד LTR ומבודדת מהטקסט העברי; נוסחה בשורה נפרדת גוללת אופקית */
  root: cx(
    'min-w-0 max-w-full break-words text-body-md text-on-surface',
    '[&_.katex]:[direction:ltr] [&_.katex]:[unicode-bidi:isolate]',
    '[&_.katex-display]:[direction:ltr] [&_.katex-display]:max-w-full [&_.katex-display]:overflow-x-auto [&_.katex-display]:overflow-y-hidden [&_.katex-display]:py-1'
  ),
  h1: 'mt-5 mb-2 text-title-lg first:mt-0',
  h2: 'mt-5 mb-2 text-title-lg first:mt-0',
  h3: 'mt-4 mb-2 text-title-md first:mt-0',
  h4: 'mt-3 mb-1 text-title-sm first:mt-0',
  p: 'mb-3 last:mb-0',
  ul: 'mb-3 list-disc space-y-1 ps-6 marker:text-on-surface-variant last:mb-0 [li>&]:mt-1 [li>&]:mb-0',
  ol: 'mb-3 list-decimal space-y-1 ps-6 marker:text-on-surface-variant last:mb-0 [li>&]:mt-1 [li>&]:mb-0',
  /** רשימת משימות (GFM): בלי תבליטים, תיבת הסימון במקומם */
  taskList: 'mb-3 list-none space-y-1 ps-1 last:mb-0 [li>&]:mt-1 [li>&]:mb-0 [li>&]:ps-6',
  li: 'ps-1 [&>p]:mb-1',
  taskItem: 'list-none',
  checkbox: 'me-2 size-4 align-middle accent-primary',
  link: cx(
    'rounded-sm text-primary underline decoration-primary/40 underline-offset-4 transition-colors hover:decoration-primary',
    FOCUS_RING
  ),
  /** תמונה שמוצגת כקישור (לא נטענת) */
  imageLink: 'inline-flex items-baseline gap-1',
  imageIcon: 'self-center text-icon-sm',
  strong: 'font-bold',
  em: 'italic',
  del: 'line-through decoration-on-surface-variant',
  blockquote: 'my-3 border-s-4 border-outline-variant ps-4 text-on-surface-variant first:mt-0 last:mb-0 [&>p:last-child]:mb-0',
  hr: 'my-4 border-outline-variant',
  /** קוד בתוך שורה */
  code: 'rounded-sm bg-surface-container-high px-1.5 py-0.5 font-code break-words [unicode-bidi:isolate]',
  /** עטיפת טבלה: אזור גלילה פנימי, ממוקד מהמקלדת */
  tableWrap: cx(
    'scrollbar-thin my-3 max-w-full overflow-x-auto rounded-card border border-outline-variant first:mt-0 last:mb-0',
    FOCUS_RING
  ),
  table: 'w-full border-collapse text-start text-body-sm',
  thead: 'bg-surface-container',
  th: 'border-b border-outline-variant px-3 py-2 text-start align-bottom font-bold',
  td: 'border-b border-outline-subtle px-3 py-2 align-top [tr:last-child>&]:border-b-0',
}
