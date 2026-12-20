'use client'

import { useCallback, useLayoutEffect, useState } from 'react'
import { DEFAULT_PLUGIN_SECTION, PLUGIN_SECTION_PARAM, parsePluginSection } from '@/lib/pluginSections'

export type StoreSection = 'verified' | 'independent'

/** ה-style שהסקריפט של StoreSectionPendingScript מוסיף; מוסר כשהמדור מה-URL הוחל */
export const SECTION_PENDING_STYLE_ID = 'plugins-section-pending'

export function readUrlSection(): StoreSection {
  const value = parsePluginSection(new URLSearchParams(window.location.search).get(PLUGIN_SECTION_PARAM))
  return (value ?? DEFAULT_PLUGIN_SECTION) as StoreSection
}

/** הכתובת הנוכחית עם המדור (ברירת המחדל — בלי הפרמטר), בלי לגעת בשאר הפרמטרים */
export function urlWithSection(section: StoreSection): string {
  const params = new URLSearchParams(window.location.search)
  if (section === DEFAULT_PLUGIN_SECTION) params.delete(PLUGIN_SECTION_PARAM)
  else params.set(PLUGIN_SECTION_PARAM, section)
  const query = params.toString()
  return `${window.location.pathname}${query ? `?${query}` : ''}`
}

/**
 * המדור הפעיל בדפי חנות סטטיים (ISR), לפי ?section=. כמו המסננים של "כל התוספים", הוא נקרא
 * מ-window.location אחרי ה-hydration ולא דרך useSearchParams, שבזמן prerender היה משאיר ב-HTML
 * שלד בלבד. HTML הסטטי מציג את מדור ברירת המחדל; בטעינה ישירה של מדור אחר StoreSectionPendingScript
 * מסתיר אותו עד שהמדור הוחל (useLayoutEffect — לפני הצביעה).
 * מעבר מדור נכנס להיסטוריה (pushState), ו"אחורה" מחזיר את המדור הקודם (popstate).
 */
export function useStoreSection() {
  const [section, setSectionState] = useState<StoreSection>(DEFAULT_PLUGIN_SECTION as StoreSection)

  useLayoutEffect(() => {
    // סנכרון ממערכת חיצונית (ה-URL), שאינה זמינה ברינדור השרת — לפני הצביעה, כדי שלא יהבהב המדור האחר
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSectionState(readUrlSection())
    document.getElementById(SECTION_PENDING_STYLE_ID)?.remove()
    const onPopState = () => setSectionState(readUrlSection())
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  const setSection = useCallback((next: StoreSection) => {
    setSectionState(next)
    window.history.pushState(null, '', urlWithSection(next))
  }, [])

  return { section, setSection }
}
