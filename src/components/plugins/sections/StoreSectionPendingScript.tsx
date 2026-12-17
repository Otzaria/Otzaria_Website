import { SECTION_PENDING_STYLE_ID } from './useStoreSection'

/**
 * בטעינה ישירה של "תוספים עצמאיים" (?section=independent) ה-HTML הסטטי מכיל את מדור ברירת
 * המחדל. הסקריפט רץ לפני שהתוכן נצבע, מסתיר אותו ומציג במקומו את אזור ההמתנה, עד ש-useStoreSection
 * מחיל את המדור ומסיר את ה-style. CSP: script-src כולל כרגע 'unsafe-inline' (כמו בדף "כל התוספים").
 */
export default function StoreSectionPendingScript({ contentId, pendingId }: { contentId: string; pendingId: string }) {
  const script =
    `if(new URLSearchParams(location.search).get('section')==='independent'){` +
    `var s=document.createElement('style');s.id='${SECTION_PENDING_STYLE_ID}';` +
    `s.textContent='#${contentId}{display:none}#${pendingId}{display:block}';` +
    `document.head.appendChild(s)}`
  return <script dangerouslySetInnerHTML={{ __html: script }} />
}
