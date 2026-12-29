// מסך תורי האחריות: הצגת מה שנטען, סימון "לא מאומת", אימות חי של הטיוטה והפקת הטקסט. קריאה בלבד.
import { describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import QueueConfigScreen, { QUEUES_FILE, rowsToDraft } from './QueueConfigScreen'

vi.mock('next/link', () => ({ default: ({ href, prefetch, children, ...rest }) => <a href={href} {...rest}>{children}</a> }))

const CURRENT = { 'library-data': { he: 'נתוני ספרייה', owners: ['known-dev', 'ghost'] }, empty: { he: 'ריק', owners: [] } }
const draftText = () => screen.getByLabelText(/תוכן/).value

describe('rowsToDraft', () => {
  test('שורה ריקה לגמרי מדולגת; שם כפול ושם חסר מדווחים', () => {
    const { raw, problems } = rowsToDraft([
      { id: '1', name: 'a', he: 'א', owners: 'x, y' }, { id: '2', name: '', he: '', owners: '' },
      { id: '3', name: 'a', he: 'ב', owners: '' }, { id: '4', name: '', he: 'בלי שם', owners: '' },
    ])
    expect(raw).toEqual({ a: { he: 'א', owners: ['x', 'y'] } })
    expect(problems.map((p) => p.message)).toEqual(['שם תור כפול; השורה השנייה לא נכללת.', 'יש שורה בלי שם תור.'])
  })
})

describe('QueueConfigScreen', () => {
  test('קובץ ריק: מסביר שהוא ריק בכוונה ולא מציג שגיאה', () => {
    render(<QueueConfigScreen current={{}} />)
    expect(screen.getByText('לא הוגדרו תורים')).toBeInTheDocument()
    expect(screen.getByText('הטיוטה תקינה.')).toBeInTheDocument()
    expect(draftText()).toBe('{}\n')
    expect(screen.getByRole('button', { name: /העתקה/ })).toBeDisabled()
  })

  test('בעלים: "בטבלת המתחזקים (לא מאושר)" מול "לא מאומת", ותור בלי בעלים מוסבר', () => {
    render(<QueueConfigScreen current={CURRENT} catalogLogins={['KNOWN-DEV']} />)
    const list = screen.getByRole('list', { name: 'תורים נוכחיים' })
    expect(within(list).getByText(/known-dev/).closest('li')).toHaveTextContent('בטבלת המתחזקים (לא מאושר)')
    expect(within(list).getByText(/ghost/).closest('li')).toHaveTextContent('לא מאומת')
    expect(within(list).getByText('אין בעלים: התור לא מקצה אף אחד.')).toBeInTheDocument()
  })

  test('בטעינה הטיוטה זהה לקובץ, וההעתקה כבויה עד שיש שינוי', () => {
    render(<QueueConfigScreen current={CURRENT} catalogLogins={['known-dev']} />)
    expect(screen.getByText('זהה לקובץ הנוכחי')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /העתקה/ })).toBeDisabled()
  })

  test('הוספת תור מפיקה טקסט מסודר, ובעלים לא מאומת מקבל אזהרה', () => {
    render(<QueueConfigScreen current={{}} />)
    fireEvent.click(screen.getByRole('button', { name: /הוספת תור/ }))
    fireEvent.change(screen.getByLabelText('שם התור'), { target: { value: 'ui-bugs' } })
    fireEvent.change(screen.getByLabelText('שם בעברית'), { target: { value: 'באגי ממשק' } })
    fireEvent.change(screen.getByLabelText(/בעלים/), { target: { value: 'someone' } })
    expect(JSON.parse(draftText())).toEqual({ 'ui-bugs': { he: 'באגי ממשק', owners: ['someone'] } })
    expect(screen.getByText('שונה מהקובץ הנוכחי')).toBeInTheDocument()
    expect(screen.getByText(/someone \(ui-bugs\)/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /העתקה/ })).toBeEnabled()
  })

  test('שם תור לא תקין ובעלים לא תקין מדווחים, ולא נכנסים לטקסט', () => {
    render(<QueueConfigScreen current={{}} />)
    fireEvent.click(screen.getByRole('button', { name: /הוספת תור/ }))
    fireEvent.change(screen.getByLabelText('שם התור'), { target: { value: 'Bad Name' } })
    expect(screen.getByText(/שם תור: אותיות קטנות/)).toBeInTheDocument()
    expect(draftText()).toBe('{}\n')
    fireEvent.change(screen.getByLabelText('שם התור'), { target: { value: 'ok' } })
    fireEvent.change(screen.getByLabelText(/בעלים/), { target: { value: 'bad!' } })
    expect(screen.getAllByText(/בעלים לא תקין/).length).toBeGreaterThan(0)
    expect(JSON.parse(draftText()).ok.owners).toEqual([])
  })

  test('בעיות בקובץ הנוכחי מוצגות כהתראה (לא נבלעות)', () => {
    render(<QueueConfigScreen current={{}} fileProblems={[{ queue: 'Bad', field: 'name', message: 'שם תור לא תקין' }]} />)
    expect(screen.getByRole('alert')).toHaveTextContent('שם תור לא תקין')
  })

  test('הקישור לעריכה מצביע על הקובץ בריפו ונפתח בלשונית חדשה, וההעתקה כותבת ללוח', async () => {
    const writeText = vi.fn().mockResolvedValue()
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    render(<QueueConfigScreen current={{}} />)
    const link = screen.getByRole('link', { name: /עריכת הקובץ/ })
    expect(link).toHaveAttribute('href', `https://github.com/Otzaria/Otzaria_Website/edit/master/${QUEUES_FILE}`)
    expect(link).toHaveAttribute('target', '_blank')
    fireEvent.click(screen.getByRole('button', { name: /הוספת תור/ }))
    fireEvent.change(screen.getByLabelText('שם התור'), { target: { value: 'q1' } })
    fireEvent.click(screen.getByRole('button', { name: /העתקה/ }))
    expect(await screen.findByText(/הועתק/)).toBeInTheDocument()
    expect(JSON.parse(writeText.mock.calls[0][0])).toEqual({ q1: { he: 'q1', owners: [] } })
  })
})

test('מנהל שומר תצורה תקינה עם גרסה; השמירה הבאה משתמשת בגרסה החדשה', async () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, version: 8, queues: { search: { he: 'חיפוש', owners: ['maint'] } } }) })
    .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ ok: false }) })
  try {
    render(<QueueConfigScreen current={{ search: { he: 'חיפוש', owners: [] } }} canSave version={7} />)
    const save = screen.getByRole('button', { name: 'שמירת תורים באתר' })
    expect(save).toBeDisabled()
    fireEvent.change(screen.getByLabelText(/בעלים/), { target: { value: 'maint' } })
    fireEvent.click(save)
    expect(await screen.findByText('התורים נשמרו וייכנסו לשימוש ללא פריסה.')).toBeInTheDocument()
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toEqual({ op: 'save-queues', expectedVersion: 7, queues: { search: { he: 'חיפוש', owners: ['maint'] } } })
    expect(save).toBeDisabled()
    fireEvent.change(screen.getByLabelText(/בעלים/), { target: { value: 'other' } })
    fireEvent.click(save)
    expect(await screen.findByText('התורים השתנו במקביל. רעננו לפני שמירה נוספת.')).toBeInTheDocument()
    expect(JSON.parse(fetchSpy.mock.calls[1][1].body).expectedVersion).toBe(8)
    expect(save).toBeEnabled()
  } finally { fetchSpy.mockRestore() }
})
