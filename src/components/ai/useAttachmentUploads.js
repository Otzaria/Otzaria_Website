'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { guessAttachmentKind, validateAttachmentFile } from './composerKeys'

export const UPLOAD_URL = '/api/ai/attachments'
export const UPLOAD_FAILED = 'ההעלאה נכשלה'
export const UPLOAD_OFFLINE = 'אין חיבור לשרת'

let seq = 0
function nextLocalId() {
  seq += 1
  return `upload-${Date.now().toString(36)}-${seq}`
}

function parseJson(text) {
  try {
    return text ? JSON.parse(text) : null
  } catch {
    return null
  }
}

/**
 * @typedef {{ id: string, filename: string, kind: 'pdf'|'docx'|'text'|'image', size: number, contentType: string }} UploadedAttachment
 * @typedef {{ localId: string, file: File, name: string, size: number, kind: string|null,
 *   status: 'uploading'|'done'|'error', progress: number, error?: string, attachment?: UploadedAttachment }} UploadItem
 */

/**
 * קבצים שמצורפים להודעה שעוד לא נשלחה: כל קובץ נבדק (validateAttachmentFile) ומועלה מיד ל-POST
 * /api/ai/attachments (XMLHttpRequest — בשביל אחוז ההעלאה). קובץ שנפסל או שההעלאה שלו נכשלה נשאר ברשימה
 * עם הודעת השגיאה, עד שמסירים אותו. remove מבטל העלאה באמצע; reset מנקה הכול (אחרי שליחה מוצלחת);
 * בפירוק הרכיב כל ההעלאות שבאוויר מבוטלות.
 *
 * @returns {{ items: UploadItem[], add: (files: File[]) => void, remove: (localId: string) => void, reset: () => void,
 *   uploading: boolean, hasErrors: boolean, readyIds: string[], readyAttachments: UploadedAttachment[] }}
 */
export function useAttachmentUploads() {
  const [items, setItems] = useState(/** @type {UploadItem[]} */ ([]))
  // העותק העדכני של הרשימה — add שנקרא פעמיים ברצף סופר נכון כמה קבצים כבר יש
  const itemsRef = useRef(items)
  const xhrs = useRef(new Map())
  const mounted = useRef(true)

  const commit = useCallback((updater) => {
    itemsRef.current = updater(itemsRef.current)
    setItems(itemsRef.current)
  }, [])

  const patch = useCallback(
    (localId, changes) => {
      if (!mounted.current) return
      commit((list) => list.map((item) => (item.localId === localId ? { ...item, ...changes } : item)))
    },
    [commit]
  )

  const upload = useCallback(
    (item) => {
      const xhr = new XMLHttpRequest()
      xhrs.current.set(item.localId, xhr)
      const finish = (changes) => {
        xhrs.current.delete(item.localId)
        patch(item.localId, changes)
      }
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) patch(item.localId, { progress: Math.min(1, event.loaded / event.total) })
      }
      xhr.onload = () => {
        const body = parseJson(xhr.responseText)
        if (xhr.status >= 200 && xhr.status < 300 && body?.attachment?.id) {
          finish({ status: 'done', progress: 1, attachment: body.attachment })
          return
        }
        const serverError = typeof body?.error === 'string' && body.error.trim() ? body.error : null
        const fallback = xhr.status === 413 ? 'הקובץ גדול מדי' : UPLOAD_FAILED
        finish({ status: 'error', error: serverError || fallback })
      }
      xhr.onerror = () => finish({ status: 'error', error: UPLOAD_OFFLINE })
      // ביטול (remove / reset / פירוק) — הפריט כבר הוסר, אין מה לעדכן
      xhr.onabort = () => xhrs.current.delete(item.localId)
      const form = new FormData()
      form.append('file', item.file, item.name)
      xhr.open('POST', UPLOAD_URL)
      xhr.send(form)
    },
    [patch]
  )

  const add = useCallback(
    (files) => {
      const list = Array.from(files || [])
      if (list.length === 0) return
      let count = itemsRef.current.filter((item) => item.status !== 'error').length
      const created = list.map((file) => {
        const error = validateAttachmentFile(file, { existingCount: count })
        if (!error) count += 1
        return {
          localId: nextLocalId(),
          file,
          name: file.name || 'קובץ',
          size: Number(file.size) || 0,
          kind: guessAttachmentKind(file),
          status: error ? 'error' : 'uploading',
          progress: 0,
          ...(error ? { error } : {}),
        }
      })
      commit((prev) => [...prev, ...created])
      for (const item of created) if (item.status === 'uploading') upload(item)
    },
    [commit, upload]
  )

  const remove = useCallback(
    (localId) => {
      const xhr = xhrs.current.get(localId)
      if (xhr) {
        xhrs.current.delete(localId)
        xhr.abort()
      }
      commit((list) => list.filter((item) => item.localId !== localId))
    },
    [commit]
  )

  const abortAll = useCallback(() => {
    const pending = [...xhrs.current.values()]
    xhrs.current.clear()
    for (const xhr of pending) xhr.abort()
  }, [])

  const reset = useCallback(() => {
    abortAll()
    commit(() => [])
  }, [abortAll, commit])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      abortAll()
    }
  }, [abortAll])

  const derived = useMemo(() => {
    const ready = items.filter((item) => item.status === 'done' && item.attachment)
    return {
      uploading: items.some((item) => item.status === 'uploading'),
      hasErrors: items.some((item) => item.status === 'error'),
      readyAttachments: ready.map((item) => item.attachment),
      readyIds: ready.map((item) => item.attachment.id),
    }
  }, [items])

  return { items, add, remove, reset, ...derived }
}

export default useAttachmentUploads
