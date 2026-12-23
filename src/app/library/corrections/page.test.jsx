// המונה שליד "בטיפולי": נראה גם כשלשונית אחרת פתוחה, מתעדכן בכל טעינה של הרשימה, ומוסתר ב-0.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import CorrectionsListPage from './page'

let mineCount
const listCalls = () => fetch.mock.calls.map(([url]) => String(url)).filter((url) => url.startsWith('/api/corrections/reports?'))
const mineTab = () => screen.getByRole('button', { name: /^בטיפולי/ })

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  vi.stubGlobal('fetch', vi.fn(async (url) => (String(url).startsWith('/api/corrections/reports?')
    ? { ok: true, status: 200, json: async () => ({ items: [], total: 0, mineCount }) }
    : { ok: false, status: 404, json: async () => ({}) })))
})
afterEach(() => vi.unstubAllGlobals())

describe('מונה הדיווחים שבטיפולי', () => {
  it('מוצג כשהלשונית הפתוחה היא אחרת, עם הסבר לקורא המסך', async () => {
    mineCount = 3
    render(<CorrectionsListPage />)
    expect(await screen.findByRole('button', { name: 'בטיפולי, 3 דיווחים ממתינים לטיפולך' })).toBeInTheDocument()
    expect(listCalls().every((url) => url.includes('view=queued'))).toBe(true)
    // רק ליד "בטיפולי" — לא ליד "פנויים ובטיפולי"
    expect(screen.getByRole('button', { name: 'פנויים ובטיפולי' })).toBeInTheDocument()
  })

  it('מתעדכן ברענון, ובלי דיווחים נעלם', async () => {
    mineCount = 1
    render(<CorrectionsListPage />)
    await waitFor(() => expect(mineTab()).toHaveAccessibleName(/דיווח אחד ממתין לטיפולך/))
    mineCount = 0
    fireEvent.click(screen.getByRole('button', { name: /רענון/ }))
    await waitFor(() => expect(mineTab()).toHaveAccessibleName('בטיפולי'))
    expect(mineTab()).toHaveTextContent(/^בטיפולי$/)
  })
})
