import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import CorrectionReportPage from './page'

vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'report-1' }) }))
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { id: 'volunteer' } } }) }))
vi.mock('@/components/corrections/ReportNav', () => ({ default: () => null }))
vi.mock('@/components/corrections/HistoryPanel', () => ({ default: () => null }))

let detail
beforeEach(() => {
  localStorage.clear()
  Element.prototype.scrollIntoView = vi.fn()
  detail = {
    permissions: {}, publishAttempts: [], history: [], changes: [],
    report: {
      bookTitle: 'ספר בדיקה', currentRef: 'פרק א', labels: [], generation: 1,
      kind: 'text_correction', currentRevision: 2, state: 'open', location: {},
      createdAt: '2026-11-29T12:00:00.000Z',
      proposals: [{ revision: 2, originalLine: 'נוסח קודם', newLine: 'נוסח מתוקן' }],
    },
    source: {
      status: 'exact', currentLine: 'נוסח קודם', lineIndex: 1, path: 'ספר.txt',
      context: { firstLineIndex: 0, before: ['הקשר קודם'], after: ['הקשר הבא'], lineCount: 3, finalNewline: true },
    },
  }
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => detail })))
})
afterEach(() => { vi.unstubAllGlobals(); delete Element.prototype.scrollIntoView })

async function comparison() {
  render(<CorrectionReportPage />)
  await screen.findByRole('heading', { name: /ספר בדיקה/ })
  return screen.getByRole('heading', { name: /^השינוי ב/ }).closest('section')
}

const afterText = (section) => within(section).getByText('אחרי (מיועד) · גרסת הצעה 2').nextElementSibling

describe('תצוגת ההשוואה בדיווח', () => {
  it('שורה שאותרה: זוג מסומן יחיד, בלי התיבות הכפולות, ומעבר DIFF הלוך וחזור', async () => {
    const section = await comparison()
    expect(within(section).getAllByText('לפני (במקור)')).toHaveLength(1)
    expect(afterText(section)).toHaveTextContent('נוסח מתוקן')
    expect(within(section).queryByRole('heading', { name: 'התוצאה המיועדת' })).toBeNull()
    expect(section.querySelectorAll('div[dir="rtl"]')).toHaveLength(1)
    await userEvent.click(within(section).getByRole('button', { name: 'תצוגת DIFF' }))
    expect(within(section).getByRole('table', { name: 'השינוי בקובץ המקור' })).toBeInTheDocument()
    await userEvent.click(within(section).getByRole('button', { name: 'זה מול זה' }))
    expect(afterText(section)).toHaveTextContent('נוסח מתוקן')
  })

  it('שומר את תגיות המקור בתוצאה שחושבה בשרת גם בתצוגה זו מול זו', async () => {
    detail.source.status = 'relocated'
    detail.source.currentLine = '<p class="new">נוסח קודם</p>'
    detail.source.rebasedNewLine = '<p class="new">נוסח מתוקן</p>'
    detail.report.proposals[0].newLine = '<p class="old">נוסח מתוקן</p>'
    const section = await comparison()
    expect(afterText(section).textContent).toBe(detail.source.rebasedNewLine)
    expect(afterText(section).querySelector('p')).toBeNull()
  })

  it('מציג את הנוסח שייכתב אחרי התאמת BOM, בדיוק כמו בתצוגת DIFF', async () => {
    detail.source.bomAdjusted = true
    detail.report.proposals[0].newLine = '\ufeffנוסח מתוקן'
    const section = await comparison()
    expect(afterText(section).textContent).toBe('נוסח מתוקן')
  })

  it('מקור שהשתנה: שתי השוואות נפרדות מול הנוסח שראה המדווח', async () => {
    detail.source.status = 'source_changed'
    detail.source.currentLine = 'נוסח אחר במאגר'
    const section = await comparison()
    expect(within(section).getByRole('heading', { name: 'התיקון שהוצע' })).toBeInTheDocument()
    expect(within(section).getByRole('heading', { name: 'מה השתנה במקור מאז הדיווח' })).toBeInTheDocument()
    expect(section.querySelectorAll('div[dir="rtl"]')).toHaveLength(2)
    expect(within(section).getByText('לפני (הנוסח שראה המדווח)').nextElementSibling.textContent).toBe('נוסח קודם')
    expect(within(section).getByText('הנוסח שראה המדווח').nextElementSibling.textContent).toBe('נוסח קודם')
    expect(within(section).getByText('המקור העדכני במאגר').nextElementSibling.textContent).toBe('נוסח אחר במאגר')
    expect(afterText(section).textContent).toBe('נוסח מתוקן')
  })

  it('מקור שלא אותר: משווה לעותק המדווח בלבד, בלי להמציא שורת מקור', async () => {
    detail.source = { status: 'not_found', currentLine: null }
    const section = await comparison()
    expect(within(section).getByText('לפני (העותק מהתוכנה)').nextElementSibling.textContent).toBe('נוסח קודם')
    expect(afterText(section).textContent).toBe('נוסח מתוקן')
    expect(section.querySelectorAll('div[dir="rtl"]')).toHaveLength(1)
  })

  it('ללא הצעה: שתי תיבות פשוטות בלי השוואה מסומנת', async () => {
    detail.report.proposals[0].newLine = null
    const section = await comparison()
    expect(within(section).getByRole('heading', { name: 'המקור העדכני במאגר' })).toBeInTheDocument()
    expect(within(section).getByText('לא הוצע נוסח (ללא הצעה)')).toBeInTheDocument()
    expect(within(section).queryByText('לפני (במקור)')).toBeNull()
  })

  it('הצעה למחיקת תוכן השורה אינה מתבלבלת עם העדר הצעה', async () => {
    detail.report.proposals[0].newLine = ''
    const section = await comparison()
    expect(afterText(section).textContent).toBe('')
    expect(within(section).queryByText('לא הוצע נוסח (ללא הצעה)')).toBeNull()
  })
})

