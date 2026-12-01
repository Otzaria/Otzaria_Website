// תצוגת המתחזק: התלויות בין מאגרים — הראיה (נתיבי קבצים ארוכים) נשברת בשורה ולא גורמת לגלילה אופקית ב-390px;
// המאגרים של המתחזק תמיד עם "לפי פעילות, לא רשמי".
import { describe, expect, test } from 'vitest'
import { render, screen } from '@testing-library/react'
import { DependencyList, MaintainerRepoList } from './MaintainerSections'

const LONG = 'pubspec.yaml:dependency_overrides.characters (path pkgs/characters) ; pubspec.yaml:dependency_overrides.collection (path pkgs/collection)'

describe('MaintainerSections', () => {
  test('ראיה ארוכה: משמאל לימין, ונשברת (בלי whitespace-nowrap)', () => {
    render(<DependencyList deps={{ outgoing: [{ from: 'otzaria', to: 'positioned_sliver_list', kind: 'code', type: 'pubspec-git-dep', evidence: LONG }], incoming: [] }} kinds={{ code: 'תלות קוד' }} names={{}} />)
    const ev = screen.getByText(LONG)
    expect(ev).toHaveAttribute('dir', 'ltr')
    expect(ev.className).not.toMatch(/whitespace-nowrap/)
    expect(ev.className).toMatch(/break-all|\[overflow-wrap:anywhere\]/)
    expect(screen.getByText('תלוי ב-', { exact: false })).toBeInTheDocument()
  })

  test('המאגרים של המתחזק — עם התווית "לפי פעילות, לא רשמי", ומאגר בלי הרשאה מסומן', () => {
    render(<MaintainerRepoList login="dev-a" repos={['a', 'b']} visible={['a']} names={{}} />)
    expect(screen.getByRole('heading', { name: /המאגרים של/ })).toHaveTextContent('לפי פעילות, לא רשמי')
    expect(screen.getByText('אין הרשאה לצפייה')).toBeInTheDocument()
  })
})
