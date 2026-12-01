import { expect, test } from 'vitest'
import { render, screen } from '@testing-library/react'
import DevelopersGlossaryPage from './page'

test('a new glossary URL query replaces the previous local search state', async () => {
  const { rerender } = render(await DevelopersGlossaryPage({ searchParams: Promise.resolve({ q: 'run-ci' }) }))
  expect(screen.getByRole('searchbox', { name: 'חיפוש מונח' })).toHaveValue('run-ci')
  rerender(await DevelopersGlossaryPage({ searchParams: Promise.resolve({ q: 'Draft' }) }))
  expect(screen.getByRole('searchbox', { name: 'חיפוש מונח' })).toHaveValue('Draft')
  expect(screen.getByRole('heading', { name: 'טיוטה' })).toBeInTheDocument()
})
