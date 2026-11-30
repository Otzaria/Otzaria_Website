'use client'

import AppIcon from '@/components/ui/AppIcon'
import TextViewToggle from './TextViewToggle'

/**
 * שורת הכלים של פאנל הטקסט בעמוד הדוגמה: הסבר קצר מה רואים, ומתג תצוגה (מעוצב / קוד) —
 * בתצוגת הקוד רואים את התגים (<b>, <big>...) כפי שהוקלדו בעמוד שהושלם.
 * באותו מראה של שורות הכלים בעורך העמוד (PaneToolbar).
 *
 * @param {{ textView: 'rich'|'code', onToggleTextView: () => void }} props
 */
export default function ExampleTextBar({ textView, onToggleTextView }) {
  return (
    <div className="@container shrink-0 border-b border-outline-subtle bg-(--tool-strip-bg)">
      <div className="flex min-h-(--editor-toolbar-height) items-center gap-2 px-3">
        <AppIcon name="lightbulb" className="shrink-0 text-lg text-primary" />
        <p className="min-w-0 flex-1 truncate text-body-sm text-on-surface-variant">
          כך נראה עמוד שהושלם כהלכה
          <span className="@max-[36rem]:hidden"> — במצב &quot;קוד&quot; רואים את התגים שהוקלדו</span>
        </p>
        <TextViewToggle
          value={textView}
          onToggle={onToggleTextView}
          tip={textView === 'code' ? 'חזרה לתצוגה המעוצבת' : 'הצגת התגים כפי שהוקלדו'}
        />
      </div>
    </div>
  )
}
