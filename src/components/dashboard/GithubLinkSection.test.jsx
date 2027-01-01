import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import GithubLinkSection from './GithubLinkSection'

// הרכיב מוסתר כשהפיצ'ר כבוי (404), מציג מצב מקושר/לא מקושר, ומציג את תוצאת ההפניה מ-GitHub.

const json = (status, body) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }))

describe('GithubLinkSection', () => {
  beforeEach(() => {
    global.fetch = vi.fn()
    window.history.replaceState(null, '', '/library/dashboard')
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('דגל כבוי (404): לא מציג כלום', async () => {
    global.fetch.mockReturnValue(json(404, { error: 'לא נמצא' }))
    const { container } = render(<GithubLinkSection />)
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith('/api/user/github', expect.anything()))
    expect(container).toBeEmptyDOMElement()
  })

  it('לא מקושר: כפתור קישור שמבקש POST ומנווט לכתובת שהוחזרה', async () => {
    global.fetch
      .mockReturnValueOnce(json(200, { linked: false, login: null, linkedAt: null }))
      .mockReturnValueOnce(json(200, { url: 'https://github.com/login/oauth/authorize?x=1' }))
    const assign = vi.fn()
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, assign, search: '', pathname: '/library/dashboard' })
    render(<GithubLinkSection />)
    fireEvent.click(await screen.findByText('קישור חשבון GitHub'))
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://github.com/login/oauth/authorize?x=1'))
    expect(global.fetch).toHaveBeenLastCalledWith('/api/user/github/link', { method: 'POST' })
  })

  it('מקושר: מציג login וכפתור ניתוק', async () => {
    global.fetch.mockReturnValue(json(200, { linked: true, login: 'octo', linkedAt: '2026-11-27T00:00:00Z' }))
    render(<GithubLinkSection />)
    expect(await screen.findByText('@octo')).toBeInTheDocument()
    expect(screen.getByText('ניתוק')).toBeInTheDocument()
  })

  it('תוצאת הפניה taken: הודעה כללית, והפרמטרים מוסרים מהכתובת', async () => {
    window.history.replaceState(null, '', '/library/dashboard?github=error&reason=taken')
    global.fetch.mockReturnValue(json(200, { linked: false, login: null, linkedAt: null }))
    render(<GithubLinkSection />)
    expect(await screen.findByText('חשבון GitHub זה כבר מקושר למשתמש אחר באתר.')).toBeInTheDocument()
    expect(window.location.search).toBe('')
  })
})

it('developer connection page describes unconfigured OAuth instead of hiding the section', async () => {
  global.fetch = vi.fn().mockReturnValue(json(404, { error: 'לא נמצא' }))
  render(<GithubLinkSection showUnavailable />)
  expect(await screen.findByText(/פרטי OAuth חסרים/)).toBeInTheDocument()
})
