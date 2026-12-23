import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import ModelTrainingPanel from './ModelTrainingPanel'
const m = { fetch: vi.fn() }
const response = data => new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } })
const book = { id: 'a'.repeat(24), name: 'ספר לדוגמה' }
afterEach(() => vi.unstubAllGlobals())
beforeEach(() => {
  sessionStorage.clear(); vi.resetAllMocks(); vi.stubGlobal('fetch', m.fetch)
  m.fetch.mockImplementation(async (url, options) => {
    if (options?.method === 'POST') return response({ job: { id: 'job', status: 'queued' } })
    return response({ enabled: true, jobs: [] })
  })
})
it('requires explicit acknowledgement and queues training rather than an OCR request', async () => {
  render(<ModelTrainingPanel book={book} />)
  const submit = await screen.findByRole('button', { name: 'שלח את חמשת העמודים והטקסט לאימון' })
  expect(submit).toBeDisabled()
  fireEvent.click(screen.getByLabelText('בדקתי שהטקסט בחמשת העמודים תואם לסריקות, ואני מאשר/ת אימון והמתנה של עבודות הזיהוי'))
  fireEvent.change(screen.getByLabelText('כתב'), { target: { value: 'rashi' } })
  await waitFor(() => expect(submit).toBeEnabled())
  fireEvent.click(submit)
  await waitFor(() => expect(m.fetch.mock.calls.some(([, o]) => o?.method === 'POST')).toBe(true))
  const [url, options] = m.fetch.mock.calls.find(([, o]) => o?.method === 'POST')
  expect(url).toBe('/api/admin/model-training')
  expect(JSON.parse(options.body)).toMatchObject({ bookId: book.id, pageNumbers: [1,2,3,4,5], script: 'rashi', epochs: 4, approved: true })
  expect(await screen.findByText('בקשת האימון נשמרה. אפשר לצאת מהמסך.')).toBeVisible()
  expect(m.fetch.mock.calls.some(([u]) => u.includes('/ocr/start'))).toBe(false)
})
it('selects no script by default and keeps sending blocked until one is chosen', async () => {
  render(<ModelTrainingPanel book={book} />)
  const submit = await screen.findByRole('button', { name: 'שלח את חמשת העמודים והטקסט לאימון' })
  const script = screen.getByLabelText('כתב')
  expect(script).toHaveValue('')
  fireEvent.click(screen.getByLabelText('בדקתי שהטקסט בחמשת העמודים תואם לסריקות, ואני מאשר/ת אימון והמתנה של עבודות הזיהוי'))
  await waitFor(() => expect(screen.getByLabelText('בדקתי שהטקסט בחמשת העמודים תואם לסריקות, ואני מאשר/ת אימון והמתנה של עבודות הזיהוי')).toBeChecked())
  expect(submit).toBeDisabled()
  fireEvent.change(script, { target: { value: 'square' } })
  await waitFor(() => expect(submit).toBeEnabled())
  expect(m.fetch.mock.calls.some(([, o]) => o?.method === 'POST')).toBe(false)
})
it('offers the frozen five pages for download only while the archive still exists, even with remote training off', async () => {
  const job = { id: 'c'.repeat(24), status: 'completed', active: false, script: 'square', bookId: book.id }
  m.fetch.mockImplementation(async () => response({ enabled: false, jobs: [{ ...job, downloadable: true }, { ...job, id: 'd'.repeat(24), downloadable: false }] }))
  render(<ModelTrainingPanel book={book} />)
  const links = await screen.findAllByRole('link', { name: 'הורד את חמשת העמודים והטקסט המתוקן (ZIP)' })
  expect(links).toHaveLength(1)
  expect(links[0]).toHaveAttribute('href', `/api/admin/model-training/${job.id}/download`)
})
it('keeps the same id on a network retry and never treats completion of tagging as automatic approval', async () => {
  m.fetch.mockImplementation(async (url, options) => {
    if (options?.method === 'POST') throw new Error('אין חיבור')
    return response({ enabled: true, jobs: [] })
  })
  render(<ModelTrainingPanel book={book} />)
  fireEvent.click(screen.getByLabelText('בדקתי שהטקסט בחמשת העמודים תואם לסריקות, ואני מאשר/ת אימון והמתנה של עבודות הזיהוי'))
  fireEvent.change(screen.getByLabelText('כתב'), { target: { value: 'square' } })
  const button = screen.getByRole('button', { name: 'שלח את חמשת העמודים והטקסט לאימון' })
  await waitFor(() => expect(button).toBeEnabled())
  fireEvent.click(button); await screen.findByRole('alert')
  fireEvent.click(button)
  await waitFor(() => expect(m.fetch.mock.calls.filter(([, o]) => o?.method === 'POST')).toHaveLength(2))
  const bodies = m.fetch.mock.calls.filter(([, o]) => o?.method === 'POST').map(([, o]) => JSON.parse(o.body))
  expect(bodies[0].requestId).toBe(bodies[1].requestId)
  expect(bodies[0].approved).toBe(true)
})

