import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import useRuleCatalog from './useRuleCatalog'

afterEach(() => vi.useRealTimers())

test('category-only basket edits reuse the catalog while retaining editable rules', async () => {
  vi.useFakeTimers()
  const books = [{ title: 'תוספות על ברכות', aliases: [] }]
  const rules = [{ id: 1, kind: 'phrase', pattern: 'תוספות', replacement: 'תוס' }]
  const category = { type: 'rule-add', kind: 'category', pattern: 'תלמוד בבלי', replacement: 'תלמוד בבלי' }
  const { result, rerender } = renderHook(({ basket }) => useRuleCatalog(books, rules, basket), {
    initialProps: { basket: [] },
  })
  await act(async () => vi.runAllTimersAsync())
  const master = result.current.master
  rerender({ basket: [category] })
  await act(async () => vi.runAllTimersAsync())
  expect(result.current.effective).toBe(master)
  expect(result.current.effectiveRules).toContainEqual({ id: 2, kind: 'category', pattern: 'תלמוד בבלי', replacement: 'תלמוד בבלי' })
  rerender({ basket: [category, { type: 'rule-remove', ...rules[0] }] })
  await act(async () => vi.runAllTimersAsync())
  expect(result.current.effective).not.toBe(master)
  expect(result.current.effective.size).toBe(0)
})
