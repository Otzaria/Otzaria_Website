'use client'

import { useEffect, useState } from 'react'
import { apiGet } from '@/lib/api-utils'

/**
 * הגרסה והקבצים להורדה, נטענים כשחלון ההורדה נפתח.
 * @returns {{ status: 'loading' | 'ready' | 'error', release: null | { version: string, releaseUrl: string, files: object[] } }}
 */
export default function useBookEditorRelease() {
  const [state, setState] = useState({ status: 'loading', release: null })

  useEffect(() => {
    let active = true
    apiGet('/api/book-editor-releases')
      .then((release) => { if (active) setState({ status: 'ready', release }) })
      .catch(() => { if (active) setState({ status: 'error', release: null }) })
    return () => { active = false }
  }, [])

  return state
}
