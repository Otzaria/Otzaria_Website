import { useRef } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import PanelResizeHandle from './PanelResizeHandle'

function Panel({ onResize }) {
  const panelRef = useRef(null)
  return <><aside ref={panelRef} style={{ width: 208, transition: 'width 1s' }} />
    <PanelResizeHandle panelRef={panelRef} width={208} min={140} max={480} defaultWidth={208} growDirection={1} onResize={onResize} label="רוחב" /></>
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); document.body.style.cssText = '' })
function start(onResize = vi.fn()) {
  vi.stubGlobal('PointerEvent', MouseEvent)
  document.body.style.userSelect = 'text'
  document.body.style.cursor = 'crosshair'
  const view = render(<Panel onResize={onResize} />)
  const handle = screen.getByRole('separator')
  fireEvent.pointerDown(handle, { button: 0, clientX: 200 })
  expect(document.body.style.userSelect).toBe('none')
  return { ...view, handle, onResize }
}
it('משחזר בחירת טקסט וסמן כשהעורך נסגר באמצע גרירה', () => {
  const { unmount, onResize } = start()
  unmount()
  expect(document.body.style.userSelect).toBe('text')
  expect(document.body.style.cursor).toBe('crosshair')
  expect(onResize).not.toHaveBeenCalled()
})
it.each(['pointerCancel', 'lostPointerCapture', 'pointerUp'])('מסיים גרירה ב-%s פעם אחת', (type) => {
  const { handle, onResize, container } = start()
  fireEvent.pointerMove(handle, { clientX: 450 })
  fireEvent[type](handle)
  fireEvent.pointerUp(handle)
  expect(document.body.style.userSelect).toBe('text')
  expect(document.body.style.cursor).toBe('crosshair')
  expect(container.querySelector('aside').style.transition).toBe('width 1s')
  expect(onResize).toHaveBeenCalledTimes(1)
  expect(onResize).toHaveBeenCalledWith(250)
})
