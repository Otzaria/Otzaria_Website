// סדר כותרות (axe heading-order, WCAG 1.3.1): בכל עמוד באזור המפתחים יש h1 מה-layout, ולכן הכותרת הראשונה בתוכן חייבת להיות h2
// ואסור לדלג רמה (h2 ← h4). הבדיקות כאן רצות על הרכיבים עצמם: הכותרת הראשונה שהם מרנדרים היא h2 וללא דילוג.
import { describe, expect, test, vi } from 'vitest'
import { render } from '@testing-library/react'
import LinkList from '@/components/data-display/LinkList'
import onboarding from '@/data/developers/onboarding.json'
import FreeTasksView from './automation/FreeTasksView'
import LogReports from './LogReports'
import OnboardingSteps from './OnboardingSteps'
import ResolvedQueue from './ResolvedQueue'
import ReviewQueue from './ReviewQueue'
import TransferQueue from './TransferQueue'

vi.mock('next/link', () => ({ default: ({ href, prefetch, children, ...rest }) => <a href={href} {...rest}>{children}</a> }))

const levels = (container) => [...container.querySelectorAll('h1,h2,h3,h4,h5,h6')].map((h) => Number(h.tagName[1]))
function expectValidOrder(container) {
  const found = levels(container)
  expect(found.length).toBeGreaterThan(0)
  expect(found[0]).toBe(2)
  found.forEach((level, i) => { if (i) expect(level).toBeLessThanOrEqual(found[i - 1] + 1) })
}

const pr = (o) => ({
  repo: 'otzaria', number: 1, title: 'pr', url: 'https://github.com/Otzaria/otzaria/pull/1', author: 'dev', draft: false, base: 'dev', nonDefaultBase: false, stackedOn: null,
  automated: false, ci: 'passing', ciDidNotRun: false, failed: [], waitingOn: 'maintainer', reasons: ['לא התבקשה סקירה'], reviewDecision: null, mergeable: 'MERGEABLE',
  reviewRequested: [], reviewers: [], closes: [], labels: [], updatedAt: '2026-11-20', ageDays: 5, idleDays: 2, ...o,
})

describe('סדר כותרות באזור המפתחים', () => {
  test('מסלול ההצטרפות: כותרת h2 לפני כותרות השלבים', () => {
    expectValidOrder(render(<OnboardingSteps steps={onboarding.steps} />).container)
  })
  test('תור הסקירה: כותרת הקבוצה h2, כרטיסי ה-PR h3', () => {
    const { container } = render(<ReviewQueue rows={[pr({ number: 1, title: 'תיקון חיפוש' }), pr({ number: 2, title: 'שיפור', repo: 'Otzaria_Website' })]} />)
    expectValidOrder(container)
    expect(container.querySelectorAll('h3').length).toBeGreaterThan(0)
  })
  test('אימות פתרונות: כותרת h2 לפני כרטיסי ה-issue', () => {
    const rows = [{ number: 5, title: 'שגיאה בהצגה', url: 'https://github.com/Otzaria/otzaria/issues/5', status: 'released', basis: 'closing-pr', suggestion: 'לסגור', outsiderCommentsAfterMerge: 0, updatedAt: '2026-11-01', prs: [] }]
    expectValidOrder(render(<ResolvedQueue rows={rows} release={null} />).container)
  })
  test('תור העברות: כותרת h2 לפני כרטיסי ה-issue', () => {
    const rows = [{ number: 7, title: 'דיווח', url: 'https://github.com/Otzaria/Otzaria_Website/issues/7', status: 'open', targetRepo: 'otzaria', confidence: 'high', alternatives: [], implications: [], blocked: false, rationale: '', linkedPrs: [], repo: 'Otzaria_Website' }]
    expectValidOrder(render(<TransferQueue rows={rows} />).container)
  })
  test('משימות פנויות: כותרת כל קבוצה h2', () => {
    const model = { total: 1, excluded: {}, groups: [{ id: 'ready', he: 'מוכנות לפיתוח', count: 0, hint: 'רמז', rows: [] }, { id: 'review', he: 'דורשות בירור', count: 0, hint: 'רמז', rows: [] }] }
    expectValidOrder(render(<FreeTasksView model={model} />).container)
  })
  test('כותרות הפוטר (LinkList) הן h2 ולא h3, כדי שלא ידלגו מ-h1', () => {
    expectValidOrder(render(<LinkList title="קישורים מהירים" links={[{ href: '/x', label: 'x' }]} />).container)
  })
})

describe('מטרות מגע של קישורי טקסט באזור המפתחים (WCAG 2.5.8, לפחות 24px)', () => {
  const hasMinHeight = (el) => el.className.split(/\s+/).includes('min-h-[24px]')
  test('מסלול ההצטרפות: קישור פנימי', () => {
    const { container } = render(<OnboardingSteps steps={onboarding.steps} />)
    const internal = [...container.querySelectorAll('a')].filter((a) => !a.hasAttribute('target'))
    expect(internal.length).toBeGreaterThan(0)
    internal.forEach((a) => expect(hasMinHeight(a)).toBe(true))
  })
  test('דיווחים עם קבצי אבחון: קישור הכותרת', () => {
    const rows = [{ reportId: 'r1', type: 'crash', title: 'קריסה', appVersion: '1.0', platform: 'windows', files: [{ kind: 'errorLog' }], createdAt: '2026-12-01T10:00:00Z', adminUrl: '/admin/x' }]
    const { container } = render(<LogReports rows={rows} total={1} />)
    const link = container.querySelector('h3 a')
    expect(hasMinHeight(link)).toBe(true)
  })
})
