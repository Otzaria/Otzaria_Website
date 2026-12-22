'use client'

import AppIcon from '@/components/ui/AppIcon'
import Button from '@/components/ui/Button'
import NewWindowHint from '@/components/ui/NewWindowHint'
import ProgressBar from '@/components/ui/ProgressBar'
import { cx } from '@/components/ui/cx'
import { FOCUS_RING } from '@/components/ui/focusRing'
import { formatBytes } from './composerKeys'

const KIND_ICONS = { pdf: 'picture_as_pdf', docx: 'description', text: 'description', image: 'image' }

/** אייקון לפי סוג הקובץ (סוג לא ידוע — מסמך) */
export function attachmentIcon(kind) {
  return KIND_ICONS[kind] || 'description'
}

const CHIP_BASE = 'flex min-w-0 max-w-full items-center gap-2 rounded-control border sm:max-w-72'

/**
 * הקבצים שמצורפים להודעה שעוד לא נשלחה (מ-useAttachmentUploads): שורת תגים נשברת — לכל קובץ אייקון סוג,
 * שם (מקוצר, השם המלא ב-title), גודל, פס התקדמות בזמן ההעלאה, הודעת שגיאה, וכפתור הסרה.
 *
 * @param {{ items: import('./useAttachmentUploads').UploadItem[], onRemove: (localId: string) => void, className?: string }} props
 */
export default function AttachmentChips({ items, onRemove, className }) {
  if (!items || items.length === 0) return null
  return (
    <ul aria-label="קבצים מצורפים" className={cx('flex flex-wrap gap-2', className)}>
      {items.map((item) => (
        <UploadChip key={item.localId} item={item} onRemove={onRemove} />
      ))}
    </ul>
  )
}

function UploadChip({ item, onRemove }) {
  const failed = item.status === 'error'
  const uploading = item.status === 'uploading'
  const percent = Math.round((item.progress || 0) * 100)
  return (
    <li
      className={cx(
        CHIP_BASE,
        'py-1 ps-3 pe-1',
        failed ? 'border-transparent bg-error-container text-on-error-container' : 'border-outline-variant bg-surface-container text-on-surface'
      )}
    >
      <AppIcon name={failed ? 'error' : attachmentIcon(item.kind)} className="shrink-0 text-icon-md" />
      <div className="min-w-0 flex-1">
        <p dir="auto" title={item.name} className="truncate text-label-md">
          {item.name}
        </p>
        {failed ? (
          <p role="alert" className="text-body-sm">
            {item.error}
          </p>
        ) : (
          <p className="text-body-sm text-on-surface-variant">
            <span dir="ltr">{formatBytes(item.size)}</span>
            {uploading && <span> · מעלה {percent}%</span>}
          </p>
        )}
        {uploading && (
          <ProgressBar value={percent} max={100} label={`העלאת ${item.name}`} valueText={`${percent}%`} className="mt-1" />
        )}
      </div>
      <Button variant="text" size="sm" iconOnly icon="close" aria-label={`הסרת ${item.name}`} onClick={() => onRemove(item.localId)} className="shrink-0" />
    </li>
  )
}

/**
 * הקבצים של הודעה שכבר נשלחה (לקריאה בלבד): תגים שמקשרים להורדה ב-/api/ai/attachments/<id>, בלשונית חדשה
 * (תמונות נפתחות בדפדפן, שאר הקבצים יורדים — לפי content-disposition של השרת).
 *
 * @param {{ attachments: { id: string, filename: string, kind: string, size: number }[], className?: string }} props
 */
export function AttachmentList({ attachments, className }) {
  if (!attachments || attachments.length === 0) return null
  return (
    <ul aria-label="קבצים מצורפים" className={cx('flex flex-wrap gap-2', className)}>
      {attachments.map((att) => (
        <li key={att.id} className="min-w-0 max-w-full">
          <a
            href={`/api/ai/attachments/${encodeURIComponent(att.id)}`}
            target="_blank"
            rel="noopener noreferrer"
            title={att.filename}
            className={cx(
              CHIP_BASE,
              'min-h-(--touch-target) border-outline-variant bg-surface-container px-3 py-1 text-on-surface transition-colors hover:bg-surface-container-high',
              FOCUS_RING
            )}
          >
            <AppIcon name={attachmentIcon(att.kind)} className="shrink-0 text-icon-md" />
            <span dir="auto" className="min-w-0 flex-1 truncate text-label-md">
              {att.filename}
            </span>
            {Number.isFinite(att.size) && (
              <span dir="ltr" className="shrink-0 text-body-sm text-on-surface-variant">
                {formatBytes(att.size)}
              </span>
            )}
            <NewWindowHint />
          </a>
        </li>
      ))}
    </ul>
  )
}
