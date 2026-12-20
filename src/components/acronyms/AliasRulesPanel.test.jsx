import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import AliasRulesPanel from './AliasRulesPanel'

const category = { kind: 'category', pattern: 'תלמוד בבלי', replacement: 'תלמוד בבלי' }
const catalog = { ready: true, prepared: [], effectiveRules: [], effective: new Map(), perRule: new Map() }

test('an identical category prefix can be previewed and added to the basket', () => {
  const onAdd = vi.fn()
  const onError = vi.fn()
  render(<AliasRulesPanel rules={[]} catalog={catalog} basket={[]} pending={[]} room={2} onAdd={onAdd} onError={onError} onClose={() => {}} />)
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'category' } })
  const inputs = screen.getAllByRole('textbox')
  fireEvent.change(inputs[0], { target: { value: category.pattern } })
  fireEvent.change(inputs[1], { target: { value: category.replacement } })
  fireEvent.click(screen.getByRole('button', { name: /תצוגה מקדימה/ }))
  expect(onError).not.toHaveBeenCalled()
  expect(screen.getByText(/אי אפשר להציג כאן את הכינויים שישתנו/)).toBeInTheDocument()
  expect(screen.queryByText('לא ישתנה אף כינוי נגזר.')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /לסל/ }))
  expect(onAdd).toHaveBeenCalledWith({ type: 'rule-add', ...category })
})

test('category removal displays app-only impact and preserves the natural key', () => {
  const rule = { id: 7, ...category }
  const onAdd = vi.fn()
  render(<AliasRulesPanel rules={[rule]} catalog={{ ...catalog, effectiveRules: [rule] }} basket={[]} pending={[]} room={2} onAdd={onAdd} onError={vi.fn()} onClose={() => {}} />)
  expect(screen.getByText('בתוכנה')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'הצעת מחיקה' }))
  expect(screen.getByText(/אי אפשר להציג כאן את הכינויים שישתנו/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /לסל/ }))
  expect(onAdd).toHaveBeenCalledWith({ type: 'rule-remove', ...category })
})
