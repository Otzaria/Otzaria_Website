// שמות תוויות בעברית (שכבת תצוגה בלבד, ממילון המונחים): תווית מוכרת בעברית עם השם המקורי ב-title, תווית לא מוכרת כפי שהיא.
import { describe, expect, test } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import glossary from '@/data/developers/glossary.json'
import { makeIssue } from '@/lib/devhub/hub/testing/fixtures'
import { DEFAULT_FILTERS } from '@/lib/devhub/hub/filters'
import HubFilterBar from './hub/HubFilterBar'
import ItemCell from './hub/ItemCells'
import IssueCard from './IssueCard'
import LabelName, { LabelNamesProvider } from './LabelName'
import { labelNamesOf } from './labelNames'

const names = labelNamesOf(glossary.terms)
const withNames = (ui) => render(<LabelNamesProvider names={names}>{ui}</LabelNamesProvider>)

describe('labelNamesOf', () => {
  test('רק קבוצת התוויות מהמילון, במפתח באותיות קטנות; תרגום זהה למקור לא נשמר', () => {
    expect(names.bug).toBe('באג')
    expect(names['good first issue']).toBe('מתאים למתחיל')
    expect(names.pdf).toBeUndefined()
    expect(Object.keys(names).length).toBeLessThanOrEqual(glossary.terms.filter((t) => t.group === 'labels').length)
  })
})

describe('LabelName', () => {
  test('תווית מוכרת (בכל רישיות): עברית, והשם המקורי ב-title', () => {
    withNames(<LabelName name="Bug" />)
    expect(screen.getByText('באג')).toHaveAttribute('title', 'Bug')
  })

  test('תווית לא מוכרת, או בלי מילון: השם כפי שהוא, משמאל לימין', () => {
    withNames(<LabelName name="needs-design" />)
    expect(screen.getByText('needs-design')).toHaveAttribute('dir', 'ltr')
    render(<LabelName name="bug" />)
    expect(screen.getByText('bug')).toHaveAttribute('dir', 'ltr')
  })
})

describe('שימוש במסכים', () => {
  test('עמודת התגיות וכרטיס המשימה', () => {
    withNames(<><ItemCell id="labels" item={makeIssue({ labels: ['bug', 'custom'] })} /><IssueCard as="div" issue={{ ...makeIssue(), labels: ['crash'] }} /></>)
    expect(screen.getByText('באג')).toBeInTheDocument()
    expect(screen.getByText('custom')).toBeInTheDocument()
    expect(screen.getByText('קריסה')).toBeInTheDocument()
  })

  test('מסנן התגיות: שם עברי עם המקור לצדו, ותווית שנכתבה בשתי רישיות היא אפשרות אחת עם סכום הספירות; הערך שנשלח הוא השם המקורי', async () => {
    const user = userEvent.setup()
    let sent = null
    withNames(<HubFilterBar kind="issues" filters={{ ...DEFAULT_FILTERS }} onChange={(f) => { sent = f }} viewerLogin={null}
      facets={{ labels: [{ value: 'bug', count: 5 }, { value: 'custom', count: 3 }, { value: 'Bug', count: 2 }] }} />)
    await user.click(screen.getByRole('button', { name: /תגיות/ }))
    const options = screen.getAllByRole('option')
    expect(options).toHaveLength(2)
    expect(options[0]).toHaveTextContent('באג')
    expect(options[0]).toHaveTextContent('bug')
    expect(options[0]).toHaveTextContent('7')
    await user.click(options[0])
    expect(sent.labels).toEqual(['bug'])
  })
})
