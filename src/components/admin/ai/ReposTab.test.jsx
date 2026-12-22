import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const { loadReposMock } = vi.hoisted(() => ({ loadReposMock: vi.fn() }))
vi.mock('./aiAdminApi', () => ({ loadRepos: loadReposMock }))

import ReposTab from './ReposTab'

const SETTINGS = { githubConfigured: true, githubTools: true, privateRepoAllowlist: ['secret-a', 'gone'] }

beforeEach(() => {
  loadReposMock.mockReset().mockResolvedValue({
    configured: true,
    repos: [
      { name: 'secret-a', private: true, archived: false, description: 'פרטי א', allowed: true },
      { name: 'secret-b', private: true, archived: true, description: null, allowed: false },
      { name: 'otzaria', private: false, archived: false, description: null, allowed: true },
    ],
    missing: ['gone'],
  })
})

describe('ReposTab', () => {
  it('רק פרטיים ברשימה, ציבוריים נספרים כ"מותרים תמיד", ומאגר שנעלם מוצג להסרה', async () => {
    render(<ReposTab settings={SETTINGS} onSave={vi.fn()} />)
    expect(await screen.findByRole('heading', { name: 'מאגרים פרטיים (2)' })).toBeInTheDocument()
    expect(screen.getByText(/מאגרים ציבוריים מותרים תמיד \(1 בארגון\)/)).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: /secret-a/ })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: /secret-b/ })).not.toBeChecked()
    expect(screen.getByText('בארכיון (קריאה בלבד)')).toBeInTheDocument()
    expect(screen.getByText('מאגרים ברשימה שלא נמצאו בארגון')).toBeInTheDocument()
  })

  it('סימון והסרה — נשמרת הרשימה החדשה', async () => {
    const onSave = vi.fn(async (patch) => ({ ...SETTINGS, privateRepoAllowlist: patch.privateRepoAllowlist }))
    const user = userEvent.setup()
    render(<ReposTab settings={SETTINGS} onSave={onSave} />)
    await user.click(await screen.findByRole('checkbox', { name: /secret-b/ }))
    await user.click(screen.getByRole('checkbox', { name: 'gone' }))
    await user.click(screen.getByRole('button', { name: 'שמור שינויים' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ privateRepoAllowlist: ['secret-a', 'secret-b'] }))
  })

  it('בלי חיבור ל-GitHub — הסבר, בלי בקשה', () => {
    render(<ReposTab settings={{ ...SETTINGS, githubConfigured: false }} onSave={vi.fn()} />)
    expect(screen.getByText('אין חיבור ל-GitHub')).toBeInTheDocument()
    expect(loadReposMock).not.toHaveBeenCalled()
  })
})
