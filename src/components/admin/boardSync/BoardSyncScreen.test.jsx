import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ToastProvider } from '@/components/ui/Toast'
import BoardSyncScreen from './BoardSyncScreen'

const side = (o = {}) => ({ openOnGithub: 10, onBoard: 8, waiting: 1, removedByHuman: 0, missing: 2, ...o })
const health = (o = {}) => ({
  mode: 'dry-run', killed: false, wiring: { hasGithub: true, canWrite: false },
  queue: { pending: 1, inProgress: 0, dead: 0 }, inbox: { pending: 0, inProgress: 0, dead: 0 },
  runs: { tick: { ok: true, lastOkAt: 1766450000000 } }, repos: { total: 91, accessible: 90, scanned: 90, notScanned: 1, failed: 0, excluded: 0 },
  items: { measuredAt: 1766450000000, issues: side(), pullRequests: side({ missing: 0 }) },
  writes: { lastHour: 12, lastMinute: 0, perHour: 400, perMinute: 60 }, breaker: null, alerts: [], ...o,
})
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

let state, posts, stuck, fail
beforeEach(() => {
  state = health(); posts = []; stuck = false; fail = false
  vi.stubGlobal('fetch', vi.fn(async (_url, init = {}) => {
    if (init.method === 'POST') {
      const body = JSON.parse(init.body); posts.push(body)
      if (!stuck) state = health({ ...state, killed: body.action === 'kill' })
      return json({ ok: true })
    }
    return fail ? json({ error: 'ingest_unavailable' }, 503) : json(state)
  }))
})
afterEach(() => vi.unstubAllGlobals())
const show = () => render(<ToastProvider><BoardSyncScreen /></ToastProvider>)

describe('סנכרון הלוחות', () => {
  it('מצב בדיקה: אומר שדבר לא נכתב, מציג את החסרים ואת הפער', async () => {
    show()
    expect(await screen.findByText('מצב בדיקה')).toBeInTheDocument()
    expect(screen.getByText('אין כרגע תקלות.')).toBeInTheDocument()
    expect(screen.getByText('משימות שחסרות בלוח').nextSibling).toHaveTextContent('2')
    const row = within(screen.getByRole('table')).getByRole('row', { name: /נמצאים בלוח/ })
    expect(row).toHaveTextContent('8')
    expect(screen.getByText('12 מתוך 400')).toBeInTheDocument()
  })

  it('עצירה: רק אחרי אישור; אחריה המסך אומר שהסנכרון עצור ומציע להפעיל', async () => {
    show()
    await userEvent.click(await screen.findByRole('button', { name: 'עצור את הסנכרון' }))
    expect(posts).toEqual([])
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'עצור' }))
    expect(await screen.findByText('הסנכרון עצור')).toBeInTheDocument()
    expect(posts).toEqual([{ action: 'kill' }])
    await userEvent.click(screen.getByRole('button', { name: 'הפעל את הסנכרון' }))
    expect(await screen.findByText('מצב בדיקה')).toBeInTheDocument()
    expect(posts.at(-1)).toEqual({ action: 'resume' })
  })

  it('עצור גם בהגדרות השרת: ההפעלה לא מדווחת הצלחה', async () => {
    state = health({ killed: true }); stuck = true
    show()
    await userEvent.click(await screen.findByRole('button', { name: 'הפעל את הסנכרון' }))
    expect(await screen.findByText(/עצור גם בהגדרות השרת/)).toBeInTheDocument()
    expect(screen.getByText('הסנכרון עצור')).toBeInTheDocument()
  })

  it('כשל בטעינה: הודעה בעברית וניסיון חוזר', async () => {
    fail = true
    show()
    expect(await screen.findByRole('heading', { name: /לא הצלחנו לטעון את מצב הסנכרון/ })).toBeInTheDocument()
    fail = false
    await userEvent.click(screen.getByRole('button', { name: /נסה שוב/ }))
    expect(await screen.findByText('מצב בדיקה')).toBeInTheDocument()
  })
})
