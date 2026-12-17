import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_EDITOR_PREFS, EDITOR_PREFS_STORAGE_KEY, serializeEditorPrefs } from '@/hooks/editorPrefs'
import ExamplePageViewer from './page'

const state = vi.hoisted(() => ({ mobile: false }))
vi.mock('next/navigation', () => ({ useParams: () => ({ path: 'example-book' }) }))
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: (query) => state.mobile && query === '(max-width: 767px)' }))
vi.mock('@/components/editor/ImagePanel', () => ({ default: () => <div data-testid="scan" /> }))

const example = {
  success: true, bookName: 'ספר לדוגמה', pageNumber: 12, image: '/scan.png',
  text: { content: 'טקסט <b>מודגש</b>', twoColumns: false }
}

beforeEach(() => {
  state.mobile = false
  localStorage.clear()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => example }))
})
afterEach(() => vi.unstubAllGlobals())

describe('example viewer', () => {
  it('resets display preferences locally without changing the editor text view', async () => {
    localStorage.setItem(EDITOR_PREFS_STORAGE_KEY, serializeEditorPrefs({ ...DEFAULT_EDITOR_PREFS, textView: 'code', theme: 'evening' }))
    render(<ExamplePageViewer />)
    await screen.findByRole('heading', { name: example.bookName })
    fireEvent.click(screen.getByRole('button', { name: 'תצוגה ונוחות עיניים' }))
    fireEvent.click(screen.getByRole('button', { name: 'החזרת ברירות המחדל' }))
    await waitFor(() => expect(document.querySelector('[data-rich-textarea]')).not.toBeNull())
    const stored = JSON.parse(localStorage.getItem(EDITOR_PREFS_STORAGE_KEY)).prefs
    expect(stored.textView).toBe('code')
    expect(stored.theme).toBe(DEFAULT_EDITOR_PREFS.theme)
  })

  it('keeps scan zoom controls available on a touch-sized screen', async () => {
    state.mobile = true
    render(<ExamplePageViewer />)
    await screen.findByRole('heading', { name: example.bookName })
    expect(screen.getByRole('button', { name: 'הגדלת הצילום' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'הקטנת הצילום' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'התאמה לרוחב' })).toBeInTheDocument()
  })
})
