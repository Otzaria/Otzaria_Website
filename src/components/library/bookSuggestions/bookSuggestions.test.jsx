// הצעת ספר — צד המשתמש מקצה לקצה (fetch מדומה): התיבה, שדות חובה, בדיקת הקישור, שגיאת שרת, והאזור האישי.
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('next/link', () => ({ default: ({ href, prefetch, children, ...rest }) => <a href={href} {...rest}>{children}</a> }))

import SuggestBookBox from './SuggestBookBox'
import MyBookSuggestions from './MyBookSuggestions'

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
let calls
let reply
beforeEach(() => {
  calls = []
  reply = { check: () => json({ success: true, status: 'ok' }), send: () => json({ success: true, suggestion: {} }, 201), mine: () => json({ success: true, suggestions: [], next: null }), count: 0 }
  window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method || 'GET'
    calls.push({ method, url, body: init.body ? JSON.parse(init.body) : undefined })
    if (url.endsWith('/check-link')) return reply.check()
    if (url.endsWith('/seen')) {
      reply.count -= JSON.parse(init.body).suggestions.length
      return json({ success: true })
    }
    if (url.endsWith('?summary=1')) return json({ success: true, unseenCount: reply.count })
    return method === 'POST' ? reply.send() : reply.mine(url)
  }))
})
const sent = () => calls.filter((c) => c.url === '/api/book-suggestions' && c.method === 'POST')
const checks = () => calls.filter((c) => c.url.endsWith('/check-link'))

async function openForm() {
  const user = userEvent.setup()
  render(<SuggestBookBox />)
  expect(screen.getByText('רוצה להציע לנו ספר חדש?')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: /לחץ כאן/ }))
  return user
}
const submit = (user) => user.click(screen.getByRole('button', { name: /שלח את ההצעה/ }))
// fireEvent ולא הקלדה תו-תו: טופס שלם בהקלדה איטי מדי ב-jsdom
const write = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
function fill() {
  write(/שם הספר/, 'אחי וראש')
  write(/דור המחבר/, 'אחרונים')
  write(/קישור לסריקת/, 'hebrewbooks.org/14')
  fireEvent.blur(screen.getByLabelText(/קישור לסריקת/))
  fireEvent.click(screen.getByRole('checkbox', { name: /בדקתי/ }))
  write(/כמה עמודים/, '20 עמודים')
  fireEvent.click(screen.getByLabelText('כן, הכתב ברור'))
  fireEvent.click(screen.getByLabelText('כתב רש"י'))
  write(/כמה זרמי/, '2')
}

describe('הטופס', () => {
  test('שליחה ריקה: כל שמונת השדות מסומנים, הפוקוס בראשון, ושום דבר לא נשלח', async () => {
    const user = await openForm()
    await submit(user)
    expect(screen.getAllByText(/^יש ל/).filter((el) => el.closest('[id$="-error"]'))).toHaveLength(8)
    expect(screen.getByLabelText(/שם הספר/)).toHaveFocus()
    expect(sent()).toHaveLength(0)
  })

  test('ההערות שביקשו: מחברים בני דורנו, המקורות, והחסימה בנטפרי', async () => {
    await openForm()
    expect(screen.getByText('איננו מכניסים ספרים של מחברים בני דורנו')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'HebrewBooks' })).toHaveAttribute('href', 'https://hebrewbooks.org/')
    expect(screen.getByRole('link', { name: 'Google Books' }).parentElement).toHaveTextContent('(חסום בנטפרי)')
    expect(screen.getByRole('link', { name: 'הספרייה הלאומית' })).toHaveAttribute('href', 'https://www.nli.org.il/he')
    expect(screen.getByText('מה זה זרם טקסט?')).toBeInTheDocument()
  })

  test('טופס מלא נשלח מנורמל, מוצג אישור, ופתיחה מחדש מתחילה טופס ריק', async () => {
    const user = await openForm()
    fill()
    expect(await screen.findByText('הקישור נבדק ונפתח.')).toBeInTheDocument()
    expect(checks()).toHaveLength(1)
    await submit(user)
    expect(await screen.findByText('ההצעה נשלחה, תודה!')).toBeInTheDocument()
    expect(sent()[0].body).toEqual({
      bookName: 'אחי וראש', authorEra: 'אחרונים', link: 'https://hebrewbooks.org/14', confirmedNew: true,
      pagesCommitment: 20, clarity: 'clear', scriptType: 'rashi', textStreams: 2, notifyByEmail: false,
    })
    await user.click(screen.getByRole('button', { name: 'סגור' }))
    await user.click(screen.getByRole('button', { name: /לחץ כאן/ }))
    expect(screen.getByLabelText(/שם הספר/)).toHaveValue('')
  })

  test('קישור שלא קיים: הודעה ליד השדה; ודחיית השרת — שגיאה בשדה עם הפוקוס, והטופס נשמר', async () => {
    reply.check = () => json({ success: true, status: 'missing' })
    reply.send = () => json({ success: false, error: 'הקישור לא נמצא באתר. יש לבדוק שהעתקת אותו במלואו', code: 'link' }, 400)
    const user = await openForm()
    fill()
    expect(await screen.findByText(/כדאי לפתוח אותו בדפדפן/)).toBeInTheDocument()
    await submit(user)
    expect(await screen.findByText(/יש לבדוק שהעתקת אותו במלואו/)).toBeInTheDocument()
    const link = screen.getByLabelText(/קישור לסריקת/)
    await waitFor(() => expect(link).toHaveFocus())
    expect(link).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText(/שם הספר/)).toHaveValue('אחי וראש')
  })

  test('פחות מ-5 עמודים: ההודעה בשדה, ושום דבר לא נשלח', async () => {
    const user = await openForm()
    fill()
    write(/כמה עמודים/, '4')
    await submit(user)
    expect(screen.getByText('כדי להציע ספר יש לקחת על עצמך לפחות 5 עמודים')).toBeInTheDocument()
    expect(screen.getByLabelText(/כמה עמודים/)).toHaveFocus()
    expect(sent()).toHaveLength(0)
  })

  test('בקשת מייל נשלחת כשסומנה, והאזור האישי מודגש בטופס', async () => {
    const user = await openForm()
    expect(screen.getByText('את ההצעה ואת התשובה אפשר לראות בכל עת באזור האישי')).toBeInTheDocument()
    fill()
    fireEvent.click(screen.getByRole('checkbox', { name: /שלחו לי גם מייל/ }))
    await submit(user)
    await waitFor(() => expect(sent()[0]?.body.notifyByEmail).toBe(true))
  })

  test('הטופס נשאר פתוח בזמן שליחה ומונע שינוי בטיוטה שבדרך', async () => {
    const result = Promise.withResolvers()
    reply.send = () => result.promise
    const user = await openForm()
    fill()
    await submit(user)
    expect(screen.getByRole('button', { name: 'ביטול' })).toBeDisabled()
    expect(screen.getByLabelText(/שם הספר/)).toBeDisabled()
    await user.keyboard('{Escape}')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    result.resolve(json({ success: true, suggestion: {} }, 201))
    expect(await screen.findByText('ההצעה נשלחה, תודה!')).toBeInTheDocument()
  })

  test('סגירה באמצע לא מוחקת את מה שמולא', async () => {
    const user = await openForm()
    await user.type(screen.getByLabelText(/שם הספר/), 'טיוטה')
    await user.click(screen.getByRole('button', { name: 'ביטול' }))
    await user.click(screen.getByRole('button', { name: /לחץ כאן/ }))
    expect(screen.getByLabelText(/שם הספר/)).toHaveValue('טיוטה')
  })
})

