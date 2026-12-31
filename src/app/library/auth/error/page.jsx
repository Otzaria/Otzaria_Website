import Link from 'next/link'
import Image from 'next/image'
import { libraryTitle } from '@/lib/pageTitle'

export const metadata = { title: libraryTitle('שגיאה בהתחברות') }

// Server Component: הודעת השגיאה נגזרת מ-?error= כבר בשרת. בעבר זה היה 'use client'
// עם useSearchParams בתוך Suspense — ה-HTML הכיל רק "טוען..." והתוכן הופיע אחרי
// הורדת ה-JS וה-hydration (LCP כשנייה אחרי FCP במובייל).
export default async function AuthErrorPage({ searchParams }) {
  const params = await searchParams
  const rawError = params?.error
  const error = Array.isArray(rawError) ? rawError[0] : rawError

  const errorMessages = {
    Configuration: 'שגיאה בהגדרות השרת',
    AccessDenied: 'הגישה נדחתה',
    Verification: 'שגיאה באימות',
    Default: 'אירעה שגיאה בהתחברות',
    GoogleNoAccount: 'לא נמצא חשבון רשום עם כתובת המייל של חשבון ה-Google. ניתן להתחבר עם Google רק לחשבון קיים — יש להירשם תחילה, או להתחבר עם חשבון Google אחר.',
    GoogleEmailNotVerified: 'כתובת המייל בחשבון ה-Google אינה מאומתת אצל Google, ולכן לא ניתן להתחבר באמצעותה.',
    GoogleAmbiguousAccount: 'נמצאו כמה חשבונות עם כתובת מייל זו. יש להתחבר עם שם משתמש וסיסמה.',
  }
  const isNoAccount = error === 'GoogleNoAccount'

  const errorMessage = (error && Object.hasOwn(errorMessages, error) && errorMessages[error]) || errorMessages.Default

  return (
    <main id="main-content" className="min-h-screen flex items-center justify-center px-4 py-12 bg-gradient-to-bl from-primary-container via-background to-secondary-container">
      <div className="w-full max-w-md">
        <div className="glass-strong rounded-2xl p-8 shadow-2xl text-center">
          <div className="flex justify-center mb-6">
            <Link href="/library">
              <Image src="/logo.png" alt="לוגו אוצריא" width={80} height={80} />
            </Link>
          </div>

          <span className="material-symbols-outlined text-6xl text-danger-500 mb-4 block">
            error
          </span>

          <h1 className="text-3xl font-bold mb-4 text-on-surface">
            שגיאה בהתחברות
          </h1>

          <p className="text-on-surface/70 mb-8">
            {errorMessage}
          </p>

          <div className="space-y-4">
            <Link 
              href="/auth/login"
              className="flex items-center justify-center gap-2 w-full py-3 bg-primary text-on-primary rounded-lg font-medium hover:bg-accent transition-all"
            >
              <span className="material-symbols-outlined">login</span>
              <span>נסה שוב</span>
            </Link>

            {isNoAccount && (
              <Link
                href="/library/auth/register"
                className="flex items-center justify-center gap-2 w-full py-3 border border-primary text-primary rounded-lg font-medium hover:bg-primary-container transition-all"
              >
                <span className="material-symbols-outlined">person_add</span>
                <span>הרשמה</span>
              </Link>
            )}

            <Link 
              href="/library"
              className="flex items-center justify-center gap-2 w-full py-3 border border-primary text-primary rounded-lg font-medium hover:bg-primary-container transition-all"
            >
              <span className="material-symbols-outlined">home</span>
              <span>חזרה לדף הבית</span>
            </Link>
          </div>
        </div>
      </div>
    </main>
  )
}
