import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UPLOAD_FAILED, UPLOAD_OFFLINE, useAttachmentUploads } from './useAttachmentUploads'

/** XMLHttpRequest מדומה — הטסט שולט מתי ההעלאה מתקדמת / מסתיימת */
class MockXHR {
  static instances = []
  constructor() {
    this.upload = {}
    this.status = 0
    this.responseText = ''
    this.aborted = false
    MockXHR.instances.push(this)
  }
  open(method, url) {
    this.method = method
    this.url = url
  }
  send(body) {
    this.body = body
  }
  abort() {
    this.aborted = true
    this.onabort?.()
  }
  progress(loaded, total) {
    this.upload.onprogress?.({ lengthComputable: true, loaded, total })
  }
  respond(status, body) {
    this.status = status
    this.responseText = typeof body === 'string' ? body : JSON.stringify(body)
    this.onload?.()
  }
  fail() {
    this.onerror?.()
  }
}

const pdf = (name = 'a.pdf', size = 1000) => new File([new Uint8Array(size)], name, { type: 'application/pdf' })
const attachment = (id) => ({ id, filename: 'a.pdf', kind: 'pdf', size: 1000, contentType: 'application/pdf' })

describe('useAttachmentUploads', () => {
  beforeEach(() => {
    MockXHR.instances = []
    vi.stubGlobal('XMLHttpRequest', MockXHR)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('מעלה מיד, מדווח התקדמות ומסיים עם הקובץ מהשרת', () => {
    const { result } = renderHook(() => useAttachmentUploads())
    act(() => result.current.add([pdf()]))
    expect(result.current.items).toHaveLength(1)
    expect(result.current.items[0]).toMatchObject({ name: 'a.pdf', kind: 'pdf', status: 'uploading', progress: 0 })
    expect(result.current.uploading).toBe(true)
    const xhr = MockXHR.instances[0]
    expect(xhr.method).toBe('POST')
    expect(xhr.url).toBe('/api/ai/attachments')
    expect(xhr.body).toBeInstanceOf(FormData)
    expect(xhr.body.get('file')).toBeInstanceOf(File)

    act(() => xhr.progress(50, 100))
    expect(result.current.items[0].progress).toBe(0.5)

    act(() => xhr.respond(201, { attachment: attachment('att1') }))
    expect(result.current.items[0]).toMatchObject({ status: 'done', progress: 1, attachment: attachment('att1') })
    expect(result.current.uploading).toBe(false)
    expect(result.current.readyIds).toEqual(['att1'])
    expect(result.current.readyAttachments).toEqual([attachment('att1')])
  })

  it('שגיאה מהשרת — ההודעה שלו; בלי JSON — הודעה כללית; בלי רשת — אין חיבור', () => {
    const { result } = renderHook(() => useAttachmentUploads())
    act(() => result.current.add([pdf('1.pdf'), pdf('2.pdf'), pdf('3.pdf')]))
    const [a, b, c] = MockXHR.instances
    act(() => a.respond(400, { error: 'הקובץ פגום' }))
    act(() => b.respond(500, '<html>'))
    act(() => c.fail())
    expect(result.current.items.map((i) => i.error)).toEqual(['הקובץ פגום', UPLOAD_FAILED, UPLOAD_OFFLINE])
    expect(result.current.items.every((i) => i.status === 'error')).toBe(true)
    expect(result.current.hasErrors).toBe(true)
    expect(result.current.readyIds).toEqual([])
  })

  it('קובץ לא תקין לא מועלה ומסומן בשגיאה', () => {
    const { result } = renderHook(() => useAttachmentUploads())
    act(() => result.current.add([new File(['x'], 'setup.exe')]))
    expect(MockXHR.instances).toHaveLength(0)
    expect(result.current.items[0].status).toBe('error')
    expect(result.current.items[0].error).toMatch(/אינו נתמך/)
  })

  it('מעבר למגבלת הקבצים להודעה — השישי נפסל', () => {
    const { result } = renderHook(() => useAttachmentUploads())
    act(() => result.current.add([pdf('1.pdf'), pdf('2.pdf'), pdf('3.pdf')]))
    act(() => result.current.add([pdf('4.pdf'), pdf('5.pdf'), pdf('6.pdf')]))
    expect(MockXHR.instances).toHaveLength(5)
    expect(result.current.items[5].status).toBe('error')
    expect(result.current.items[5].error).toMatch(/עד 5 קבצים/)
  })

  it('remove מבטל העלאה באמצע ומסיר את הפריט', () => {
    const { result } = renderHook(() => useAttachmentUploads())
    act(() => result.current.add([pdf()]))
    const id = result.current.items[0].localId
    act(() => result.current.remove(id))
    expect(MockXHR.instances[0].aborted).toBe(true)
    expect(result.current.items).toEqual([])
    expect(result.current.uploading).toBe(false)
  })

  it('reset מנקה הכול ומבטל העלאות', () => {
    const { result } = renderHook(() => useAttachmentUploads())
    act(() => result.current.add([pdf('1.pdf'), pdf('2.pdf')]))
    act(() => MockXHR.instances[0].respond(201, { attachment: attachment('x') }))
    act(() => result.current.reset())
    expect(result.current.items).toEqual([])
    expect(MockXHR.instances[1].aborted).toBe(true)
    expect(MockXHR.instances[0].aborted).toBe(false)
  })

  it('בפירוק הרכיב מבטל את כל ההעלאות', () => {
    const { result, unmount } = renderHook(() => useAttachmentUploads())
    act(() => result.current.add([pdf()]))
    unmount()
    expect(MockXHR.instances[0].aborted).toBe(true)
  })
})