/** a מופיע לפני b בסדר ה-DOM (= סדר הקריאה והמקלדת) */
const isBefore = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
const approveButton = () => screen.getByRole('button', { name: /^check אישור$/ })

describe('סדר המסך (#304)', () => {
  it('ההבדל ראשון, מיד אחריו הפעולות, ורק אז הטקסטים המלאים וממצאי השירות', async () => {
    detail.report.verification = { decision: 'rejected', message: 'נימוק', evidence: [] }
    const section = await comparison()
    const explanation = screen.getByRole('heading', { name: 'הסבר המשתמש' })
    const evidence = screen.getByRole('region', { name: 'ממצאי שירות הבדיקה' })
    expect(isBefore(section, approveButton())).toBe(true)
    expect(isBefore(approveButton(), explanation)).toBe(true)
    expect(isBefore(explanation, evidence)).toBe(true)
    // החלטת השירות נשארת ליד כפתור האישור, עם קישור לממצאים
    expect(screen.getByRole('link', { name: 'לממצאים' }).getAttribute('href')).toBe(`#${evidence.id}`)
  })

  it('בלי הצעת תיקון אין הבדל להציג: הסבר המשתמש נשאר ראשון', async () => {
    detail.report.proposals[0].newLine = null
    const section = await comparison()
    const explanation = screen.getByRole('heading', { name: 'הסבר המשתמש' })
    expect(isBefore(explanation, section)).toBe(true)
    expect(isBefore(section, approveButton())).toBe(true)
  })

  it('פתיחת טופס גוללת אליו — הסרגל מפסיק להיות דביק ועלול לרדת מתחת לקצה המסך', async () => {
    await comparison()
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /דחייה/ }))
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1)
  })

  it('השורה השתנתה: פתיחת השורה מהספר ועריכתה מוצגות זה מול זה', async () => {
    detail.source = { status: 'source_changed', currentLine: null, path: 'ספר.txt' }
    detail.report.location = { lineIndex: 4 }
    await comparison()
    const picked = {
      path: 'ספר.txt', lineIndex: 4, blobSha: 'b', line: 'נוסח קודם ועוד', neighbors: [{ lineIndex: 4, text: 'נוסח קודם ועוד' }],
      context: { firstLineIndex: 4, before: [], after: [], lineCount: 5, finalNewline: true },
    }
    fetch.mockImplementation(async () => ({ ok: true, json: async () => picked }))
    fireEvent.click(screen.getByRole('button', { name: /הצגת שורה 5 שדווחה/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'עריכת השורה הזו ואישור' }))
    const saved = screen.getByRole('heading', { name: 'כך ייראה השינוי שיישמר' }).closest('section')
    expect(within(saved).queryByRole('table')).toBeNull()
    expect(within(saved).getByText('לפני (השורה שנבחרה במקור)').nextElementSibling.textContent).toBe('נוסח קודם ועוד')
    expect(within(saved).getByText('אחרי (הנוסח הערוך)').nextElementSibling.textContent).toBe('נוסח מתוקן ועוד')
  })
})

describe('סוג הדיווח בכותרת', () => {
  it('דיווח על קישור מציג את סוג הבעיה ולא "דיווח חופשי"', async () => {
    detail.report = { ...detail.report, kind: 'link_target', linkProblem: 'not_a_link', state: 'email_only', proposals: [], currentRevision: 0 }
    detail.source = null
    render(<CorrectionReportPage />)
    await screen.findByRole('heading', { name: /ספר בדיקה/ })
    expect(screen.getByText('דיווח על קישור: זה לא קישור (יש להסיר את הקישור)')).toBeInTheDocument()
    expect(screen.queryByText('דיווח חופשי')).toBeNull()
  })

  it('דיווח ישן על יעד קישור מוצג כהצעת יעד', async () => {
    detail.report = { ...detail.report, kind: 'link_target', linkProblem: 'target', state: 'email_only', proposals: [], currentRevision: 0 }
    detail.source = null
    render(<CorrectionReportPage />)
    await screen.findByRole('heading', { name: /ספר בדיקה/ })
    expect(screen.getByText('דיווח על קישור: הצעת יעד מדויק לקישור')).toBeInTheDocument()
  })
})

describe('דיווח על קישור חסר', () => {
  it('הכותרת מציגה "קישור חסר"', async () => {
    detail.report = { ...detail.report, kind: 'link_target', linkProblem: 'missing_link', state: 'email_only', proposals: [], currentRevision: 0 }
    detail.source = null
    render(<CorrectionReportPage />)
    await screen.findByRole('heading', { name: /ספר בדיקה/ })
    expect(screen.getByText('דיווח על קישור: קישור חסר')).toBeInTheDocument()
  })
})
