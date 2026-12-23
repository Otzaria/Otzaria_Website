'use client'

import { useState, useRef, useEffect, useCallback } from 'react'
import { signIn, useSession } from 'next-auth/react'
import Link from 'next/link'
import Image from 'next/image'
import GoogleSignInButton from '@/components/auth/GoogleSignInButton'
import { getSafeCallbackUrl } from '@/lib/loginRedirect'
import Loader from '@/components/ui/Loader'

// ניווט מלא (ולא router.replace צד-לקוח) בכוונה:
// לאחר signIn ה-cookie נכתב, אך ה-SessionProvider וה-Router Cache של Next
// עדיין לא תמיד מעודכנים. ניווט צד-לקוח לדף מוגן עלול להישלף מ-cache ישן
// (הניתוב חזרה ל-login מהביקור הלא-מאומת), והשומר בדשבורד מחזיר ל-login —
// ונוצר לופ שנפתר רק ברענון ידני. ניווט מלא מכריח את ה-middleware לקרוא
// את ה-cookie החדש בצד שרת ומונע את הלופ.
function redirectAfterLogin(callbackUrl) {
  window.location.assign(getSafeCallbackUrl(callbackUrl))
}

// טופס ההתחברות. callbackUrl והודעת השגיאה מה-URL מגיעים כ-props מרכיב השרת של
// הדף (page.jsx) — ולא מ-useSearchParams, שבדף סטטי מעביר את כל הטופס לרינדור
// בדפדפן בלבד: ה-HTML מהשרת הכיל רק ספינר, והטופס הופיע אחרי ה-JavaScript ואחרי
// /api/auth/session.
export default function LoginForm({ callbackUrl = null, initialError = '', googleEnabled }) {
  const passwordRef = useRef(null)
  
  const { status } = useSession()

  const [formData, setFormData] = useState({
    identifier: '',
    password: '',
  })
  const [error, setError] = useState(initialError)
  const [loading, setLoading] = useState(false)

  // דגל חד-פעמי שמשותף לשני מסלולי הניתוב (ה-effect ו-handleSubmit), כדי שיהיה
  // בדיוק ניווט אחד. next-auth מרענן את ה-session בתוך signIn, לפני שהוא חוזר,
  // ולכן הסטטוס הופך ל-authenticated וה-effect מנווט עוד בזמן ש-handleSubmit
  // ממתין — ואחריו handleSubmit היה מנווט שוב לאותה כתובת. דפדפן רגיל פשוט מחליף
  // את הניווט הראשון בשני, אבל ב-webview מוטמע (WebView2) הניווט שבוטל מדווח
  // ככישלון רשת. ref ולא state: הבדיקה וההדלקה חייבות להיות סינכרוניות.
  const redirectedRef = useRef(false)
  const redirectOnce = useCallback(() => {
    if (redirectedRef.current) return
    redirectedRef.current = true
    redirectAfterLogin(callbackUrl)
  }, [callbackUrl])

  // בדיקה אם המשתמש התחבר (בלשונית זו או אחרת)
  useEffect(() => {
    if (status === 'authenticated') redirectOnce()
  }, [status, redirectOnce])

  const handleUsernameKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      // אם יש טקסט בשדה הסיסמה, בצע התחברות
      if (formData.password.trim()) {
        handleSubmit(e)
      } else {
        // אחרת, עבור לשדה הסיסמה
        passwordRef.current?.focus()
      }
    }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    setLoading(true)

    try {
      const result = await signIn('credentials', {
        redirect: false,
        identifier: formData.identifier,
        password: formData.password,
      })

      if (result?.error) {
        setError('שם משתמש או סיסמה שגויים')
        setLoading(false)
      } else {
        // משאירים loading=true כדי שהכפתור יישאר במצב טעינה עד שהדף נטען מחדש.
        redirectOnce()
      }
    } catch {
      setError('שגיאה בהתחברות')
      setLoading(false)
    }
  }

  // משתמש שכבר מחובר — ספינר עד שהניתוב מסתיים. בזמן בדיקת ה-session
  // (status === 'loading') הטופס מוצג כבר: כך הוא מגיע מוכן ב-HTML של השרת
  // ואינו ממתין ל-JavaScript ול-/api/auth/session, ובלי קפיצת פריסה.
  if (status === 'authenticated') {
    return (
      <div className="w-full max-w-md flex justify-center items-center min-h-[400px]">
        <Loader size="md" />
      </div>
    )
  }

  return (
    <div className="w-full max-w-md">
        <div className="glass-strong rounded-2xl p-8 shadow-2xl">
          <div className="flex justify-center mb-6">
            <Link href="/library" prefetch={false}>
              <Image src="/logo.png" alt="לוגו אוצריא" width={80} height={80} loading="eager" fetchPriority="high" />
            </Link>
          </div>

          <h1 className="text-3xl font-bold text-center mb-2 text-on-surface">
            התחברות
          </h1>
          
          {callbackUrl && (
            <div className="mb-4 p-3 bg-warning-50 border border-warning-200 rounded-lg flex items-center gap-2 text-warning-800">
              <span className="material-symbols-outlined text-warning-600">info</span>
              <span className="text-sm font-medium">פעולה זו דורשת התחברות</span>
            </div>
          )}
          
          <p className="text-center text-on-surface/70 mb-8">
            ברוכים השבים לספריית אוצריא
          </p>

          {error && (
            <div className="mb-6 p-4 bg-danger-50 border border-danger-200 rounded-lg flex items-center gap-2 text-danger-700">
              <span className="material-symbols-outlined">error</span>
              <span className="text-sm font-medium">{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-6">
            <div>
              <label className="block text-sm font-medium text-on-surface mb-2">
                שם משתמש או אימייל
              </label>
              <div className="relative">
                <span className="material-symbols-outlined absolute right-3 top-3 text-on-surface/50">
                  person
                </span>
                <input
                  type="text"
                  required
                  autoFocus
                  onKeyDown={handleUsernameKeyDown}
                  value={formData.identifier}
                  onChange={(e) => setFormData({ ...formData, identifier: e.target.value })}
                  className="w-full pr-12 pl-4 py-3 border border-surface-variant rounded-lg focus:outline-none focus:ring-2 focus:ring-primary bg-background text-on-surface"
                  placeholder="שם משתמש או your@email.com"
                />
              </div>
            </div>

            <div>
              <div className="flex justify-between items-center mb-2">
                <label className="block text-sm font-medium text-on-surface">
                  סיסמה
                </label>
                <Link 
                  href="/library/auth/forgot-password" 
                  prefetch={false}
                  className="text-xs text-primary hover:text-accent font-medium transition-colors"
                >
                  שכחת סיסמה?
                </Link>
              </div>
              <div className="relative">
                <span className="material-symbols-outlined absolute right-3 top-3 text-on-surface/50">
                  lock
                </span>
                <input
                  type="password"
                  required
                  ref={passwordRef}
                  value={formData.password}
                  onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                  className="w-full pr-12 pl-4 py-3 border border-surface-variant rounded-lg focus:outline-none focus:ring-2 focus:ring-primary bg-background text-on-surface"
                  placeholder="••••••••"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full flex items-center justify-center gap-2 py-3 bg-primary text-on-primary rounded-lg font-medium hover:bg-accent transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {loading ? (
                <>
                  <Loader size="inline" decorative />
                  <span>מתחבר...</span>
                </>
              ) : (
                <>
                  <span className="material-symbols-outlined">login</span>
                  <span>התחבר</span>
                </>
              )}
            </button>
          </form>

          <GoogleSignInButton
            callbackUrl={getSafeCallbackUrl(callbackUrl)}
            withDivider
            serverEnabled={googleEnabled}
          />

          <div className="mt-6 text-center">
            <p className="text-on-surface/70">
              עדיין אין לך חשבון?{' '}
              <Link href="/library/auth/register" prefetch={false} className="text-primary font-medium hover:text-accent">
                הירשם עכשיו
              </Link>
            </p>
          </div>

          <div className="mt-6 text-center">
            <Link href="/library" prefetch={false} className="text-sm text-on-surface/60 hover:text-primary flex items-center justify-center gap-1">
              <span className="material-symbols-outlined text-sm">arrow_forward</span>
              <span>חזרה לדף הבית</span>
            </Link>
          </div>
        </div>
      </div>
  )
}
