'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { hubHomePath } from '@/lib/devhub/hub/views'
import { useHubPrefs } from './useHubPrefs'

export const HOME_APPLIED_KEY = 'devhub.home.applied'

/**
 * מסך הפתיחה האישי: בכניסה ל"מרכז העבודה" (דף הבית של האזור) מעבירים פעם אחת בכל חיבור דפדפן למסך שהצופה בחר בהעדפות (prefs.home),
 * אחרי שההעדפות מהחשבון נטענו. פעם אחת בלבד כדי שאפשר יהיה תמיד לחזור לדף הבית דרך התפריט. המסך הוא רק נתיב מוכר מרשימה סגורה
 * (hubHomePath) ולכן אי אפשר להפנות החוצה, והוא לא מעניק גישה: המסך היעד מחיל בעצמו את ההרשאות.
 * לא מציג דבר.
 * @param {{ userId: string|null }} props
 */
export default function PreferredHome({ userId }) {
  const router = useRouter()
  const { prefs, settled } = useHubPrefs(userId)
  useEffect(() => {
    if (!settled || prefs.home === 'hub') return
    try {
      if (window.sessionStorage.getItem(HOME_APPLIED_KEY)) return
      window.sessionStorage.setItem(HOME_APPLIED_KEY, '1')
    } catch { return }
    router.replace(hubHomePath(prefs.home))
  }, [settled, prefs.home, router])
  return null
}
