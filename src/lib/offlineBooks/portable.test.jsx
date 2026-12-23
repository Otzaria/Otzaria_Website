import { JSDOM } from 'jsdom'
import { beforeEach, afterEach, test, expect, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import OfflineBookControl from '@/components/editor/v2/OfflineBookControl'
import { formatEditorPageContent } from '@/lib/editor/pageContent'
import { POST } from '@/app/api/page-content/route'
import { parseBackup, restoreBackup } from './backup'
import { buildPortablePage, downloadPortablePage } from './portable'
import { pageKey, readRecord, writeRecord } from './store'
import { syncRecord } from './sync'

// השרת: הראוט האמיתי מול עמוד יחיד בזיכרון (בלי MongoDB)
const db = vi.hoisted(() => ({ page: null, book: { _id: 'b', slug: 'ספר' } }))
vi.mock('@/lib/db', () => ({ default: vi.fn() }))
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'u', role: 'user' } }) }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/models/Book', () => ({ default: { findOne: async () => db.book, findById: async () => db.book } }))
vi.mock('@/models/Page', () => ({ default: {
  findOne: async () => ({ ...db.page, toObject: () => ({ ...db.page }) }),
  findOneAndUpdate: async (_query, update) => (db.page = { ...db.page, ...update }),
} }))

const key = pageKey('u', 'ספר', 3)
const SCAN = 'data:image/png;base64,c2Nhbg=='
const prepare = () => writeRecord({ version: 1, key, user: { id: 'u', name: 'משתמש' }, bookPath: 'ספר', pageNumber: 3,
  book: { name: 'ספר' }, data: formatEditorPageContent(db.page), baseVersion: formatEditorPageContent(db.page).contentVersion,
  cacheName: 'copy', href: '/x', draft: null, problem: null })

// המחשב השני: דפדפן נפרד שפותח את הקובץ בלבד, בלי רשת ובלי דבר מהמחשב הראשון
function openElsewhere(html, url = 'file:///C:/page.html') {
  const downloads = []
  const { window } = new JSDOM(html, { url, runScripts: 'dangerously', beforeParse(win) {
    win.URL.createObjectURL = blob => { downloads.push(blob); return 'blob:result' }
    win.URL.revokeObjectURL = () => {}
    win.HTMLAnchorElement.prototype.click = () => {}
  } })
  const read = blob => new Promise(resolve => { const reader = new window.FileReader(); reader.onload = () => resolve(reader.result); reader.readAsText(blob) })
  return { window, areas: [...window.document.querySelectorAll('textarea')],
    type(area, value) { area.value = value; area.dispatchEvent(new window.Event('input')) },
    result() { window.document.getElementById('save').click(); return read(downloads.at(-1)) } }
}

beforeEach(() => {
  localStorage.clear()
  db.page = { _id: 'p', book: 'b', pageNumber: 3, status: 'in-progress', claimedBy: 'u', imagePath: '/uploads/3.png', isTwoColumns: true,
    content: '', rightColumn: 'ימין </script><b>מודגש</b>', leftColumn: 'שמאל', rightColumnName: 'פנים', leftColumnName: 'פירוש' }
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: vi.fn(async (_key, options, callback) => callback ? callback({}) : options()) } })
  vi.stubGlobal('fetch', vi.fn(async (url, options) => POST(new Request(new URL(url, 'https://site.test'), { method: 'POST', body: options.body }))))
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear(); delete navigator.locks })

test('a page edited in the exported file on a never-connected computer returns through the existing backup restore and syncs', async () => {
  const elsewhere = openElsewhere(buildPortablePage(prepare(), SCAN, 'export-1'))
  expect(elsewhere.window.document.getElementById('scan').src).toBe(SCAN)
  expect(elsewhere.areas.map(area => area.value)).toEqual(['ימין </script><b>מודגש</b>', 'שמאל'])
  elsewhere.type(elsewhere.areas[0], 'ימין מתוקן')
  const result = await elsewhere.result()

  localStorage.clear() // בחדר המחשבים נתוני הדפדפן נמחקו: מכינים שוב את העמוד ומשחזרים
  prepare()
  await restoreBackup(key, parseBackup(result, { userId: 'u', bookPath: 'ספר', pageNumber: 3 }))
  expect(await syncRecord(key)).toBe(true)
  expect(db.page).toMatchObject({ rightColumn: 'ימין מתוקן', leftColumn: 'שמאל', isTwoColumns: true, status: 'in-progress' })
  expect(readRecord(key).draft).toBeNull()
})

