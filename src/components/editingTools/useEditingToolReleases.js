'use client'

import { useEffect, useState } from 'react'
import { parseOfflineEditorManifest } from '@/lib/editingToolReleases'

const OFFLINE_EDITOR_MANIFEST_URL = '/export-editor/dicta-editor-offline.json'

async function loadToolReleases() {
  const response = await fetch('/api/editing-tools/releases')
  if (!response.ok) throw new Error(`Editing tool releases responded ${response.status}`)
  const data = await response.json()
  return data?.tools && typeof data.tools === 'object' ? data.tools : {}
}

async function loadOfflineEditorManifest() {
  // נבנה מחדש בכל פריסה, באותה כתובת — לא לקחת עותק ישן מהמטמון של הדפדפן.
  const response = await fetch(OFFLINE_EDITOR_MANIFEST_URL, { cache: 'no-store' })
  if (!response.ok) return null
  return parseOfflineEditorManifest(await response.json())
}

/**
 * גרסאות הכלים שבדף "כלי עריכה": { loading, failed, tools: { key: info | null }, offlineEditor }.
 * failed = לא התקבל מידע מ-GitHub בכלל (העורך האופליין לא תלוי בזה).
 */
export default function useEditingToolReleases() {
  const [state, setState] = useState({ loading: true, failed: false, tools: {}, offlineEditor: null })

  useEffect(() => {
    let cancelled = false
    Promise.allSettled([loadToolReleases(), loadOfflineEditorManifest()]).then(([tools, offlineEditor]) => {
      if (cancelled) return
      if (tools.status === 'rejected') console.error('Error fetching editing tool releases:', tools.reason)
      setState({
        loading: false,
        failed: tools.status === 'rejected',
        tools: tools.status === 'fulfilled' ? tools.value : {},
        offlineEditor: offlineEditor.status === 'fulfilled' ? offlineEditor.value : null,
      })
    })
    return () => {
      cancelled = true
    }
  }, [])

  return state
}
