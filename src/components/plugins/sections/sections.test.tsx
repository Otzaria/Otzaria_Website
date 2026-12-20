// הנקודה שליד שם התוסף, המקרא, הודעת ההרחבות ופקד המדורים.
import { describe, it, expect, vi } from 'vitest'
import { render, screen, within, fireEvent } from '@testing-library/react'
import PluginTrustDot from './PluginTrustDot'
import PluginMarksLegend from './PluginMarksLegend'
import PluginTrustBadge from './PluginTrustBadge'
import StoreSectionTabs from './StoreSectionTabs'

const GREEN = 'אומת ואושר על ידי אוצריא'
const RED = 'תוכן תורני שנכתב בבינה מלאכותית ולא אומת'
const NOTICE = 'הרחבות אלה אינן חלק מאוצריא: הן פותחו בידי מפתחים עצמאיים, והאחריות עליהן מוטלת על מפתחיהן. התקנת הרחבות רבות עלולה לפגוע בנוחות השימוש — התקינו רק את מה שאתם צריכים.'

describe('PluginTrustDot', () => {
  it.each([
    [{ isVerified: true, aiTorahContent: true }, GREEN, 'bg-success'],
    [{ isVerified: true }, GREEN, 'bg-success'],
    [{ aiTorahContent: true }, RED, 'bg-error'],
  ])('%o → נקודה עם שם נגיש ורמז', (plugin, label, color) => {
    render(<PluginTrustDot plugin={plugin} />)
    const dot = screen.getByRole('img', { name: label })
    expect(dot.querySelector('span')).toHaveClass(color)
    expect(screen.getByRole('tooltip', { hidden: true })).toHaveTextContent(label)
  })

  it('הרחבה בלי תוכן תורני מבינה מלאכותית — בלי נקודה', () => {
    const { container } = render(<PluginTrustDot plugin={{ isVerified: false, aiTorahContent: false }} />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('PluginMarksLegend / PluginTrustBadge', () => {
  it('המקרא מפרט רק את הנקודות שהתבקשו', () => {
    render(<PluginMarksLegend kinds={['red']} />)
    expect(within(screen.getByRole('list', { name: 'מקרא הסימנים' })).getAllByRole('listitem').map((li) => li.textContent)).toEqual([RED])
  })

  it('בדף התוסף — הטקסט כתוב ליד הנקודה', () => {
    const { rerender, container } = render(<PluginTrustBadge plugin={{ isVerified: true }} />)
    expect(screen.getByText(GREEN)).toBeInTheDocument()
    rerender(<PluginTrustBadge plugin={{}} />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('StoreSectionTabs', () => {
  it('"תוספים" ראשון; במאומתים שורת ההסבר, בהרחבות ההודעה הקבועה', () => {
    const onChange = vi.fn()
    const { rerender } = render(<StoreSectionTabs section="verified" onChange={onChange} counts={{ verified: 3, independent: 12 }} />)
    const radios = within(screen.getByRole('radiogroup', { name: 'מדורי החנות' })).getAllByRole('radio')
    expect(radios.map((r) => r.textContent)).toEqual(['תוספים (3)', 'הרחבות (12)'])
    expect(radios[0]).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByText('תוספים אלה פותחו על ידי מפתחים עצמאיים ללא קשר לאוצריא, אבל עברו בדיקה ואישור על ידי צוות אוצריא.')).toBeInTheDocument()
    expect(screen.queryByText(NOTICE)).toBeNull()
    expect(screen.queryByRole('list', { name: 'מקרא הסימנים' })).toBeNull()

    fireEvent.click(radios[1])
    expect(onChange).toHaveBeenCalledWith('independent')

    rerender(<StoreSectionTabs section="independent" onChange={onChange} legendKinds={['red']} />)
    expect(screen.getByText(NOTICE)).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'מקרא הסימנים' })).toHaveTextContent(RED)
  })
})
