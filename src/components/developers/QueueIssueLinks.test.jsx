// קישורי ה-issue בשורות "לוגים ואבחון" ו"דיווחים שממתינים": ריפו + מספר, כך שאחרי Transfer issue הקישור מוביל ל-issue הנכון
// (אותו מספר בריפו אחר הוא issue אחר), ושורה בלי שדות הריפו (מהשרת הישן) ממשיכה להיראות כמו קודם.
import { describe, expect, test } from 'vitest'
import { render, screen } from '@testing-library/react'
import LogReports from './LogReports'
import TriageQueue from './TriageQueue'

const log = (o) => ({ reportId: 'r-1', product: 'otzaria', type: 'crash', title: 'קריסה', appVersion: '0.9.99', platform: 'windows', createdAt: '2026-11-28T00:00:00.000Z', issueNumber: null, issueRepo: null, issueUrl: null, files: [{ kind: 'errors', size: 3 }], adminUrl: '/library/admin/app-reports/r-1', ...o })
const triage = (o) => ({ reportId: 'r-1', product: 'otzaria', type: 'crash', trigger: 'manual', title: 'קריסה', appVersion: '0.9.99', platform: 'windows', createdAt: '2026-11-28T00:00:00.000Z', bucket: 'held', hasError: false, triageRuns: 1, linkedIssue: null, linkedIssueRepo: null, linkedIssueUrl: null, adminUrl: '/library/admin/app-reports/r-1', ...o })

describe('LogReports: ה-issue של הדיווח', () => {
  test('ה-issue הועבר לריפו אחר: קישור ל-GitHub עם הריפו והמספר החדשים', () => {
    render(<LogReports total={1} rows={[log({ issueNumber: 77, issueRepo: 'Otzaria/otzaria-library', issueUrl: 'https://github.com/Otzaria/otzaria-library/issues/77' })]} />)
    const link = screen.getByRole('link', { name: /otzaria-library#77/ })
    expect(link).toHaveAttribute('href', 'https://github.com/Otzaria/otzaria-library/issues/77')
  })

  test('אותו מספר בשני ריפואים: שני קישורים שונים', () => {
    render(<LogReports total={2} rows={[
      log({ reportId: 'a', title: 'ראשון', issueNumber: 5, issueRepo: 'Otzaria/otzaria', issueUrl: 'https://github.com/Otzaria/otzaria/issues/5' }),
      log({ reportId: 'b', title: 'שני', issueNumber: 5, issueRepo: 'Otzaria/otzaria-library', issueUrl: 'https://github.com/Otzaria/otzaria-library/issues/5' }),
    ]} />)
    const hrefs = screen.getAllByRole('link', { name: /#5/ }).map((a) => a.getAttribute('href')).sort()
    expect(hrefs).toEqual(['https://github.com/Otzaria/otzaria-library/issues/5', 'https://github.com/Otzaria/otzaria/issues/5'])
  })

  test('שורה בלי שדות הריפו או בלי issue — כמו קודם', () => {
    render(<LogReports total={2} rows={[log({ reportId: 'old', title: 'ישן', issueNumber: 12 }), log({ reportId: 'none', title: 'בלי issue' })]} />)
    expect(screen.getByText('#12')).toBeInTheDocument()
    expect(screen.getAllByText(/^issue/)).toHaveLength(1)
  })
})

describe('TriageQueue: ה-issue המקושר', () => {
  test('הועבר A→B: קישור לריפו ולמספר החדשים', () => {
    render(<TriageQueue total={1} rows={[triage({ linkedIssue: 8, linkedIssueRepo: 'Otzaria/otzaria-library', linkedIssueUrl: 'https://github.com/Otzaria/otzaria-library/issues/8' })]} />)
    expect(screen.getByRole('link', { name: /otzaria-library#8/ })).toHaveAttribute('href', 'https://github.com/Otzaria/otzaria-library/issues/8')
  })

  test('שורה בלי שדות הריפו — מספר בלבד, כמו קודם', () => {
    render(<TriageQueue total={1} rows={[triage({ linkedIssue: 55, linkedIssueRepo: undefined, linkedIssueUrl: undefined })]} />)
    expect(screen.getByText('#55')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /#55/ })).toBeNull()
  })
})
