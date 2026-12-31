'use client'

import { useState } from 'react'
import AppIcon from '@/components/ui/AppIcon'
import Button from '@/components/ui/Button'
import SegmentedControl from '@/components/ui/SegmentedControl'
import { BOOK_EDITOR_PLATFORMS } from '@/lib/bookEditorDownloads'
import { PLATFORM_LABELS } from './downloadContent'

const OPTIONS = BOOK_EDITOR_PLATFORMS.map((value) => ({ value, label: PLATFORM_LABELS[value].name }))

/**
 * המערכת שמורידים אליה. כשהמחשב זוהה — שורה אחת עם המערכת שלו, והבחירה נפתחת רק בלחיצה על
 * "הורדה למערכת אחרת". כשלא זוהה (טלפון, ChromeOS) — הבחירה גלויה מההתחלה.
 */
export default function PlatformChoice({ detected, value, onChange }) {
  const [open, setOpen] = useState(!detected)

  return (
    <div className="grid gap-3">
      {detected && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <p className="flex items-center gap-2 text-body-md text-on-surface">
            <AppIcon name={PLATFORM_LABELS[detected].icon} className="text-icon-lg text-primary" />
            {value === detected
              ? `זיהינו שהמחשב הזה הוא ${PLATFORM_LABELS[detected].name}`
              : `בחרתם ב-${PLATFORM_LABELS[value].name}`}
          </p>
          <Button variant="text" size="sm" iconEnd={open ? 'expand_less' : 'expand_more'} aria-expanded={open} onClick={() => setOpen(!open)}>
            הורדה למערכת אחרת
          </Button>
        </div>
      )}
      {open && (
        <div>
          <p id="book-editor-platform" className="mb-2 text-label-lg text-on-surface">איזו מערכת יש במחשב שבו תשתמשו?</p>
          <SegmentedControl options={OPTIONS} value={value} onChange={onChange} labelledBy="book-editor-platform" allowEmpty fullWidth />
        </div>
      )}
    </div>
  )
}
