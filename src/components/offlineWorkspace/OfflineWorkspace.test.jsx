import { test, expect, vi, afterEach } from 'vitest'
import { render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react'
const mocks = vi.hoisted(() => ({ auth: vi.fn(), fetch: vi.fn(), read: vi.fn(), assets: vi.fn(), prepare: vi.fn(), syncAll: vi.fn() }))
vi.mock('@/lib/offlineBooks/sync', () => ({ syncAll: mocks.syncAll }))
vi.mock('@/hooks/useRequireAuth', () => ({ useRequireAuth: mocks.auth }))
vi.mock('@/lib/offlineBooks/prepare', () => ({ offlineSupported: () => true }))
vi.mock('@/lib/offlineBooks/workspaceClient', () => ({ fetchWorkspace: mocks.fetch, readWorkspaceSnapshot: mocks.read, saveWorkspaceSnapshot: vi.fn(), prepareWorkspaceShell: vi.fn(), collectEditorAssets: mocks.assets, prepareWorkspacePage: mocks.prepare }))
vi.mock('./WorkspaceBookCard', () => ({ default: ({ book }) => <div>{book.name}</div> }))
import OfflineWorkspace from './OfflineWorkspace'
afterEach(() => { cleanup(); vi.clearAllMocks(); localStorage.clear() })
test('changing accounts immediately discards the previous account book list while the new request is pending', async () => {
  mocks.auth.mockReturnValue({ session: { user: { id: 'alice' } }, status: 'authenticated' })
  mocks.read.mockReturnValue(null)
  mocks.fetch.mockResolvedValueOnce({ user: { id: 'alice' }, books: [{ id: 'a', name: 'Alice private book', path: 'private', pages: [] }] })
  const view = render(<OfflineWorkspace />)
  await screen.findByText('Alice private book')
  mocks.fetch.mockImplementation(() => new Promise(() => {}))
  mocks.auth.mockReturnValue({ session: { user: { id: 'bob' } }, status: 'authenticated' })
  view.rerender(<OfflineWorkspace />)
  await waitFor(() => expect(screen.queryByText('Alice private book')).not.toBeInTheDocument())
})

test('manual sync shows progress then a result message; automatic sync stays quiet', async () => {
  mocks.auth.mockReturnValue({ session: { user: { id: 'alice' } }, status: 'authenticated' })
  mocks.read.mockReturnValue(null)
  mocks.fetch.mockResolvedValue({ user: { id: 'alice' }, books: [{ id: 'a', name: 'ספר', path: 'private', pages: [] }] })
  let finish
  mocks.syncAll.mockResolvedValueOnce({ attempted: 0, sent: 0, problems: 0, skipped: false }) // automatic, on load
  render(<OfflineWorkspace />)
  await screen.findByText('ספר')
  await waitFor(() => expect(mocks.syncAll).toHaveBeenCalledTimes(1))
  await waitFor(() => expect(screen.getByRole('button', { name: /סנכרון עכשיו/ })).toBeEnabled())
  expect(screen.queryByText(/הכול כבר מסונכרן|הסנכרון הושלם/)).not.toBeInTheDocument()
  mocks.syncAll.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  fireEvent.click(screen.getByRole('button', { name: /סנכרון עכשיו/ }))
  const busyButton = await screen.findByRole('button', { name: /מסנכרן/ })
  expect(busyButton).toHaveAttribute('aria-busy', 'true')
  finish({ attempted: 3, sent: 3, problems: 0, skipped: false })
  expect(await screen.findByText('הסנכרון הושלם: נשלחו 3 עמודים.')).toBeInTheDocument()
})
