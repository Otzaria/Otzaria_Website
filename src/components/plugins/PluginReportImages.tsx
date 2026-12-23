'use client'

import { useEffect, useRef, useState } from 'react'
import Button from '@/components/ui/Button'
import AppIcon from '@/components/ui/AppIcon'
import { FIELD_ERROR, FIELD_HINT, FIELD_LABEL } from '@/components/ui/fieldStyles'
import { addImageFiles } from '@/lib/plugin-reports/imageSelection'
import {
  MAX_REPORT_IMAGES, MAX_REPORT_IMAGE_BYTES, MAX_REPORT_IMAGES_TOTAL_BYTES, REPORT_IMAGE_MIME_TYPES,
} from '@/lib/plugin-reports/limits'

// צירוף תמונות/GIF לדיווח על תוסף: בחירה, גרירה, הדבקה (Ctrl+V) ותצוגה מקדימה.
// המגבלות זהות לדיווחי התוכנה (lib/plugin-reports/limits). השרת מאמת שוב לפי הבתים.

const MB = 1024 * 1024
const INPUT_ID = 'plugin-report-images'

interface PluginReportImagesProps {
  files: File[]
  onChange: (files: File[]) => void
  disabled?: boolean
}

function formatSize(bytes: number) {
  return bytes >= MB ? `${(bytes / MB).toFixed(1)}MB` : `${Math.max(1, Math.round(bytes / 1024))}KB`
}

// כתובת blob היא משאב דפדפן: מקצים ומשחררים יחד עם חיבור התמונה ל-DOM.
function ImagePreview({ file }: { file: File }) {
  const ref = useRef<HTMLImageElement>(null)
  useEffect(() => {
    const image = ref.current
    if (!image || typeof URL.createObjectURL !== 'function') return
    const url = URL.createObjectURL(file)
    image.src = url
    return () => {
      image.removeAttribute('src')
      URL.revokeObjectURL(url)
    }
  }, [file])
  return <img ref={ref} alt={file.name} className="h-24 w-full rounded object-cover" />
}

export default function PluginReportImages({ files, onChange, disabled = false }: PluginReportImagesProps) {
  const [errors, setErrors] = useState<string[]>([])
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  // המצב העדכני לקורא ה-paste שנרשם פעם אחת על ה-document
  const latest = useRef({ files, onChange, disabled })
  useEffect(() => {
    latest.current = { files, onChange, disabled }
  })

  const add = (incoming: File[]) => {
    if (latest.current.disabled || incoming.length === 0) return
    const result = addImageFiles(latest.current.files, incoming) as { files: File[]; errors: string[] }
    setErrors(result.errors)
    if (result.files.length !== latest.current.files.length) latest.current.onChange(result.files)
  }

  // הדבקה (צילום מסך מהלוח): רק קבצי תמונה; הדבקת טקסט בשדות נשארת כרגיל
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const pasted = Array.from(event.clipboardData?.files || []).filter((f) => f.type.startsWith('image/'))
      if (pasted.length === 0) return
      event.preventDefault()
      add(pasted)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [])



  const total = files.reduce((n, f) => n + f.size, 0)

  return (
    <div>
      <span className={FIELD_LABEL} id={`${INPUT_ID}-label`}>תמונות או GIF (לא חובה)</span>
      <div
        data-testid="plugin-report-dropzone"
        onDragOver={(e) => { e.preventDefault(); if (!disabled) setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          add(Array.from(e.dataTransfer?.files || []))
        }}
        className={`rounded-(--radius-control) border border-dashed px-4 py-4 text-center ${
          dragging ? 'border-primary bg-primary-container/30' : 'border-outline-variant'
        }`}
      >
        <input
          ref={inputRef}
          id={INPUT_ID}
          type="file"
          multiple
          accept={REPORT_IMAGE_MIME_TYPES.join(',')}
          className="sr-only"
          aria-labelledby={`${INPUT_ID}-label`}
          aria-describedby={`${INPUT_ID}-hint`}
          disabled={disabled}
          onChange={(e) => {
            add(Array.from(e.target.files || []))
            e.target.value = ''
          }}
        />
        <Button
          type="button"
          variant="outlined"
          icon="add_photo_alternate"
          disabled={disabled || files.length >= MAX_REPORT_IMAGES}
          onClick={() => inputRef.current?.click()}
        >
          בחירת תמונות
        </Button>
        <p id={`${INPUT_ID}-hint`} className={FIELD_HINT}>
          אפשר גם לגרור לכאן או להדביק (Ctrl+V). PNG, JPEG או GIF; עד {MAX_REPORT_IMAGES} תמונות,
          {' '}{MAX_REPORT_IMAGE_BYTES / MB}MB לתמונה ו-{MAX_REPORT_IMAGES_TOTAL_BYTES / MB}MB בסך הכול.
        </p>
      </div>

      {files.length > 0 && (
        <>
          <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3" aria-label="התמונות שנבחרו">
            {files.map((file, index) => (
              <li key={`${file.name}-${file.size}-${index}`} className="relative rounded-(--radius-control) border border-outline-variant p-1.5">
                <ImagePreview file={file} />
                <p className="mt-1 truncate text-body-sm" dir="auto" title={file.name}>{file.name}</p>
                <p className="text-body-sm text-on-surface-variant" dir="ltr">{formatSize(file.size)}</p>
                <Button
                  type="button"
                  variant="text"
                  icon="close"
                  iconOnly
                  aria-label={`הסרת ${file.name}`}
                  disabled={disabled}
                  className="absolute end-1 top-1"
                  onClick={() => {
                    setErrors([])
                    onChange(files.filter((_, i) => i !== index))
                  }}
                />
              </li>
            ))}
          </ul>
          <p className={FIELD_HINT}>{files.length} / {MAX_REPORT_IMAGES} תמונות, {formatSize(total)}</p>
        </>
      )}

      {errors.length > 0 && (
        <ul role="alert" className="mt-2 space-y-1">
          {errors.map((message) => (
            <li key={message} className={FIELD_ERROR}>
              <AppIcon name="error" className="mt-0.5 text-[1.1rem]" />
              <span>{message}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
