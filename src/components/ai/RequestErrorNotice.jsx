'use client'

import Button from '@/components/ui/Button'
import Notice from '@/components/ui/Notice'
import QuotaBlockedNotice from './QuotaBlockedNotice'

/**
 * שגיאת בקשה (שליחה / ניסיון חוזר / אישור) מעל תיבת הכתיבה: מכסה ותקרה — QuotaBlockedNotice (עם פירוט
 * השימוש); busy — לא כאן (תיבת הכתיבה מציגה אותו כסיבת חסימה); שאר השגיאות — Notice אדום.
 * @param {{ error: ReturnType<typeof import('./conversationListState').requestErrorFrom>|null, onDismiss: () => void }} props
 */
export default function RequestErrorNotice({ error, onDismiss }) {
  if (!error || error.kind === 'busy' || error.kind === 'duplicate') return null
  if (error.kind === 'quota' || error.kind === 'budget') {
    return <QuotaBlockedNotice code={error.kind} quota={error.quota || undefined} onDismiss={onDismiss} />
  }
  return (
    <Notice
      tone={error.kind === 'not_configured' ? 'warning' : 'error'}
      role="alert"
      action={
        <Button variant="text" size="sm" onClick={onDismiss}>
          סגירה
        </Button>
      }
    >
      {error.text}
    </Notice>
  )
}
