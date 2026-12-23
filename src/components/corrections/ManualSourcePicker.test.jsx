import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ManualSourcePicker from './ManualSourcePicker'

const PATH = 'ToratEmetToOtzaria/ספרים/אוצריא/חזון איש.txt'
const preview = { path: PATH, lineIndex: 4, line: 'שורה', neighbors: [{ lineIndex: 4, text: 'שורה' }] }

const setup = (over = {}) => {
  const props = {
    busy: false,
    run: vi.fn(async () => preview),
    probe: vi.fn(async () => ({ ok: true, data: { lineCount: 120 } })),
    pick: null,
    preview: null,
    onPreview: vi.fn(),
    onEdit: vi.fn(),
    ...over,
  }
  render(<ManualSourcePicker {...props} />)
  return props
}
const pathInput = () => screen.getByPlaceholderText(/ToratEmetToOtzaria/)
const lineInput = () => screen.getByPlaceholderText('שורה')

describe('בחירת מקור ידנית', () => {
  it('הסמן בשדה הנתיב בפתיחה', () => {
    setup()
    expect(document.activeElement).toBe(pathInput())
  })

  it('שגיאה בשם הספר מוצגת ליד השדות עוד לפני מספר השורה', async () => {
    const p = setup({ probe: vi.fn(async () => ({ ok: false, data: { error: 'file_not_found' } })) })
    fireEvent.change(pathInput(), { target: { value: PATH } })
    expect(await screen.findByRole('alert', {}, { timeout: 2000 })).toHaveProperty('textContent', 'הקובץ לא נמצא במאגר — בדקו את שם הספר והנתיב.')
    expect(p.probe).toHaveBeenCalledWith({ action: 'check_source_path', path: PATH })
    expect(lineInput().value).toBe('')
  })

  it('נתיב תקין: מספר השורות מוצג, ושורה מעבר לסוף מסומנת בלי לשלוח', async () => {
    const p = setup()
    fireEvent.change(pathInput(), { target: { value: PATH } })
    expect(await screen.findByText('הקובץ נמצא (120 שורות).', {}, { timeout: 2000 })).toBeTruthy()
    fireEvent.change(lineInput(), { target: { value: '500' } })
    expect(screen.getByRole('alert').textContent).toBe('מספר השורה גדול ממספר השורות בקובץ (120).')
    expect(screen.getByRole('button', { name: 'טעינת השורה' }).disabled).toBe(true)
    expect(p.run).not.toHaveBeenCalled()
  })

  it('שגיאת טעינה מוצגת ליד השדות', async () => {
    const p = setup({ probe: undefined, run: vi.fn(async () => ({ errorText: 'לא ניתן לקרוא את המקור מ-GitHub כרגע.' })) })
    fireEvent.change(pathInput(), { target: { value: PATH } })
    fireEvent.change(lineInput(), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: 'טעינת השורה' }))
    expect((await screen.findByRole('alert')).textContent).toBe('לא ניתן לקרוא את המקור מ-GitHub כרגע.')
    expect(p.onPreview).toHaveBeenCalledWith(null)
  })

  it('בחירת מועמד ממלאת את השדות וטוענת את השורה מיד', async () => {
    const p = setup({ pick: { path: PATH, lineIndex: 4, key: 1 } })
    expect(pathInput().value).toBe(PATH)
    expect(lineInput().value).toBe('5')
    await waitFor(() => expect(p.run).toHaveBeenCalledWith({ action: 'preview_source', path: PATH, lineIndex: 4 }, { keep: true, quiet: true }))
    await waitFor(() => expect(p.onPreview).toHaveBeenCalledWith(preview))
  })

  it('ספר שאותר במאגר נבחר מראש: הסמן בשדה השורה, ואפשר לשנות את הספר', async () => {
    setup({ knownPath: PATH })
    expect(pathInput().value).toBe(PATH)
    expect(pathInput().hidden).toBe(true)
    expect(screen.getByText(PATH)).toBeTruthy()
    expect(document.activeElement).toBe(lineInput())
    fireEvent.click(screen.getByRole('button', { name: 'שינוי ספר' }))
    expect(pathInput().hidden).toBe(false)
    await waitFor(() => expect(document.activeElement).toBe(pathInput()))
  })

  describe('חיפוש לפי שם הספר', () => {
    const OTHER = 'DictaToOtzaria/ערוך/ספרים/אוצריא/מוסר/חזון איש.txt'
    const book = (path) => ({ path, name: 'חזון איש', folder: path.slice(0, path.lastIndexOf('/')) })
    const probe = () => vi.fn(async ({ action }) => (action === 'search_source_books'
      ? { ok: true, data: { books: [book(PATH), book(OTHER)], total: 2, incomplete: false } }
      : { ok: true, data: { lineCount: 120 } }))

    it('מקלידים שם, בוחרים בין ספרים בעלי אותו שם לפי התיקייה, וטוענים שורה', async () => {
      const p = setup({ probe: probe() })
      await userEvent.type(pathInput(), 'חזון איש')
      const second = await screen.findByRole('button', { name: /DictaToOtzaria/ }, { timeout: 2000 })
      expect(p.probe).toHaveBeenCalledWith({ action: 'search_source_books', query: 'חזון איש' })
      expect(p.probe).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'check_source_path' }))
      expect(screen.getByText('נמצאו 2 ספרים.')).toBeTruthy()

      await userEvent.click(second)
      expect(screen.getByText(OTHER)).toBeTruthy()
      expect(screen.queryByRole('button', { name: /ToratEmetToOtzaria/ })).toBeNull()
      expect(document.activeElement).toBe(lineInput())
      expect(p.onPreview).toHaveBeenCalledWith(null)
      await userEvent.type(lineInput(), '5{Enter}')
      expect(p.run).toHaveBeenCalledWith({ action: 'preview_source', path: OTHER, lineIndex: 4 }, { keep: true, quiet: true })
    })

    it('שם ספר אינו נשלח כנתיב, גם כשמספר השורה מולא', async () => {
      const p = setup({ probe: probe() })
      await userEvent.type(pathInput(), 'חזון איש')
      await userEvent.type(lineInput(), '5{Enter}')
      expect(screen.getByRole('button', { name: 'טעינת השורה' }).disabled).toBe(true)
      expect(p.run).not.toHaveBeenCalled()
    })

    it('אין תוצאות, רשימה חלקית ושגיאה — נאמרות ליד השדה', async () => {
      const answers = [
        { ok: true, data: { books: [], total: 0, incomplete: true } },
        { ok: false, data: { error: 'source_unavailable' } },
      ]
      setup({ probe: vi.fn(async () => answers.shift()) })
      fireEvent.change(pathInput(), { target: { value: 'אאא' } })
      expect((await screen.findByText(/לא נמצא ספר בשם הזה/, {}, { timeout: 2000 })).textContent).toMatch(/לא נסרקו/)
      fireEvent.change(pathInput(), { target: { value: 'בבב' } })
      expect((await screen.findByRole('alert', {}, { timeout: 2000 })).textContent).toBe('לא ניתן לקרוא את המקור מ-GitHub כרגע.')
    })
  })

  it('אנטר בשדה השורה טוען את השורה', async () => {
    const p = setup({ knownPath: PATH, probe: undefined })
    await userEvent.type(lineInput(), '5{Enter}')
    await waitFor(() => expect(p.run).toHaveBeenCalledWith({ action: 'preview_source', path: PATH, lineIndex: 4 }, { keep: true, quiet: true }))
  })
})
