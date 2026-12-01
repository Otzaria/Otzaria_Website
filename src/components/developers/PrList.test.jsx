import { expect, test } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import PrList from './PrList'

const row = (number, title, waitingOn = 'maintainer') => ({
  number, title, repo: 'otzaria', url: `https://github.com/Otzaria/otzaria/pull/${number}`,
  waitingOn, ci: 'passing', reasons: [], reviewRequested: [], closes: [], labels: [],
})

test('an active search remains clearable after refreshed results shrink to one PR', async () => {
  const user = userEvent.setup()
  const { rerender } = render(<PrList title="ה-PR שלי" rows={[row(1, 'first'), row(2, 'second')]} empty="ריק" />)
  await user.type(screen.getByRole('searchbox'), 'first{Enter}')
  expect(screen.queryByRole('link', { name: /second/ })).toBeNull()
  rerender(<PrList title="ה-PR שלי" rows={[row(2, 'second')]} empty="ריק" />)
  await user.click(screen.getByRole('button', { name: 'נקה סינון' }))
  expect(screen.getByRole('link', { name: /second/ })).toBeInTheDocument()
})

test('an active status remains clearable when the matching PR disappears', async () => {
  const user = userEvent.setup()
  const { rerender } = render(<PrList title="ה-PR שלי" rows={[row(1, 'first', 'author'), row(2, 'second')]} empty="ריק" />)
  await user.click(screen.getByRole('button', { name: /ממתין לכותב/ }))
  rerender(<PrList title="ה-PR שלי" rows={[row(2, 'second')]} empty="ריק" />)
  await user.click(screen.getByRole('button', { name: 'נקה סינון' }))
  expect(screen.getByRole('link', { name: /second/ })).toBeInTheDocument()
})
