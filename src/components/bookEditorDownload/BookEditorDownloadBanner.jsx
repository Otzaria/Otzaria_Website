'use client'

import dynamic from 'next/dynamic'
import { useState, useSyncExternalStore } from 'react'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'
import IconTile from '@/components/ui/IconTile'

// החלון נטען רק בלחיצה — כדי לא להכביד על דף הספרים
const BookEditorDownloadDialog = dynamic(() => import('./BookEditorDownloadDialog'), { ssr: false })

const subscribe = () => () => {}
// התוכנה עצמה מציגה את האתר, ומסמנת זאת ב-window.otzariaDesktop — שם אין מה להציע הורדה
const isDesktopApp = () => Boolean(window.otzariaDesktop)
const isDesktopAppOnServer = () => false

/** הזמנה בולטת בדף הספרים להוריד את התוכנה לעריכה בלי אינטרנט, והחלון שנפתח ממנה */
export default function BookEditorDownloadBanner() {
  const [open, setOpen] = useState(false)
  const desktopApp = useSyncExternalStore(subscribe, isDesktopApp, isDesktopAppOnServer)
  if (desktopApp) return null

  return (
    <>
      <Card as="section" tone="raised" padding="sm" aria-labelledby="book-editor-banner" className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-4">
          <IconTile icon="wifi_off" />
          <div className="min-w-0">
            <h2 id="book-editor-banner" className="text-title-md text-on-surface">אפשר לערוך ספרים גם בלי אינטרנט</h2>
            <p className="text-body-sm text-on-surface-variant">תוכנה למחשב אופליין, עם אותו עורך שבאתר.</p>
          </div>
        </div>
        <Button icon="download" onClick={() => setOpen(true)} aria-haspopup="dialog" className="shrink-0">
          להורדת התוכנה
        </Button>
      </Card>
      {open && <BookEditorDownloadDialog onClose={() => setOpen(false)} />}
    </>
  )
}
