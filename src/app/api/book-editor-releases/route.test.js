// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GET } from './route'

let fetchMock
beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })
const respond = (data) => fetchMock.mockResolvedValue(Response.json(data))

it('מחזיר את הגרסה והקבצים עם מטמון ציבורי', async () => {
  respond([
    { tag_name: 'other-v2.0.0', assets: [] },
    {
      tag_name: 'desktop-v1.1.0',
      html_url: 'https://github.com/release/desktop-v1.1.0',
      assets: [{ name: 'otzaria-book-editor-1.1.0-win-x64.exe', browser_download_url: 'https://downloads.example/x64.exe', size: 7 }],
    },
  ])
  const response = await GET()
  expect(response.status).toBe(200)
  expect(response.headers.get('Cache-Control')).toBe('public, max-age=300, stale-while-revalidate=1200')
  expect(await response.json()).toEqual({
    version: '1.1.0',
    releaseUrl: 'https://github.com/release/desktop-v1.1.0',
    files: [{ platform: 'windows', usage: 'installed', arch: 'x64', format: 'exe', url: 'https://downloads.example/x64.exe', size: 7 }],
  })
})

it('מחפש גרסת עורך גם בעמוד הבא ועוצר כשמצא אותה', async () => {
  fetchMock
    .mockResolvedValueOnce(Response.json([{ tag_name: 'other-v2.0.0' }], {
      headers: { Link: '<https://api.github.com/repos/Otzaria/Otzaria_Website/releases?per_page=20&page=2>; rel="next"' },
    }))
    .mockResolvedValueOnce(Response.json([{ tag_name: 'desktop-v1.1.0', assets: [] }]))
  const response = await GET()
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ version: '1.1.0' })
  expect(fetchMock.mock.calls.map(([url]) => new URL(url).searchParams.get('page'))).toEqual(['1', '2'])
})

it('404 בלי מטמון כשאין גרסה של עורך הספרים', async () => {
  respond([{ tag_name: 'other-v2.0.0', assets: [] }])
  const response = await GET()
  expect(response.status).toBe(404)
  expect(response.headers.get('Cache-Control')).toBeNull()
})

it.each([
  ['מגבלת קצב', () => fetchMock.mockResolvedValue({ ok: false, status: 429 })],
  ['רשת', () => fetchMock.mockRejectedValue(new Error('refused'))],
  ['מבנה לא צפוי', () => respond({ message: 'oops' })],
])('500 בלי מטמון: %s', async (_name, arrange) => {
  arrange()
  const response = await GET()
  expect(response.status).toBe(500)
  expect(response.headers.get('Cache-Control')).toBeNull()
})
