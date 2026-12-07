'use client'

import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'
import Notice from '@/components/ui/Notice'
import BlockersAndWarnings from './BlockersAndWarnings'

const MODE_LABELS = { normal: 'העברה רגילה', pilot: 'פיילוט (מאגרי בדיקה)', 'report-real': 'דיווח אמיתי — השער פתוח', blocked: 'חסום' }

/**
 * תצוגה מקדימה להעברה נייטיבית (preflight.buildTransferPreview): מקור, יעד, הרשאות, Issues ביעד, נראות, מה נשמר ומה אובד,
 * Project, דיווח ו-PR. אין כאן כתיבה: "אשרו" קורא ל-onConfirm, וההעברה עצמה היא פעולת approve-transfer הקיימת (שער #322 בשרת).
 * @param {{ preview: object, snapshotKey?: string, onConfirm?: () => void, busy?: boolean }} props
 */
export default function TransferPreviewPanel({ preview, snapshotKey, onConfirm, busy = false }) {
  return (
    <Card as="section" tone="raised" padding="md" className="flex flex-col gap-3" aria-label="תצוגה מקדימה להעברה">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-title-md text-on-surface">{preview.from} ← {preview.to}</h3>
        <Badge tone={preview.canProceed ? 'success' : 'error'}>{preview.canProceed ? 'אפשר להמשיך' : 'חסום'}</Badge>
      </div>
      <p className="text-body-sm text-on-surface-variant">מצב: {MODE_LABELS[preview.gate?.mode] || preview.gate?.mode}</p>
      <ul className="flex flex-col gap-1 text-body-sm text-on-surface">
        {preview.lines.map((l) => <li key={l}>{l}</li>)}
      </ul>
      <BlockersAndWarnings blockers={preview.blockers} warnings={preview.warnings} />
      {snapshotKey && <p className="text-label-sm text-on-surface-variant">מפתח האימות אחרי ההעברה: <span dir="ltr">{snapshotKey}</span></p>}
      {preview.reports?.linked && !preview.canProceed && <Notice tone="info">העברת דיווח אמיתי מהתוכנה אפשרית רק אחרי אימות תיקון #322 בפיילוט והחלטה מפורשת של הבעלים.</Notice>}
      {onConfirm && <div><Button size="sm" variant="filled" disabled={!preview.canProceed || busy} loading={busy} onClick={onConfirm}>אשרו העברה</Button></div>}
    </Card>
  )
}
