'use client'

import { useEffect, useState } from 'react'
import AppIcon from '@/components/ui/AppIcon'
import Button from '@/components/ui/Button'
import Notice from '@/components/ui/Notice'

const DISMISS_KEY = 'ai-chat:shared-notice-dismissed'

function readDismissed() {
  try {
    return window.sessionStorage.getItem(DISMISS_KEY) === '1'
  } catch {
    return false
  }
}

/**
 * הודעה ברורה לפני ההודעה הראשונה בשיחה חדשה: כל שיחה גלויה לכל המורשים (מנהלים ומפתחים), וכל אחד
 * מהם יכול להמשיך אותה. אפשר לסגור את ההודעה המלאה (עד סוף הביקור בלשונית — sessionStorage), ואז נשארת
 * שורת תזכורת קצרה — כך שהמידע גלוי תמיד במסך השיחה החדשה.
 */
export default function SharedVisibilityNotice() {
  // בשרת אין sessionStorage: ה-HTML הראשוני מציג תמיד את ההודעה המלאה, והסגירה הקודמת נקראת אחרי העלייה
  const [dismissed, setDismissed] = useState(false)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sessionStorage לא קיים ברינדור השרת (hydration)
    if (readDismissed()) setDismissed(true)
  }, [])

  if (dismissed) {
    return (
      <p className="flex items-center justify-center gap-1.5 text-label-md text-on-surface-variant">
        <AppIcon name="public" className="text-icon-sm" />
        השיחה גלויה לכל המנהלים והמפתחים, וכל אחד מהם יכול להמשיך אותה.
      </p>
    )
  }
  return (
    <Notice
      tone="info"
      title="השיחות משותפות"
      action={
        <Button
          variant="text"
          size="sm"
          onClick={() => {
            try {
              window.sessionStorage.setItem(DISMISS_KEY, '1')
            } catch {
              /* אין אחסון */
            }
            setDismissed(true)
          }}
        >
          הבנתי
        </Button>
      }
    >
      כל שיחה כאן גלויה לכל המשתמשים המורשים (מנהלים ומפתחים), וכל אחד מהם יכול לקרוא אותה ולהמשיך אותה.
      אי אפשר למחוק שיחות, ולכן לא כדאי לכתוב כאן מידע אישי או סודות.
    </Notice>
  )
}