it.each([false, true])('shows the follow-up OCR link according to book access (%s)', async canRunBookOcr => {
  const job = { id: 'c'.repeat(24), status: 'completed', active: false, script: 'square', bookId: book.id, activated: true }
  m.fetch.mockImplementation(async () => response({ enabled: true, jobs: [job] }))
  render(<ModelTrainingPanel book={book} canRunBookOcr={canRunBookOcr} />)
  await screen.findByText(/מודל הספר מוכן לזיהוי יתר העמודים/)
  const link = screen.queryByRole('link', { name: /לזיהוי יתר העמודים/ })
  if (canRunBookOcr) expect(link).toHaveAttribute('href', `/library/admin/books?book=${book.id}&view=ocr`)
  else expect(link).toBeNull()
})

it('loads the book picker through the shared HTTP client when no book is supplied', async () => {
  m.fetch.mockImplementation(async url => response(url.endsWith('/books') ? { books: [book] } : { enabled: true, jobs: [] }))
  render(<ModelTrainingPanel />)
  expect(await screen.findByRole('option', { name: book.name })).toHaveValue(book.id)
  expect(m.fetch.mock.calls.map(([url]) => url)).toContain('/api/admin/model-training')
  expect(screen.queryByRole('alert')).toBeNull()
})

it('shows a Hebrew fallback when the training endpoint returns an unexpected error', async () => {
  m.fetch.mockImplementation(async () => new Response('Internal Server Error', { status: 500 }))
  render(<ModelTrainingPanel book={book} />)
  expect(await screen.findByRole('alert')).toHaveTextContent('לא הצלחנו לטעון את עבודות האימון.')
})

it('resumes preparing the saved selection with a JSON object at the HTTP boundary', async () => {
  const job = { id: 'c'.repeat(24), status: 'preparing', active: true, bookId: book.id,
    requestId: 'saved-training-request', script: 'rashi', epochs: 3, selection: { pageNumbers: [2,4,6,8,10], approved: true } }
  m.fetch.mockImplementation(async (url, options) => response(options?.method === 'POST'
    ? { preparing: true, job } : { enabled: true, jobs: [job] }))
  render(<ModelTrainingPanel book={book} />)
  fireEvent.click(await screen.findByRole('button', { name: 'המשך הכנת חומר האימון' }))
  await screen.findByText('הכנת החומר עדיין בתהליך. אפשר להמשיך אותה מהרשימה אם נקטעה.')
  const [, options] = m.fetch.mock.calls.find(([, init]) => init.method === 'POST')
  expect(JSON.parse(options.body)).toEqual({ bookId: book.id, requestId: job.requestId,
    script: 'rashi', epochs: 3, ...job.selection })
})

it('identifies the rejected page and separates low coverage from too few lines in the requested script', async () => {
  m.fetch.mockImplementation(async () => response({ enabled: true, jobs: [{
    id: 'c'.repeat(24), status: 'failed', active: false, script: 'rashi', bookId: book.id,
    alignmentFailures: [
      { pageNumber: 1, reason: 'low_coverage', coveredWords: 45, totalWords: 100 },
      { pageNumber: 4, reason: 'insufficient_script_lines', trainingLines: 7 },
    ],
  }] }))
  render(<ModelTrainingPanel book={book} />)
  expect(await screen.findByRole('list', { name: 'עמודים שלא התאימו לאימון' })).toBeVisible()
  expect(screen.getByText(/עמוד 1.*45 מתוך 100/)).toBeVisible()
  expect(screen.getByText(/עמוד 4.*7 שורות/)).toBeVisible()
})

it('tells the admin whether the training images came from the original PDF or the downscaled site images', async () => {
  const job = { status: 'queued', active: false, script: 'rashi', bookId: book.id, pages: 5 }
  m.fetch.mockImplementation(async () => response({ enabled: true, jobs: [
    { ...job, id: 'c'.repeat(24), sourcePdfPages: 5 }, { ...job, id: 'd'.repeat(24), sourcePdfPages: 2 },
    { ...job, id: 'e'.repeat(24), sourcePdfPages: 0 }, { ...job, id: 'f'.repeat(24), sourcePdfPages: null }] }))
  render(<ModelTrainingPanel book={book} />)
  expect(await screen.findByText('תמונות האימון: מה-PDF המקורי, ברזולוציה גבוהה (300 DPI)')).toBeVisible()
  expect(screen.getByText('תמונות האימון: 2 מתוך 5 מה-PDF המקורי, השאר מהתמונות המוקטנות שבאתר')).toBeVisible()
  expect(screen.getByText('תמונות האימון: התמונות המוקטנות שבאתר (ה-PDF המקורי לא נשמר לספר זה)')).toBeVisible()
  expect(screen.getAllByText(/^תמונות האימון:/)).toHaveLength(3)
})

