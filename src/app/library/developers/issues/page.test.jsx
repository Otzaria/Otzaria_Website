// הדף מעביר את פרמטרי הכתובת (כולל חוזרים) כ-URLSearchParams ל-HubPage בסוג הנכון.
import { expect, test, vi } from 'vitest'
import DevelopersIssuesPage from './page'
import DevelopersPrsPage from '../prs/page'

const hubPage = vi.fn(() => null)
vi.mock('@/components/developers/hub/HubPage', () => ({ default: (props) => hubPage(props) }))

test('issues ו-prs: סוג נכון ופרמטרים חוזרים נשמרים', async () => {
  const issues = await DevelopersIssuesPage({ searchParams: Promise.resolve({ label: ['bug', 'ux'], q: 'x' }) })
  expect(issues.props.kind).toBe('issues')
  expect(issues.props.searchParams.getAll('label')).toEqual(['bug', 'ux'])
  const prs = await DevelopersPrsPage({ searchParams: Promise.resolve({}) })
  expect(prs.props.kind).toBe('prs')
  expect(prs.props.searchParams.toString()).toBe('')
})
