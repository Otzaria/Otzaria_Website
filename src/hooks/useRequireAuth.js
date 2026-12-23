'use client'

import { useEffect } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter, usePathname } from 'next/navigation'

// next-auth (v4) מרענן את הסשן בשקט — בלי status: 'loading' — כשלשונית אחרת מודיעה על שינוי
// בסשן דרך אירוע storage על המפתח הזה. אותה הודעה בלשונית הנוכחית היא הדרך היחידה לבקש מה-
// SessionProvider רענון כשאין סשן (update() יוצא מיד במצב כזה). מכוסה מול הספרייה האמיתית
// ב-useRequireAuth.reconnect.test.jsx, כך ששינוי בשדרוג ייתפס.
const NEXTAUTH_MESSAGE_KEY = 'nextauth.message'

function refetchSessionSilently() {
  const message = { event: 'session', data: { trigger: 'getSession' }, timestamp: Math.floor(Date.now() / 1000) }
  window.dispatchEvent(new StorageEvent('storage', { key: NEXTAUTH_MESSAGE_KEY, newValue: JSON.stringify(message) }))
}

/**
 * מפנה לדף ההתחברות (עם callbackUrl לנתיב הנוכחי) כאשר המשתמש אינו מאומת.
 * מרכז את הדפוס שהיה משוכפל (עם ניואנסים שונים) בדפי ספרייה רבים.
 *
 * לא מבצע בדיקות תפקיד/הרשאה - אלה נשארות באחריות הדף הקורא, כי יעדי
 * ההפניה וההיגיון שונים מדף לדף.
 *
 * @param {{ localFallback?: { user: { id: string, name?: string, role?: string }, offline: boolean } | null }} [options]
 * @returns {{ session: import('next-auth').Session | null | undefined, status: 'loading'|'authenticated'|'unauthenticated' }}
 */
export function useRequireAuth({ localFallback = null } = {}) {
  const { data: session, status } = useSession()
  const router = useRouter()
  const pathname = usePathname()

  useEffect(() => {
    if (status === 'unauthenticated' && !localFallback) {
      router.push(`/auth/login?callbackUrl=${encodeURIComponent(pathname)}`)
    }
  }, [status, pathname, router, localFallback])

  // חיבור מחדש רק כשעובדים בפועל על העותק המקומי (אין סשן בשרת). כשיש סשן — לא נוגעים בו:
  // update() היה מעביר את status ל-'loading' ובחזרה בכל חזרה לחלון, ועמוד העורך נטען מחדש
  // ופתח שוב את חלון ההנחיות. ובלי סשן update() של next-auth לא עושה כלום, כך שגם לא חיבר מחדש.
  const hasServerSession = Boolean(session)
  useEffect(() => {
    if (!localFallback || hasServerSession) return
    const reconnect = () => { if (navigator.onLine !== false) refetchSessionSilently() }
    window.addEventListener('online', reconnect)
    window.addEventListener('focus', reconnect)
    return () => { window.removeEventListener('online', reconnect); window.removeEventListener('focus', reconnect) }
  }, [localFallback, hasServerSession])

  return localFallback && !session
    ? { session: localFallback, status: 'authenticated' }
    : { session, status }
}
