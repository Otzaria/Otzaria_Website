import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

// מצב ה-session המדומה: חנות חיצונית קטנה, כדי ש-signIn המדומה יוכל להפוך את
// הסטטוס ל-authenticated באמצע הקריאה — כמו next-auth 4, שמרענן את ה-session
// (_getSession({ event: 'storage' })) לפני ש-signIn חוזר.
const session = vi.hoisted(() => {
  let status = 'unauthenticated'
  const listeners = new Set()
  return {
    get: () => status,
    set: (next) => {
      status = next
      listeners.forEach((l) => l())
    },
    subscribe: (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
  }
})

const signIn = vi.fn()

vi.mock('next-auth/react', async () => {
  const { useSyncExternalStore } = await vi.importActual('react')
  return {
    useSession: () => ({ status: useSyncExternalStore(session.subscribe, session.get) }),
    signIn: (...args) => signIn(...args),
  }
})

vi.mock('next/image', () => ({
  default: ({ src, alt }) => <img src={src} alt={alt} />,
}))

vi.mock('@/components/auth/GoogleSignInButton', () => ({ default: () => null }))

import LoginForm from './LoginForm'

const tick = () => new Promise((r) => setTimeout(r, 0))

async function fillAndSubmit() {
  const user = userEvent.setup()
  await user.type(screen.getByPlaceholderText('שם משתמש או your@email.com'), 'moshe')
  await user.type(screen.getByPlaceholderText('••••••••'), 'secret')
  await user.click(screen.getByRole('button', { name: /התחבר$/ }))
}

describe('LoginForm — ניתוב אחרי התחברות', () => {
  let assign

  beforeEach(() => {
    session.set('unauthenticated')
    signIn.mockReset()
    assign = vi.fn()
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, assign })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('התחברות מוצלחת שבה הסטטוס הופך ל-authenticated בתוך signIn — ניווט אחד בלבד', async () => {
    signIn.mockImplementation(async () => {
      // next-auth מרענן את ה-session לפני ש-signIn חוזר: ה-effect של הרכיב רץ כאן
      session.set('authenticated')
      await tick()
      await tick()
      return { ok: true, status: 200, error: null, url: '/library/dashboard' }
    })

    render(<LoginForm callbackUrl="/library/books" />)
    await fillAndSubmit()

    await waitFor(() => expect(signIn).toHaveBeenCalledTimes(1))
    await tick()
    await tick()

    expect(assign).toHaveBeenCalledTimes(1)
    expect(assign).toHaveBeenCalledWith('/library/books')
  })

  it('משתמש שכבר מחובר בטעינה — ניווט אחד ליעד הבטוח', async () => {
    session.set('authenticated')
    render(<LoginForm callbackUrl="//evil.com" />)
    await tick()

    expect(assign).toHaveBeenCalledTimes(1)
    expect(assign).toHaveBeenCalledWith('/library/dashboard')
    expect(screen.getByRole('status')).toBeInTheDocument()
  })

  it('התחברות שנכשלה — אין ניווט, מוצגת שגיאה, וניסיון חוזר מוצלח עדיין מנווט', async () => {
    signIn.mockResolvedValueOnce({ ok: false, status: 401, error: 'CredentialsSignin', url: null })

    render(<LoginForm />)
    await fillAndSubmit()

    expect(await screen.findByText('שם משתמש או סיסמה שגויים')).toBeInTheDocument()
    expect(assign).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /התחבר$/ })).toBeEnabled()

    // כישלון לא "נועל" את הניתוב: ניסיון שני מצליח מנווט פעם אחת
    signIn.mockResolvedValueOnce({ ok: true, status: 200, error: null, url: '/library/dashboard' })
    await userEvent.setup().click(screen.getByRole('button', { name: /התחבר$/ }))

    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1))
    expect(assign).toHaveBeenCalledWith('/library/dashboard')
  })

  it('שגיאת רשת ב-signIn — אין ניווט ומוצגת הודעת שגיאה', async () => {
    signIn.mockRejectedValueOnce(new Error('network'))

    render(<LoginForm />)
    await fillAndSubmit()

    expect(await screen.findByText('שגיאה בהתחברות')).toBeInTheDocument()
    expect(assign).not.toHaveBeenCalled()
  })
})
