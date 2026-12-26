// תא "אחראי ניתוב": תור לפי תווית route:<queue> מוצג בנפרד מהמפתח המבצע (עמודת "מטפל"); בלי תור — מתחזקים משוערים ומסומנים כך.
import { describe, expect, test } from 'vitest'
import { render, screen } from '@testing-library/react'
import { makeIssue } from '@/lib/devhub/hub/testing/fixtures'
import ItemCell from './ItemCells'

describe('ItemCell: אחראי ניתוב', () => {
  test('תווית route:search: "תור: search" עם הסבר התווית, והמפתח המבצע בתא נפרד', () => {
    const item = makeIssue({ labels: ['bug', 'route:search'], assignees: ['dev-a'], maintainers: [{ login: 'ypl', inferred: true }] })
    const { container: owner } = render(<ItemCell id="owner" item={item} />)
    expect(owner).toHaveTextContent('תור: search')
    expect(owner).not.toHaveTextContent('ypl')
    expect(owner.querySelector('[title="תווית route:search"]')).not.toBeNull()
    const { container: assignee } = render(<ItemCell id="assignees" item={item} />)
    expect(assignee).toHaveTextContent('dev-a')
    expect(assignee).not.toHaveTextContent('search')
  })

  test('בלי תור: המתחזקים המשוערים מסומנים "משוער", ובלי שניהם — מקף עם שם נגיש', () => {
    const { container } = render(<ItemCell id="owner" item={makeIssue({ maintainers: [{ login: 'ypl', inferred: true }] })} />)
    expect(container).toHaveTextContent('ypl')
    expect(container).toHaveTextContent('משוער')
    render(<ItemCell id="owner" item={makeIssue()} />)
    expect(screen.getByLabelText('אין ערך')).toBeInTheDocument()
  })
})