describe('הצעות הספרים שלי', () => {
  const suggestion = {
    _id: 's1', bookName: 'אחי וראש', authorEra: 'אחרונים', link: 'https://hebrewbooks.org/14', pagesCommitment: 20, clarity: 'clear',
    scriptType: 'rashi', textStreams: 2, status: 'approved', createdAt: '2026-12-01T10:00:00Z', unseen: true, revision: 2,
    replies: [{ text: 'מצוין, נתחיל בקרוב', at: '2026-12-02T10:00:00Z' }],
  }

  test('תשובה חדשה: מונה על האריח, התגובה בחלון, וסימון שנראתה', async () => {
    const user = userEvent.setup()
    reply.count = 2
    reply.mine = (url) => url.includes('before')
      ? json({ success: true, suggestions: [{ ...suggestion, _id: 's2', bookName: 'ספר ישן' }], next: null })
      : json({ success: true, suggestions: [suggestion], next: 'next-cursor' })
    render(<MyBookSuggestions />)
    const tile = await screen.findByRole('button', { name: 'הצעות הספרים שלי, 2 עדכונים חדשים' })
    expect(calls.map((c) => c.url)).toEqual(['/api/book-suggestions?summary=1'])
    await user.click(tile)
    const dialog = within(screen.getByRole('dialog'))
    expect(await dialog.findByText('מצוין, נתחיל בקרוב')).toBeInTheDocument()
    expect(dialog.getByText('אושרה')).toBeInTheDocument()
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith('/seen')).map((c) => c.body)).toEqual([{ suggestions: [{ _id: 's1', revision: 2 }] }]))
    await user.click(dialog.getByRole('button', { name: 'לעמוד הבא' }))
    expect(await dialog.findByText('ספר ישן')).toBeInTheDocument()
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith('/seen')).at(-1).body).toEqual({ suggestions: [{ _id: 's2', revision: 2 }] }))
  })

  test('אין הצעות / כשל בטעינה', async () => {
    const user = userEvent.setup()
    reply.mine = () => json({ success: false, error: 'x' }, 500)
    render(<MyBookSuggestions />)
    await user.click(screen.getByRole('button', { name: 'הצעות הספרים שלי' }))
    expect(await screen.findByText('לא הצלחנו לטעון את ההצעות.')).toBeInTheDocument()
    reply.mine = () => json({ success: true, suggestions: [], next: null })
    await user.click(screen.getByRole('button', { name: 'נסה שוב' }))
    expect(await screen.findByText('עוד לא הצעת ספרים')).toBeInTheDocument()
  })
})
