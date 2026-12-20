import Badge from '@/components/ui/Badge'
import { FOCUS_RING } from '@/components/ui/focusRing'
import { editorHref } from '@/lib/offlineBooks/workspace'

export const STATE_LABELS = {
  'not-prepared': { label: 'לא הוכן', tone: 'neutral', icon: 'cloud_download' },
  ready: { label: 'מוכן במכשיר', tone: 'success', icon: 'download_done' },
  draft: { label: 'ממתין לסנכרון', tone: 'warning', icon: 'sync' },
  problem: { label: 'דורש טיפול', tone: 'error', icon: 'error' },
}

/**
 * קישור לעמוד אחד ברשימת מרכז העבודה, עם מצבו המקומי.
 * <a> רגיל ולא next/link בכוונה: בלי רשת רק ניווט מלא מגיע ל-Service Worker,
 * שמגיש את מעטפת העורך מהעותק המקומי.
 */
export default function WorkspacePageLink({ bookPath, page, disabled }) {
  const state = STATE_LABELS[page.state] || STATE_LABELS['not-prepared']
  const title = page.record?.problem?.message || (page.orphan ? 'העמוד כבר אינו ברשימת העמודים שלך בשרת; העותק המקומי נשמר' : undefined)
  const content = (
    <>
      <span className="font-medium tabular-nums">עמוד {page.pageNumber}</span>
      <Badge tone={state.tone} icon={state.icon}>{state.label}</Badge>
      {page.orphan && <Badge tone="info">מקומי בלבד</Badge>}
    </>
  )
  const className = 'flex min-h-(--touch-target) items-center justify-between gap-2 rounded-lg border border-outline-subtle bg-surface px-3 py-2 text-body-sm'
  if (disabled) {
    return <li className={`${className} opacity-70`} title="העמוד לא הוכן לעבודה בלי רשת">{content}</li>
  }
  return (
    <li>
      <a href={editorHref(bookPath, page.pageNumber)} title={title} className={`${className} hover:bg-card-selected ${FOCUS_RING}`}>
        {content}
      </a>
    </li>
  )
}
