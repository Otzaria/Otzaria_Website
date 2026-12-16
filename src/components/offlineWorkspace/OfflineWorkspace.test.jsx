import { test, expect, vi, afterEach } from 'vitest'
import { render, screen, waitFor, cleanup } from '@testing-library/react'
const mocks = vi.hoisted(() => ({ auth: vi.fn(), fetch: vi.fn(), read: vi.fn(), assets: vi.fn(), prepare: vi.fn() }))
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
