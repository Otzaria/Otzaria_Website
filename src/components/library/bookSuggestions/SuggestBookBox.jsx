'use client'

import { useState } from 'react'
import AppIcon from '@/components/ui/AppIcon'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'
import Dialog from '@/components/ui/Dialog'
import SuggestBookDialog, { EMPTY_FORM } from './SuggestBookDialog'

/** "רוצה להציע לנו ספר חדש?" — תיבה קטנה בשורת הכותרת של דף הספרים, החלון עם הטופס, ואישור השליחה. */
export default function SuggestBookBox() {
  const [view, setView] = useState(null) // 'form' | 'sent' | null
  const [form, setForm] = useState(EMPTY_FORM)
  const close = () => setView(null)

  return (
    <>
      <Card as="aside" tone="raised" aria-label="הצעת ספר חדש" className="flex max-w-full items-center gap-3 py-2 pe-2 ps-3">
        <AppIcon name="lightbulb" className="shrink-0 text-icon-lg text-primary" />
        <p className="min-w-0 text-title-sm text-on-surface">רוצה להציע לנו ספר חדש?</p>
        <Button variant="filled" size="sm" className="shrink-0" onClick={() => setView('form')} aria-haspopup="dialog" aria-label="לחץ כאן להצעת ספר חדש">לחץ כאן</Button>
      </Card>

      {view === 'form' && (
        <SuggestBookDialog
          form={form}
          onFormChange={setForm}
          onClose={close}
          onSent={() => {
            setForm(EMPTY_FORM)
            setView('sent')
          }}
        />
      )}
      {view === 'sent' && (
        <Dialog
          title="ההצעה נשלחה, תודה!"
          onClose={close}
          footer={(
            <>
              <Button variant="text" onClick={close}>סגור</Button>
              <Button variant="filled" href="/library/dashboard">לאזור האישי</Button>
            </>
          )}
        >
          <p className="text-center text-body-lg text-on-surface">
            המנהלים יבדקו את ההצעה. את ההצעה ואת התשובה תוכל לראות בכל עת באזור האישי, תחת &quot;הצעות הספרים שלי&quot;.
          </p>
        </Dialog>
      )}
    </>
  )
}
