// רענון חולף של הסשן (status: authenticated → loading → authenticated) אסור שיטען את העורך מחדש
// ("טוען..." במקום העורך, איבוד מצב העריכה) או יפתח שוב את חלון הנחיות העריכה. כך נראה הבאג
// שדווח: בכל חזרה לחלון. הגורם ב-useRequireAuth תוקן; כאן — שהעמוד עצמו לא תלוי בזה.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import EditPage from './page'
import { EDITOR_PREFS_STORAGE_KEY, serializeEditorPrefs } from '@/hooks/editorPrefs'

const auth = vi.hoisted(() => ({ status: 'authenticated', session: null }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useParams: () => ({ path: 'book', pageNumber: '3' }) }))
vi.mock('@/hooks/useRequireAuth', () => ({ useRequireAuth: () => ({ status: auth.status, session: auth.session }) }))
vi.mock('@/components/providers/DialogContext', () => ({ useDialog: () => ({ showAlert: vi.fn(), showConfirm: vi.fn() }) }))
vi.mock('@/components/providers/LoadingContext', () => ({ useLoading: () => ({ startLoading: vi.fn(), stopLoading: vi.fn() }) }))
vi.mock('@/hooks/useScanLines', () => ({ useScanLines: () => ({ size: [500, 700], profile: null, status: 'idle' }) }))
vi.mock('@/hooks/useAutoSave', () => ({ UNSAVED_LEAVE_MESSAGE: '', useAutoSave: () => ({ save: vi.fn(), saveNow: vi.fn(), flush: vi.fn(), status: 'saved' }) }))
vi.mock('@/hooks/useLocalWordBoxes', () => ({ useLocalWordBoxes: () => ({}), canStartLocalWordDetection: () => false }))
vi.mock('@/components/editor/modals/InfoDialog', () => ({
  default: ({ isOpen, onClose }) => isOpen ? <div role="dialog" aria-label="הנחיות עריכה"><button onClick={() => onClose(false)}>סגירת ההנחיות</button></div> : null,
}))

const session = () => ({ user: { id: 'u', _id: 'u', role: 'user', name: 'משתמש' }, expires: '2099-01-01T00:00:00.000Z' })
const pageData = { id: 'p', content: 'טקסט העמוד', thumbnail: '/uploads/page.jpg', status: 'in-progress', claimedById: 'u', twoColumns: false, rightColumn: '', leftColumn: '' }
const editorCalls = () => fetch.mock.calls.filter(([url]) => String(url).startsWith('/api/book/book/editor?'))
const preferenceCalls = () => fetch.mock.calls.filter(([url, options]) => url === '/api/user/preferences' && !options?.method)

beforeEach(() => {
  auth.status = 'authenticated'
  auth.session = session()
  localStorage.clear()
  localStorage.setItem(EDITOR_PREFS_STORAGE_KEY, serializeEditorPrefs({ textView: 'code' }))
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })
  vi.stubGlobal('fetch', vi.fn(async url => {
    const json = data => ({ ok: true, json: async () => data })
    if (String(url).startsWith('/api/book/book/editor?')) return json({ success: true, book: { name: 'ספר', totalPages: 10, editingInfo: { sections: [] } }, data: pageData })
    if (url === '/api/user/preferences') return json({ success: true, hiddenBooks: [] })
    if (url === '/api/user/saved-searches') return json({ success: true, savedSearches: [] })
    return json({ success: true })
  }))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); delete navigator.onLine })

test('a transient session refresh keeps the live editor and does not reopen the guidelines', async () => {
  const view = render(<EditPage />)
  const field = await screen.findByDisplayValue('טקסט העמוד')
  fireEvent.click(await screen.findByRole('button', { name: 'סגירת ההנחיות' }))
  expect(screen.queryByRole('dialog', { name: 'הנחיות עריכה' })).toBeNull()
  fireEvent.change(field, { target: { value: 'טקסט שהוקלד' } })

  auth.status = 'loading'
  view.rerender(<EditPage />)
  auth.status = 'authenticated'
  auth.session = session()
  view.rerender(<EditPage />)
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)) })

  expect(screen.queryByText('טוען...')).toBeNull()
  expect(screen.getByDisplayValue('טקסט שהוקלד')).toBe(field)
  expect(screen.queryByRole('dialog', { name: 'הנחיות עריכה' })).toBeNull()
  expect(editorCalls()).toHaveLength(1)
  expect(preferenceCalls()).toHaveLength(1)
})
