'use client'

import { useState } from 'react'
import AppIcon from '@/components/ui/AppIcon'
import CheckboxField from '@/components/plugins/form/CheckboxField'

export const VERIFY_NEW_VERSION_LABEL = 'לאמת גם את הגרסה החדשה'

/**
 * באישור עדכון של תוסף מאומת: האם גם הקובץ החדש מאומת. ברירת המחדל — לא (האימות קשור לקובץ שנבדק).
 * בתוך גוף ה-confirm, ולכן מחזיק state משלו ומדווח ב-onChange.
 * @param {{ onChange: (checked: boolean) => void }} props
 */
export default function VerifyNewVersionField({ onChange }) {
  const [checked, setChecked] = useState(false)
  return (
    <CheckboxField
      id="approve-verify-new-version"
      className="text-start"
      checked={checked}
      onChange={(next) => {
        setChecked(next)
        onChange(next)
      }}
      icon={<AppIcon name="verified" className="mt-0.5 text-icon-lg text-primary" />}
      label={VERIFY_NEW_VERSION_LABEL}
      description="בלי סימון, התוסף יעבור למדור התוספים העצמאיים עד שהגרסה החדשה תאומת."
    />
  )
}
