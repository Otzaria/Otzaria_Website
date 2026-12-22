import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import PluginReportModal from './PluginReportModal'

const PLUGIN = { id: 'p1', pluginUid: 'com.x.y', name: 'מילון', version: '1.0.0' }
const fetchSpy = vi.fn()

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as unknown as typeof window.matchMedia
  fetchSpy.mockReset()
  vi.stubGlobal('fetch', fetchSpy)
})
afterEach(() => vi.unstubAllGlobals())

function setup(props: Partial<Parameters<typeof PluginReportModal>[0]> = {}) {
  const onClose = vi.fn()
  const onSuccess = vi.fn()
  render(<PluginReportModal plugin={PLUGIN} defaultEmail="a@b.co" onClose={onClose} onSuccess={onSuccess} {...props} />)
  return { onClose, onSuccess }
}

describe('PluginReportModal', () => {
  it('ui/Dialog: שם מהכותרת, תיאור עם שם התוסף והגרסה, פוקוס בחלון; Esc סוגר', () => {
    const { onClose } = setup()
    const dialog = screen.getByRole('dialog', { name: 'דיווח לבעל התוסף' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(dialog).toHaveAccessibleDescription('הדיווח על מילון (גרסה 1.0.0) יישלח במייל למפתח התוסף.')
    expect(dialog).toHaveFocus()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('סוג הדיווח — קבוצה עם legend ושבבים לחיצים (aria-pressed)', () => {
    setup()
    expect(screen.getByRole('group', { name: 'סוג הדיווח' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'תקלה' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'קריסה' }))
    expect(screen.getByRole('button', { name: 'קריסה' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'תקלה' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('שדות עם תוויות; המייל ממולא מראש; מונה התווים מקושר לשדה', () => {
    setup()
    const details = screen.getByRole('textbox', { name: 'תיאור הבעיה' })
    expect(details).toBeRequired()
    fireEvent.change(details, { target: { value: 'שלום' } })
    expect(details).toHaveAccessibleDescription('4 / 5,000')
    expect(screen.getByRole('textbox', { name: 'כתובת מייל למענה (לא חובה)' })).toHaveValue('a@b.co')
  })

  it('כפתור השליחה בשורת הפעולות מחובר לטופס; שליחה עם אותו גוף בקשה', async () => {
    fetchSpy.mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({ duplicate: true }) })
    const { onSuccess } = setup()
    fireEvent.change(screen.getByRole('textbox', { name: 'תיאור הבעיה' }), { target: { value: ' לא עובד ' } })
    fireEvent.click(screen.getByRole('button', { name: 'קריסה' }))
    const submit = screen.getByRole('button', { name: 'שליחת הדיווח' })
    expect(submit).toHaveAttribute('form', 'plugin-report-form')
    fireEvent.submit(document.getElementById('plugin-report-form')!)
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(true))
    const [url, init] = fetchSpy.mock.calls[0]
    expect(url).toBe('/api/plugin-reports')
    expect(JSON.parse(init.body)).toMatchObject({
      pluginUid: 'com.x.y', pluginName: 'מילון', pluginVersion: '1.0.0', reportType: 'crash',
      details: 'לא עובד', reporterEmail: 'a@b.co', platform: 'web'
    })
  })

  it('שגיאת שרת (429) — הודעה בחלון עצמו, role="alert"', async () => {
    fetchSpy.mockResolvedValue({ ok: false, status: 429, json: () => Promise.resolve({}) })
    setup()
    fireEvent.change(screen.getByRole('textbox', { name: 'תיאור הבעיה' }), { target: { value: 'x' } })
    fireEvent.submit(document.getElementById('plugin-report-form')!)
    expect(await screen.findByRole('alert')).toHaveTextContent('נשלחו יותר מדי דיווחים. נסה שוב בעוד מספר דקות.')
  })

  it('תיאור ריק (רווחים) — "נא לתאר את הבעיה" בלי פנייה לשרת', async () => {
    setup()
    fireEvent.change(screen.getByRole('textbox', { name: 'תיאור הבעיה' }), { target: { value: '   ' } })
    fireEvent.submit(document.getElementById('plugin-report-form')!)
    expect(await screen.findByRole('alert')).toHaveTextContent('נא לתאר את הבעיה')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  describe('תמונות מצורפות', () => {
    const file = (name: string, type = 'image/png', size = 4) => {
      const f = new File(['abcd'], name, { type })
      Object.defineProperty(f, 'size', { value: size })
      return f
    }
    const choose = (...files: File[]) =>
      fireEvent.change(screen.getByLabelText('תמונות או GIF (לא חובה)'), { target: { files } })

    it('מציג את אזור הצירוף עם המגבלות', () => {
      setup()
      expect(screen.getByLabelText('תמונות או GIF (לא חובה)')).toHaveAttribute('accept', 'image/png,image/jpeg,image/gif')
      expect(screen.getByText(/עד 5 תמונות/)).toHaveTextContent('10MB לתמונה ו-20MB בסך הכול')
    })

    it('בחירה, תצוגת רשימה, הסרה', () => {
      setup()
      choose(file('a.png'), file('b.gif', 'image/gif'))
      expect(screen.getByText('a.png')).toBeInTheDocument()
      expect(screen.getByText('2 / 5 תמונות', { exact: false })).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'הסרת a.png' }))
      expect(screen.queryByText('a.png')).not.toBeInTheDocument()
      expect(screen.getByText('b.gif')).toBeInTheDocument()
    })

    it('סוג לא נתמך ותמונה גדולה מדי נדחים עם הודעה, ושאר הקבצים מתקבלים', () => {
      setup()
      choose(file('a.webp', 'image/webp'), file('big.png', 'image/png', 11 * 1024 * 1024), file('ok.png'))
      const alert = screen.getByRole('alert')
      expect(alert).toHaveTextContent('"a.webp" אינו תמונה נתמכת')
      expect(alert).toHaveTextContent('"big.png" גדול מדי')
      expect(screen.getByText('ok.png')).toBeInTheDocument()
      expect(screen.queryByText('a.webp', { selector: 'p' })).not.toBeInTheDocument()
    })

    it('מגבלת 5 תמונות', () => {
      setup()
      choose(...Array.from({ length: 6 }, (_, i) => file(`${i}.png`)))
      expect(screen.getByRole('alert')).toHaveTextContent('ניתן לצרף עד 5 תמונות')
      expect(screen.getAllByRole('button', { name: /^הסרת / })).toHaveLength(5)
    })

    it('גרירה לאזור מוסיפה קבצים', () => {
      setup()
      fireEvent.drop(screen.getByTestId('plugin-report-dropzone'), { dataTransfer: { files: [file('drag.png')] } })
      expect(screen.getByText('drag.png')).toBeInTheDocument()
    })

    it('הדבקת תמונה מהלוח מצרפת אותה; הדבקת טקסט אינה נחסמת', async () => {
      setup()
      const pasteEvent = (files: File[]) => {
        const event = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData?: unknown }
        event.clipboardData = { files }
        document.dispatchEvent(event)
        return event
      }
      expect(pasteEvent([]).defaultPrevented).toBe(false)
      expect(pasteEvent([file('shot.png')]).defaultPrevented).toBe(true)
      expect(await screen.findByText('shot.png')).toBeInTheDocument()
    })

    it('שליחה: attachments.images ב-base64 עם שם וסוג; בלי תמונות אין שדה attachments', async () => {
      fetchSpy.mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({ images: 1 }) })
      const { onSuccess } = setup()
      fireEvent.change(screen.getByRole('textbox', { name: 'תיאור הבעיה' }), { target: { value: 'תקלה' } })
      choose(new File(['abcd'], 'shot.png', { type: 'image/png' }))
      fireEvent.submit(document.getElementById('plugin-report-form')!)
      await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(false))
      expect(JSON.parse(fetchSpy.mock.calls[0][1].body).attachments).toEqual({
        images: [{ fileName: 'shot.png', mimeType: 'image/png', data: 'YWJjZA==' }],
      })

    })

    it('בלי תמונות אין שדה attachments בגוף הבקשה', async () => {
      fetchSpy.mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({}) })
      const { onSuccess } = setup()
      fireEvent.change(screen.getByRole('textbox', { name: 'תיאור הבעיה' }), { target: { value: 'עוד' } })
      fireEvent.submit(document.getElementById('plugin-report-form')!)
      await waitFor(() => expect(onSuccess).toHaveBeenCalled())
      expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).not.toHaveProperty('attachments')
    })

    it.each([
      [413, 'התמונות גדולות מדי'],
      [422, 'אחת התמונות אינה תקינה'],
      [503, 'שמירת התמונות נכשלה זמנית'],
    ])('סטטוס %i מוצג בעברית בחלון', async (status, text) => {
      fetchSpy.mockResolvedValue({ ok: false, status, json: () => Promise.resolve({ error: 'english' }) })
      setup()
      fireEvent.change(screen.getByRole('textbox', { name: 'תיאור הבעיה' }), { target: { value: 'x' } })
      choose(file('a.png'))
      fireEvent.submit(document.getElementById('plugin-report-form')!)
      const alerts = await screen.findAllByRole('alert')
      expect(alerts.map((a) => a.textContent).join(' ')).toContain(text)
    })
  })
})
