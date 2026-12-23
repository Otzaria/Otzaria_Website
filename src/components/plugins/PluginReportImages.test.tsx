import { StrictMode } from 'react'
import { render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import PluginReportImages from './PluginReportImages'

afterEach(() => vi.unstubAllGlobals())

it('משאיר תצוגה מקדימה חיה ב-StrictMode ומשחרר כתובות בהחלפה ובסגירה', () => {
  const active = new Set<string>()
  let sequence = 0
  const createObjectURL = vi.fn(() => {
    const url = `blob:preview-${++sequence}`
    active.add(url)
    return url
  })
  const revokeObjectURL = vi.fn((url: string) => active.delete(url))
  vi.stubGlobal('URL', { createObjectURL, revokeObjectURL })
  const file = new File(['png'], 'a.png', { type: 'image/png' })
  const next = new File(['gif'], 'b.gif', { type: 'image/gif' })
  const onChange = vi.fn()
  const { rerender, unmount } = render(
    <StrictMode><PluginReportImages files={[file]} onChange={onChange} /></StrictMode>
  )
  expect(active.has(screen.getByRole('img', { name: 'a.png' }).getAttribute('src')!)).toBe(true)
  expect(active.size).toBe(1)
  rerender(<StrictMode><PluginReportImages files={[next]} onChange={onChange} /></StrictMode>)
  expect(active.has(screen.getByRole('img', { name: 'b.gif' }).getAttribute('src')!)).toBe(true)
  expect(active.size).toBe(1)
  unmount()
  expect(active.size).toBe(0)
  expect(revokeObjectURL).toHaveBeenCalledTimes(createObjectURL.mock.calls.length)
})
