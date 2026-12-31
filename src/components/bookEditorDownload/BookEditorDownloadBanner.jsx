'use client'

import dynamic from 'next/dynamic'
import { useState, useSyncExternalStore } from 'react'
import AppIcon from '@/components/ui/AppIcon'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'

// החלון נטען רק בלחיצה — כדי לא להכביד על דף הספרים
const BookEditorDownloadDialog = dynamic(() => import('./BookEditorDownloadDialog'), { ssr: false })

const subscribe = () => () => {}
// התוכנה עצמה מציגה את האתר, ומסמנת זאת ב-window.otzariaDesktop — שם אין מה להציע הורדה
const isDesktopApp = () => Boolean(window.otzariaDesktop)
const isDesktopAppOnServer = () => false

/**
 * תיבה קטנה בשורת הכותרת של דף הספרים, שמזמינה להוריד את התוכנה לעריכה בלי אינטרנט, והחלון שנפתח ממנה.
 * basis-80 עם max-w-fit: התיבה מתכווצת לפני שהיא יורדת שורה, כדי שתישאר ליד תיבות נוספות באותה שורה.
 */
export default function BookEditorDownloadBanner() {
  const [open, setOpen] = useState(false)
  const desktopApp = useSyncExternalStore(subscribe, isDesktopApp, isDesktopAppOnServer)
  if (desktopApp) return null

  return (
    <>
      <Card as="aside" tone="raised" aria-label="תוכנה לעריכה בלי אינטרנט" className="ms-auto flex max-w-fit flex-1 basis-80 items-center gap-3 py-2 pe-2 ps-3">
        <AppIcon name="wifi_off" className="shrink-0 text-icon-lg text-primary" />
        <div className="min-w-0 flex-1">
          <p className="text-title-sm text-on-surface">אפשר לערוך ספרים גם בלי אינטרנט</p>
          <p className="text-xs text-on-surface-variant">תוכנה למחשב אופליין, עם אותו עורך שבאתר.</p>
        </div>
        <Button size="sm" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-label="הורדה של התוכנה לעריכה בלי אינטרנט" className="shrink-0">
          הורדה
        </Button>
      </Card>
      {open && <BookEditorDownloadDialog onClose={() => setOpen(false)} />}
    </>
  )
}
