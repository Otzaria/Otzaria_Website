import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { parseBookEditorAssets } from '@/lib/bookEditorDownloads'
import BookEditorDownloadBanner from './BookEditorDownloadBanner'
import BookEditorDownloadDialog from './BookEditorDownloadDialog'

const NAMES = [
  'linux-x64-portable.zip', 'linux-x64.AppImage', 'linux-x64.deb', 'mac-universal.dmg',
  'win-arm64-portable.zip', 'win-arm64.exe', 'win-x64-portable.zip', 'win-x64.exe',
]
const FILES = parseBookEditorAssets(NAMES.map((name) => ({
  name: `otzaria-book-editor-1.1.0-${name}`, browser_download_url: `https://downloads.example/${name}`, size: 1_300_000,
})))

function mockDevice(userAgent, platform, maxTouchPoints = 0, userAgentData) {
  vi.stubGlobal('navigator', { userAgent, platform, maxTouchPoints, userAgentData })
}
const WINDOWS = ['Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Win32']

const links = () => screen.getAllByRole('link').map((link) => link.getAttribute('href'))
const choose = (name) => fireEvent.click(screen.getByRole('radio', { name }))

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true, json: async () => ({ version: '1.1.0', releaseUrl: 'https://github.com/r', files: FILES }),
  }))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('BookEditorDownloadDialog', () => {
  it('לפני התשובה אין קישורי הורדה', () => {
    mockDevice(...WINDOWS)
    render(<BookEditorDownloadDialog onClose={() => {}} />)
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('Windows: "במחשב הזה" מציע התקנה, ו"במחשב אחר" מציע גרסה ניידת', async () => {
    mockDevice(...WINDOWS)
    render(<BookEditorDownloadDialog onClose={() => {}} />)
    choose(/במחשב הזה/)
    expect((await screen.findAllByText('קובץ התקנה ל-Windows'))[0]).toBeInTheDocument()
    expect(screen.getByText('זיהינו שהמחשב הזה הוא Windows')).toBeInTheDocument()
    expect(links()).toEqual(['https://downloads.example/win-x64.exe'])
    const alternatives = screen.getByRole('button', { name: 'קבצים נוספים' })
    alternatives.focus()
    fireEvent.keyDown(alternatives, { key: 'Tab' })
    expect(screen.getByRole('button', { name: 'סגירה' })).toHaveFocus()
    fireEvent.click(alternatives)
    expect(links()).toEqual(['https://downloads.example/win-x64.exe', 'https://downloads.example/win-arm64.exe'])

    choose(/במחשב אחר, או בכמה מחשבים/)
    expect(links()).toEqual(['https://downloads.example/win-x64-portable.zip', 'https://downloads.example/win-arm64-portable.zip'])
    expect(screen.getByText(/חלץ הכל/)).toBeInTheDocument()
  })

  it('הורדה למערכת אחרת: Linux, ול-Mac בלי גרסה ניידת — התקנה עם הסבר', async () => {
    mockDevice(...WINDOWS)
    render(<BookEditorDownloadDialog onClose={() => {}} />)
    choose(/במחשב אחר, או בכמה מחשבים/)
    await waitFor(() => expect(links()).toHaveLength(1))
    fireEvent.click(screen.getByRole('button', { name: /הורדה למערכת אחרת/ }))
    choose('Linux')
    expect(links()).toEqual(['https://downloads.example/linux-x64-portable.zip'])
    choose('Mac')
    expect(links()).toEqual(['https://downloads.example/mac-universal.dmg'])
    expect(screen.getByText('ל-Mac אין גרסה ניידת')).toBeInTheDocument()
  })

  it('Windows עם ARM מקבל את קובץ ARM כשהדפדפן מדווח על המעבד', async () => {
    mockDevice(...WINDOWS, 0, { getHighEntropyValues: vi.fn().mockResolvedValue({ architecture: 'arm', bitness: '64' }) })
    render(<BookEditorDownloadDialog onClose={() => {}} />)
    choose(/במחשב הזה/)
    await waitFor(() => expect(links()).toEqual(['https://downloads.example/win-arm64.exe']))
    fireEvent.click(screen.getByRole('button', { name: 'קבצים נוספים' }))
    expect(links()).toEqual(['https://downloads.example/win-arm64.exe', 'https://downloads.example/win-x64.exe'])
    expect(screen.getByText(/WebView2 111/)).toBeInTheDocument()
  })

  it('טלפון: אין ברירת מחדל להורדה לפני בחירת מערכת', async () => {
    mockDevice('Mozilla/5.0 (Linux; Android 14) Mobile', 'Linux armv8l', 5)
    render(<BookEditorDownloadDialog onClose={() => {}} />)
    expect(screen.getByText(/התוכנה פועלת במחשב בלבד/)).toBeInTheDocument()
    choose(/במחשב אחד קבוע/)
    expect(screen.getByRole('radiogroup', { name: /איזו מערכת/ })).toBeInTheDocument()
    expect(screen.queryByText(/זיהינו/)).not.toBeInTheDocument()
    expect(screen.getAllByRole('radio', { checked: true }).map((radio) => radio.value)).toEqual(['installed'])
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    choose('Mac')
    expect(await screen.findByRole('link', { name: /קובץ התקנה ל-Mac/ })).toHaveAttribute('href', 'https://downloads.example/mac-universal.dmg')
  })

  it('כשל בטעינה: קישור לדף ההורדות', async () => {
    mockDevice(...WINDOWS)
    fetch.mockResolvedValue({ ok: false, status: 500, json: async () => ({ error: 'x' }) })
    render(<BookEditorDownloadDialog onClose={() => {}} />)
    choose(/במחשב הזה/)
    const alert = await screen.findByRole('alert')
    expect(within(alert).getByRole('link', { name: /לדף ההורדות/ })).toHaveAttribute('href', 'https://github.com/Otzaria/Otzaria_Website/releases')
  })
})

describe('BookEditorDownloadBanner', () => {
  it('הכפתור פותח את החלון', async () => {
    mockDevice(...WINDOWS)
    render(<BookEditorDownloadBanner />)
    fireEvent.click(screen.getByRole('button', { name: /הורדה של התוכנה/ }))
    expect(await screen.findByRole('dialog', { name: 'עריכת ספרים בלי אינטרנט' })).toBeInTheDocument()
  })

  it('לא מוצג בתוך התוכנה עצמה', () => {
    vi.stubGlobal('otzariaDesktop', { version: '1.1.0' })
    render(<BookEditorDownloadBanner />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})