test('a result made against an older server version stops as a conflict and overwrites nothing', async () => {
  const elsewhere = openElsewhere(buildPortablePage(prepare(), SCAN, 'export-1'))
  elsewhere.type(elsewhere.areas[1], 'שמאל מתוקן')
  db.page.leftColumn = 'תיקון אחר באתר'
  prepare()
  await restoreBackup(key, parseBackup(await elsewhere.result(), { userId: 'u', bookPath: 'ספר', pageNumber: 3 }))
  expect(await syncRecord(key)).toBe(false)
  expect(db.page.leftColumn).toBe('תיקון אחר באתר')
  expect(readRecord(key)).toMatchObject({ problem: { code: 'OFFLINE_CONFLICT' }, draft: { leftColumn: 'שמאל מתוקן' } })
})

test('the exported file warns before losing work, and resumes only its own saved work', () => {
  const html = buildPortablePage(prepare(), SCAN, 'export-1')
  const closing = window => { const event = new window.Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented }
  const blocked = openElsewhere(html) // jsdom חוסם localStorage ב-file://, כמו דפדפן שחוסם אחסון
  expect(closing(blocked.window)).toBe(false)
  blocked.type(blocked.areas[0], 'שינוי')
  expect(blocked.window.document.getElementById('status').textContent).toContain('אינו שומר')
  expect(closing(blocked.window)).toBe(true)
  blocked.window.document.getElementById('save').click()
  expect(closing(blocked.window)).toBe(false)

  const saved = openElsewhere(html, 'https://disk.test/')
  saved.type(saved.areas[0], 'שינוי')
  const stored = saved.window.localStorage.getItem('otzaria:portable-page:export-1')
  const reopen = id => openElsewhere(buildPortablePage(readRecord(key), SCAN, id).replace('<body>',
    `<body><script>localStorage.setItem('otzaria:portable-page:export-1', ${JSON.stringify(stored)})</script>`), 'https://disk.test/').areas[0].value
  expect(reopen('export-1')).toBe('שינוי')
  expect(reopen('export-2')).toBe(db.page.rightColumn)
})

test('the page editor exports the prepared copy with its scan, and refuses while edits are unsynced', async () => {
  const record = prepare()
  const match = vi.fn(async () => ({ blob: async () => new Blob(['scan'], { type: 'image/png' }) }))
  vi.stubGlobal('caches', { open: vi.fn(async () => ({ match })) })
  let file, name
  vi.spyOn(URL, 'createObjectURL').mockImplementation(blob => { file = blob; return 'blob:file' })
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { name = this.download })
  const offline = { enabled: true, connected: true, record, backupRecord: () => record, records: () => [], holdsEditLock: () => true }
  render(<OfflineBookControl offline={offline} user={{ id: 'u' }} bookPath="ספר" pageNumber={3} book={record.book} pageData={record.data} snapshot={() => record.data} />)
  fireEvent.click(screen.getByRole('button', { name: 'ניהול עמודים אופליין' }))
  fireEvent.click(screen.getByRole('button', { name: 'קובץ לעריכה במחשב אחר' }))
  await waitFor(() => expect(name).toBe('אוצריא-ספר-3-לעריכה.html'))
  expect(caches.open).toHaveBeenCalledWith('copy')
  expect(match).toHaveBeenCalledWith(new URL('/uploads/3.png', location.origin).href)
  const reader = new FileReader()
  const html = await new Promise(resolve => { reader.onload = () => resolve(reader.result); reader.readAsText(file) })
  expect(openElsewhere(html).window.document.getElementById('scan').src).toBe(SCAN)
  await expect(downloadPortablePage({ ...record, draft: record.data })).rejects.toThrow('טרם סונכרנו')
})
