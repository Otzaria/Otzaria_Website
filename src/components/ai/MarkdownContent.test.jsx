// תצוגת Markdown של תשובת המודל: מבנה, טבלה כאזור גלילה, בלוק קוד עם העתקה, קישורים מוקשחים,
// תמונות שלא נטענות, מתמטיקה, ו-Markdown לא גמור (זרימה) בלי חריגה.
import { afterEach, describe, expect, test, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import MarkdownContent from './MarkdownContent'

const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')

afterEach(() => {
  if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard)
  else delete navigator.clipboard
})

describe('MarkdownContent', () => {
  test('כותרות, רשימות וטקסט מודגש/נטוי/מחוק', () => {
    render(<MarkdownContent text={'# כותרת\n\n### משנה\n\n- אחד\n- **שתיים**\n\n1. א\n2. _ב_ ~~ג~~'} />)
    expect(screen.getByRole('heading', { level: 1, name: 'כותרת' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 3, name: 'משנה' })).toBeInTheDocument()
    const lists = screen.getAllByRole('list')
    expect(lists).toHaveLength(2)
    expect(within(lists[0]).getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByText('שתיים').tagName).toBe('STRONG')
    expect(screen.getByText('ב').tagName).toBe('EM')
    expect(screen.getByText('ג').tagName).toBe('DEL')
  })

  test('טבלה — בתוך אזור גלילה ממוקד בשם "טבלה"', () => {
    render(<MarkdownContent text={'| שם | ערך |\n| --- | --: |\n| א | 1 |'} />)
    const region = screen.getByRole('region', { name: 'טבלה' })
    expect(region).toHaveAttribute('tabindex', '0')
    const table = within(region).getByRole('table')
    expect(within(table).getAllByRole('columnheader')).toHaveLength(2)
    expect(within(table).getByRole('cell', { name: '1' })).toBeInTheDocument()
  })

  test('בלוק קוד מגודר — CodeBlock עם תווית שפה, וכפתור שמעתיק את הקוד', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    render(<MarkdownContent text={'לפני\n\n```js\nconst a = 1\nconsole.log(a)\n```\n'} />)
    const region = screen.getByRole('region', { name: 'בלוק קוד js' })
    expect(region).toHaveAttribute('dir', 'ltr')
    expect(screen.getByText('js')).toBeInTheDocument()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'העתקת הקוד' }))
    })
    expect(writeText).toHaveBeenCalledWith('const a = 1\nconsole.log(a)')
  })

  test('קוד בתוך שורה — לא בלוק קוד', () => {
    render(<MarkdownContent text={'הפקודה `npm test` מריצה'} />)
    expect(screen.getByText('npm test').tagName).toBe('CODE')
    expect(screen.queryByRole('region')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })

  test('קישור חיצוני — לשונית חדשה עם noopener noreferrer', () => {
    render(<MarkdownContent text={'ראו [האתר](https://example.com/page)'} />)
    const link = screen.getByRole('link', { name: /האתר/ })
    expect(link).toHaveAttribute('href', 'https://example.com/page')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  test('mailto — קישור בלי לשונית חדשה', () => {
    render(<MarkdownContent text={'[כתבו לנו](mailto:a@example.com)'} />)
    const link = screen.getByRole('link', { name: 'כתבו לנו' })
    expect(link).toHaveAttribute('href', 'mailto:a@example.com')
    expect(link).not.toHaveAttribute('target')
  })

  test('javascript:, data: ויחסי — טקסט רגיל, לא קישור', () => {
    render(
      <MarkdownContent text={'[רע](javascript:alert(1)) [נתונים](data:text/html,x) [יחסי](/library/x)'} />
    )
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.getByText(/רע/)).toBeInTheDocument()
    expect(screen.getByText(/יחסי/)).toBeInTheDocument()
  })

  test('תמונה — לא נטענת; קישור לכתובת עם טקסט החלופה', () => {
    const { container } = render(<MarkdownContent text={'![תרשים](https://example.com/a.png)'} />)
    expect(container.querySelector('img')).toBeNull()
    const link = screen.getByRole('link', { name: /תרשים/ })
    expect(link).toHaveAttribute('href', 'https://example.com/a.png')
    expect(link).toHaveAttribute('target', '_blank')
  })

  test('תמונה בכתובת לא מותרת — רק טקסט החלופה', () => {
    const { container } = render(<MarkdownContent text={'![חלופה](data:image/png;base64,AAAA)'} />)
    expect(container.querySelector('img')).toBeNull()
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.getByText('חלופה')).toBeInTheDocument()
  })

  test('תמונה בתוך קישור — קישור אחד, לא מקונן', () => {
    const { container } = render(
      <MarkdownContent text={'[![לוגו](https://example.com/l.png)](https://example.com)'} />
    )
    expect(container.querySelector('img')).toBeNull()
    const links = screen.getAllByRole('link')
    expect(links).toHaveLength(1)
    expect(links[0]).toHaveAttribute('href', 'https://example.com/')
    expect(links[0]).toHaveTextContent('לוגו')
  })

  test('רשימת משימות — תיבות סימון מושבתות', () => {
    render(<MarkdownContent text={'- [x] בוצע\n- [ ] פתוח'} />)
    const boxes = screen.getAllByRole('checkbox')
    expect(boxes).toHaveLength(2)
    expect(boxes[0]).toBeChecked()
    expect(boxes[0]).toBeDisabled()
    expect(boxes[1]).not.toBeChecked()
  })

  test('HTML גולמי — לא מרונדר', () => {
    const { container } = render(<MarkdownContent text={'<script>alert(1)</script><b>מודגש</b>'} />)
    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('b')).toBeNull()
  })

  test('מתמטיקה — KaTeX בשורה ובבלוק', () => {
    const { container } = render(<MarkdownContent text={'נוסחה $$a^2+b^2=c^2$$ בשורה\n\n$$\n\\frac{1}{2}\n$$'} />)
    expect(container.querySelectorAll('.katex').length).toBeGreaterThanOrEqual(2)
    expect(container.querySelector('.katex-display')).not.toBeNull()
  })

  test('$ בודד הוא סימן דולר, לא נוסחה', () => {
    const { container } = render(<MarkdownContent text={'העלות $5 ועוד $10 לחודש'} />)
    expect(container.querySelector('.katex')).toBeNull()
    expect(container.textContent).toContain('העלות $5 ועוד $10 לחודש')
  })

  test('מתמטיקה שבורה — לא זורק', () => {
    expect(() => render(<MarkdownContent text={'$$\n\\frac{1}{\n$$'} />)).not.toThrow()
  })

  test('זרימה: גדר קוד לא סגורה וטבלה חלקית — לא זורק', () => {
    const { rerender } = render(<MarkdownContent text={'```python\nprint("hi")'} />)
    expect(screen.getByRole('region', { name: 'בלוק קוד python' })).toHaveTextContent('print("hi")')
    expect(() => rerender(<MarkdownContent text={'| א | ב |\n| --'} />)).not.toThrow()
    expect(() => rerender(<MarkdownContent text={'**מודגש [קישור](http'} />)).not.toThrow()
    expect(() => rerender(<MarkdownContent text={undefined} />)).not.toThrow()
  })
})