it('cancels a training that has not started yet, only after confirmation, and only when the server allows it', async () => {
  const id = 'c'.repeat(24)
  let status = 'queued'
  m.fetch.mockImplementation(async (url, options) => {
    if (options?.method === 'POST') { status = 'cancelled'; return response({ job: { id, status } }) }
    return response({ enabled: true, jobs: [
      { id, status, active: status !== 'cancelled', cancellable: status !== 'cancelled', script: 'square', bookId: book.id },
      { id: 'd'.repeat(24), status: 'failed', active: false, cancellable: false, script: 'rashi', bookId: book.id },
    ] })
  })
  render(<ModelTrainingPanel book={book} />)
  const buttons = await screen.findAllByRole('button', { name: 'בטל את האימון' })
  expect(buttons).toHaveLength(1)
  fireEvent.click(buttons[0])
  fireEvent.click(await screen.findByRole('button', { name: 'השאר בתור' }))
  expect(m.fetch.mock.calls.some(([, o]) => o?.method === 'POST')).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'בטל את האימון' }))
  const dialogButtons = await screen.findAllByRole('button', { name: 'בטל את האימון' })
  fireEvent.click(dialogButtons.find(b => b.hasAttribute('data-confirm')))
  await screen.findByText('האימון בוטל')
  const [url] = m.fetch.mock.calls.find(([, o]) => o?.method === 'POST')
  expect(url).toBe(`/api/admin/model-training/${id}/cancel`)
  await waitFor(() => expect(screen.queryByRole('button', { name: 'בטל את האימון' })).toBeNull())
  expect(screen.getByText(/בוטל/, { selector: 'span' })).toBeVisible()
})

it('shows the server explanation when the station already started the training', async () => {
  const id = 'c'.repeat(24)
  m.fetch.mockImplementation(async (url, options) => options?.method === 'POST'
    ? new Response(JSON.stringify({ error: 'האימון כבר התחיל בתחנה, ולכן אי אפשר לבטל אותו מהאתר. אפשר לעצור אותו רק בתחנת האימון.', code: 'already_started' }), { status: 409, headers: { 'Content-Type': 'application/json' } })
    : response({ enabled: true, jobs: [{ id, status: 'queued', active: true, cancellable: true, script: 'square', bookId: book.id }] }))
  render(<ModelTrainingPanel book={book} />)
  fireEvent.click(await screen.findByRole('button', { name: 'בטל את האימון' }))
  const dialogButtons = await screen.findAllByRole('button', { name: 'בטל את האימון' })
  fireEvent.click(dialogButtons.find(b => b.hasAttribute('data-confirm')))
  expect(await screen.findByRole('alert')).toHaveTextContent('אפשר לעצור אותו רק בתחנת האימון')
})

it('explains in Hebrew why the station stopped the training, and offers cancel only when the server allows it', async () => {
  const message = 'pipeline_misconfigured: the OCR pipeline on the worker is not installed or configured correctly'
  const jobs = [
    { id: 'c'.repeat(24), status: 'needs_attention', active: true, cancellable: true, message, script: 'rashi', bookId: book.id },
    { id: 'd'.repeat(24), status: 'needs_attention', active: true, cancellable: false, message: 'manifest_conflict: x', script: 'rashi', bookId: book.id },
  ]
  m.fetch.mockImplementation(async () => response({ enabled: true, jobs }))
  render(<ModelTrainingPanel book={book} />)
  expect(await screen.findByText('תוכנת הזיהוי במחשב המעבד אינה מותקנת או מוגדרת כראוי')).toBeVisible()
  expect(screen.getByText(message)).toHaveAttribute('dir', 'ltr')
  expect(screen.getByText(/התחנה עצרה לפני שהאימון רץ, ולכן מודל הספר לא השתנה/)).toBeVisible()
  expect(screen.getByText(/אי אפשר לבטל את האימון מכאן/)).toBeVisible()
  // הפעולה של לוח ה-OCR ("בטלו את העבודה כאן") לא מוצגת באימון
  expect(screen.queryByText(/בטלו אותה כאן/)).toBeNull()
  expect(screen.getAllByRole('button', { name: 'בטל את האימון' })).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: 'בטל את האימון' }))
  expect(await screen.findByText(/התחנה עצרה את האימון לפני שרץ/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'אל תבטל' }))
  expect(m.fetch.mock.calls.some(([, o]) => o?.method === 'POST')).toBe(false)
})
