// התורים הפנימיים של אזור המפתחים: מפתח ומנהל כללי בלבד (התפקיד מה-DB, לא מה-JWT); בלי טוקן GitHub —
// "לא מוגדר" (אימות פתרונות) או הצילום המתוארך עם סימון (תור העברות); בלי שום בקשת רשת.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

const state = vi.hoisted(() => ({ session: null, dbRole: null }))
vi.mock('next-auth', () => ({ getServerSession: async () => state.session }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/db', () => ({ default: async () => {} }))
vi.mock('@/models/User', () => ({
  default: { findById: () => ({ select: () => ({ lean: async () => (state.dbRole ? { _id: 'u1', role: state.dbRole } : null) }) }) },
}))
vi.mock('@/lib/devhub/triageQueue', () => ({
  listDevhubTriageQueue: async () => ({
    total: 1,
    rows: [{ reportId: 'r-1', product: 'otzaria', type: 'crash', trigger: 'auto_crash', title: 'קריסה בפתיחת ספר', appVersion: '0.9.99', platform: 'windows',
      createdAt: '2026-11-28T00:00:00.000Z', bucket: 'publish-error', hasError: true, triageRuns: 0, linkedIssue: null, adminUrl: '/library/admin/app-reports/r-1' }],
  }),
}))

vi.mock('@/lib/devhub/logsQueue', () => ({
  APP_REPORTS_ADMIN: '/library/admin/app-reports',
  listDevhubLogReports: async () => ({
    total: 1,
    rows: [{ reportId: 'r-2', product: 'otzaria', type: 'crash', title: 'קריסה עם minidump', appVersion: '0.9.99', platform: 'windows',
      createdAt: '2026-11-28T00:00:00.000Z', issueNumber: 12, files: [{ kind: 'minidump', size: 10 }], adminUrl: '/library/admin/app-reports/r-2' }],
  }),
}))

import TriagePage from './triage/page'
import LogsPage from './logs/page'
import TransferPage from './transfer/page'
import ResolvedPage from './resolved/page'

describe('התורים הפנימיים', () => {
  const saved = process.env.GITHUB_DEVHUB_TOKEN
  let fetchSpy
  beforeEach(() => {
    delete process.env.GITHUB_DEVHUB_TOKEN
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no network in tests'))
    state.session = { user: { id: 'u1', role: 'developer' } }
  })
  afterEach(() => {
    if (saved === undefined) delete process.env.GITHUB_DEVHUB_TOKEN
    else process.env.GITHUB_DEVHUB_TOKEN = saved
    fetchSpy.mockRestore()
  })

  test.each([['user'], ['admin_books'], ['admin_ocr'], [null]])('תפקיד ב-DB %s — "אין הרשאה" בכל התורים הפנימיים', async (role) => {
    state.dbRole = role
    for (const Page of [TriagePage, TransferPage, ResolvedPage, LogsPage]) {
      const { unmount } = render(await Page())
      expect(screen.getByText('אין לך הרשאה למסך הזה')).toBeInTheDocument()
      unmount()
    }
  })

  test('JWT ישן עם developer אבל התפקיד הוסר ב-DB — אין הרשאה', async () => {
    state.dbRole = 'user'
    render(await TriagePage())
    expect(screen.getByText('אין לך הרשאה למסך הזה')).toBeInTheDocument()
  })

  const enableVisibleReports = () => {
    process.env.GITHUB_DEVHUB_TOKEN = 'test-report-queues'
    fetchSpy.mockResolvedValue({ status: 200, ok: true, headers: { get: () => null }, text: async () => JSON.stringify([{ name: 'otzaria', private: false, archived: false }]) })
  }

  test('דיווחים לטיפול (מפתח): קישור למסך הדיווח בניהול', async () => {
    state.dbRole = 'developer'
    enableVisibleReports()
    render(await TriagePage())
    expect(screen.getByRole('link', { name: 'קריסה בפתיחת ספר' })).toHaveAttribute('href', '/library/admin/app-reports/r-1')
    expect(screen.getAllByText('פתיחת ה-issue נכשלה').length).toBeGreaterThan(0)
  })

  test('תור העברות בלי טוקן מסתיר מידע היסטורי שלא אומת', async () => {
    state.dbRole = 'admin'
    render(await TransferPage())
    expect(screen.getByRole('heading', { name: 'תור העברות: לא מוגדר' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'תור העברות' })).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test('אימות פתרונות (מפתח) בלי טוקן — "לא מוגדר", בלי שורות', async () => {
    state.dbRole = 'developer'
    render(await ResolvedPage())
    expect(screen.getByRole('heading', { name: 'אימות פתרונות: לא מוגדר' })).toBeInTheDocument()
    expect(screen.queryByRole('listitem')).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test('לוגים ואבחון (מפתח): קישור לניהול דיווחי התוכנה ולמסך הדיווח; פנייה למדווח רק דרך המנגנון הקיים', async () => {
    state.dbRole = 'developer'
    enableVisibleReports()
    render(await LogsPage())
    expect(screen.getByRole('link', { name: 'ניהול דיווחי התוכנה' })).toHaveAttribute('href', '/library/admin/app-reports')
    expect(screen.getByRole('link', { name: 'קריסה עם minidump' })).toHaveAttribute('href', '/library/admin/app-reports/r-2')
    expect(screen.getByText(/שלח הודעה למדווח/)).toBeInTheDocument()
    expect(document.body.innerHTML).not.toMatch(/[a-z0-9._-]+@[a-z0-9-]+\.[a-z]/i)
  })

  test('תור העברות: כישלון בדיקת הרשאת המקור לא מציג צילום', async () => {
    state.dbRole = 'developer'
    process.env.GITHUB_DEVHUB_TOKEN = 'read-only-test-token'
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      render(await TransferPage())
      expect(screen.getByRole('heading', { name: 'תור העברות: GitHub אינו זמין כרגע' })).toBeInTheDocument()
      expect(screen.queryByRole('region', { name: 'תור העברות' })).toBeNull()
      expect(fetchSpy).toHaveBeenCalled()
    } finally { consoleSpy.mockRestore() }
  })

})
