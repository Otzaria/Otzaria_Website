// מסך כללי ההקצאה: רשימה, הרשאת עריכה (canManage), יצירה (נוצר כבוי ו-dry-run), הפעלה בלי לבטל dry-run, מחיקה באישור,
// תצוגה מקדימה, יומן, ו"החלה על מלאי קיים" בשני צעדים עם אישור מפורש (confirmInventory) לכל אחד. אחראי ניתוב נפרד מהמפתח.
import { afterEach, describe, expect, test, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import RulesScreen from './RulesScreen'

const QUEUES = { search: { he: 'חיפוש', owners: ['maint'] } }
const rule = (over = {}) => ({
  id: 'search-bugs', name: 'באגים בחיפוש', description: 'באגים בחיפוש עוברים לתור החיפוש', priority: 10, enabled: false, dryRun: true, stopOnMatch: false, version: 3,
  conditions: { repos: ['otzaria'], issueTypes: [], areas: [], sources: [], reportSources: ['app'], labels: { any: ['bug'], all: [], none: [] } },
  actions: [{ type: 'routingQueue', queue: 'search' }, { type: 'assign', login: 'dev-a' }], canManage: { ok: true }, ...over,
})
const PREVIEW = {
  totals: { items: 40, matchedItems: 2, ops: 3, skipped: 1 }, perRule: { 'search-bugs': { matched: 2, planned: 3, skipped: 1 } }, digest: 'a'.repeat(32),
  items: [{ itemKey: 'otzaria#7', matched: ['search-bugs'], planned: [{ ruleId: 'search-bugs', action: 'addLabel', value: 'route:search' }], skipped: [{ ruleId: 'search-bugs', he: 'כבר בערך הרצוי' }] }], truncated: false,
}

function server(handlers = {}) {
  const calls = []
  const fn = vi.fn(async (_url, init) => {
    const body = JSON.parse(init.body)
    calls.push(body)
    const h = handlers[body.op]
    const out = typeof h === 'function' ? h(body) : h
    if (out) return { status: out.status ?? 200, json: async () => out.body }
    if (body.op === 'list') return { status: 200, json: async () => ({ ok: true, rules: [rule()], queues: QUEUES, canCreateGlobal: false, globalDryRun: true }) }
    if (body.op === 'audit') return { status: 200, json: async () => ({ ok: true, entries: [{ at: '2026-12-06T10:00:00Z', actor: 'maint', outcome: 'created', ruleId: 'search-bugs' }] }) }
    return { status: 500, json: async () => ({ ok: false, message: 'לא מטופל בבדיקה' }) }
  })
  vi.stubGlobal('fetch', fn)
  return { fn, calls }
}
afterEach(() => { vi.unstubAllGlobals() })

describe('RulesScreen', () => {
  test('מציג כללים עם מצב בטקסט (לא רק צבע), תנאים, פעולות, ואחראי ניתוב נפרד מהמפתח; ויומן', async () => {
    server()
    render(<RulesScreen />)
    const card = await screen.findByRole('listitem', { name: 'כלל באגים בחיפוש' })
    expect(within(card).getByText('כבוי')).toBeInTheDocument()
    expect(within(card).getByText(/אחת מהתגיות: bug/)).toBeInTheDocument()
    expect(within(card).getByText(/שיוך לתור אחריות: חיפוש \(תווית route:search; אחראי ניתוב, לא מפתח מבצע\)/)).toBeInTheDocument()
    expect(within(card).getByText(/הקצאה למפתח: dev-a \(מפתח מבצע\)/)).toBeInTheDocument()
    expect(screen.getByText('אחראי ניתוב אינו מפתח מבצע')).toBeInTheDocument()
    expect(screen.getByText('המערכת במצב תוכנית בלבד')).toBeInTheDocument()
    expect(await screen.findByText(/נוצר — search-bugs/)).toBeInTheDocument()
  })

  test('בלי הרשאה לנהל את הכלל: צפייה והסבר בלבד, בלי עריכה / הפעלה / מחיקה', async () => {
    server({ list: { body: { ok: true, rules: [rule({ canManage: { ok: false, he: 'נדרשת הרשאת maintain ב-GitHub במאגרים: otzaria' } })], queues: QUEUES, canCreateGlobal: false, globalDryRun: true } } })
    render(<RulesScreen />)
    const card = await screen.findByRole('listitem', { name: 'כלל באגים בחיפוש' })
    expect(within(card).getByText(/צפייה בלבד: נדרשת הרשאת maintain/)).toBeInTheDocument()
    for (const name of ['עריכה', 'מחיקה', /הפעלה/]) expect(within(card).queryByRole('button', { name })).toBeNull()
    expect(within(card).getByRole('button', { name: 'תצוגה מקדימה' })).toBeInTheDocument()
  })

  test('הפעלה: נשלחת עם גרסת הכלל שהוצגה, בלי dryRun:false, וההודעה אומרת שנשאר "תוכנית בלבד"', async () => {
    const user = userEvent.setup()
    const { calls } = server({ 'set-enabled': { body: { ok: true, outcome: 'updated' } } })
    render(<RulesScreen />)
    await user.click(await screen.findByRole('button', { name: 'הפעלה (תוכנית בלבד)' }))
    await waitFor(() => expect(calls.some((c) => c.op === 'set-enabled')).toBe(true))
    const sent = calls.find((c) => c.op === 'set-enabled')
    expect(sent).toEqual({ op: 'set-enabled', id: 'search-bugs', enabled: true, expectedVersion: 3 })
    expect(await screen.findByText(/הכלל הופעל במצב תוכנית בלבד/)).toBeInTheDocument()
  })

  test('409 (הכלל שונה בידי אחר): הודעת אזהרה מהשרת והרשימה נטענת מחדש', async () => {
    const user = userEvent.setup()
    const { calls } = server({ 'set-enabled': { status: 409, body: { ok: false, error: 'conflict', message: 'הכלל שונה בידי מישהו אחר.' } } })
    render(<RulesScreen />)
    await user.click(await screen.findByRole('button', { name: 'הפעלה (תוכנית בלבד)' }))
    expect(await screen.findByText('הכלל שונה בידי מישהו אחר.')).toBeInTheDocument()
    await waitFor(() => expect(calls.filter((c) => c.op === 'list').length).toBe(2))
  })

  test('יצירת כלל: נשלח כבוי ו-dry-run, ואימות השרת מוצג בטופס', { timeout: 30_000 }, async () => {
    const user = userEvent.setup({ delay: null }) // הרבה הקלדות; בלי השהיה בין תווים כדי לא להיתקע בעומס
    let attempt = 0
    const { calls } = server({ save: () => (attempt++ === 0 ? { status: 400, body: { ok: false, error: 'invalid', errors: ['נדרש תיאור בעברית (עד 400 תווים)'] } } : { body: { ok: true, outcome: 'created' } }) })
    render(<RulesScreen />)
    await user.click(await screen.findByRole('button', { name: 'כלל חדש' }))
    const form = screen.getByRole('form', { name: 'כלל חדש' })
    expect(within(form).getByText(/נוצר כבוי ובמצב תוכנית בלבד/)).toBeInTheDocument()
    await user.type(within(form).getByLabelText('מזהה'), 'my-rule')
    await user.type(within(form).getByLabelText('שם'), 'כלל שלי')
    await user.type(within(form).getByLabelText('מאגרים'), 'otzaria')
    await user.type(within(form).getByLabelText('אחת מהתוויות'), 'bug')
    await user.click(within(form).getByRole('button', { name: 'יצירת הכלל' }))
    expect(await screen.findByText('נדרש תיאור בעברית (עד 400 תווים)')).toBeInTheDocument()
    await user.type(within(form).getByLabelText('תיאור בעברית'), 'כלל לדוגמה')
    await user.click(within(form).getByRole('button', { name: 'יצירת הכלל' }))
    await waitFor(() => expect(calls.filter((c) => c.op === 'save')).toHaveLength(2))
    const saved = calls.filter((c) => c.op === 'save')[1]
    expect(saved.expectedVersion).toBeNull()
    expect(saved.rule).toMatchObject({ id: 'my-rule', enabled: false, dryRun: true, conditions: { repos: ['otzaria'], labels: { any: ['bug'] } } })
    expect(await screen.findByText('הכלל נוצר כבוי ובמצב תוכנית בלבד.')).toBeInTheDocument()
  })

  test('עריכה: מזהה נעול, נשלח expectedVersion', async () => {
    const user = userEvent.setup()
    const { calls } = server({ save: { body: { ok: true, outcome: 'updated' } } })
    render(<RulesScreen />)
    await user.click(await screen.findByRole('button', { name: 'עריכה' }))
    const form = screen.getByRole('form', { name: 'עריכת הכלל search-bugs' })
    expect(within(form).getByLabelText('מזהה')).toBeDisabled()
    await user.click(within(form).getByRole('button', { name: 'שמירת השינויים' }))
    await waitFor(() => expect(calls.some((c) => c.op === 'save')).toBe(true))
    expect(calls.find((c) => c.op === 'save')).toMatchObject({ expectedVersion: 3, rule: { id: 'search-bugs', enabled: false, dryRun: true } })
  })

  test('מחיקה: אחרי אישור בדיאלוג בלבד, עם expectedVersion', async () => {
    const user = userEvent.setup()
    const { calls } = server({ delete: { body: { ok: true, outcome: 'deleted' } } })
    render(<RulesScreen />)
    await user.click(await screen.findByRole('button', { name: 'מחיקה' }))
    expect(calls.some((c) => c.op === 'delete')).toBe(false)
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'מחיקה' }))
    await waitFor(() => expect(calls.some((c) => c.op === 'delete')).toBe(true))
    expect(calls.find((c) => c.op === 'delete')).toEqual({ op: 'delete', id: 'search-bugs', expectedVersion: 3 })
  })

  test('תצוגה מקדימה לכלל: סכומים, סיבות דילוג וחתימה', async () => {
    const user = userEvent.setup()
    const { calls } = server({ preview: { body: { ok: true, preview: PREVIEW, ruleIds: ['search-bugs'], globalDryRun: true } } })
    render(<RulesScreen />)
    await user.click(await screen.findByRole('button', { name: 'תצוגה מקדימה' }))
    const view = await screen.findByRole('group', { name: 'תצוגה מקדימה: באגים בחיפוש' })
    expect(calls.find((c) => c.op === 'preview')).toEqual({ op: 'preview', ruleId: 'search-bugs' })
    expect(view).toHaveTextContent('פריטים שנבדקו: 40')
    expect(view).toHaveTextContent('פעולות מתוכננות: 3')
    expect(view).toHaveTextContent('כבר בערך הרצוי: 1')
    expect(view).toHaveTextContent('a'.repeat(32))
  })

  test('החלה על מלאי קיים: אישור התצוגה דורש תיבה מפורשת, ואחריו החלה נפרדת עם תיבה משלה; מצב תוכנית בלבד מוצג כלא-בוצע', async () => {
    const user = userEvent.setup()
    const { calls } = server({
      preview: { body: { ok: true, preview: PREVIEW, ruleIds: ['search-bugs'], globalDryRun: true } },
      'approve-inventory': { body: { ok: true, outcome: 'approved', digest: PREVIEW.digest } },
      'apply-inventory': { body: { ok: true, outcome: 'dry-run', dryRun: true, message: 'x' } },
    })
    render(<RulesScreen />)
    const section = await screen.findByRole('region', { name: 'החלה על מלאי קיים' })
    await user.click(within(section).getByRole('button', { name: 'תצוגה מקדימה לכל הכללים המופעלים' }))
    const approve = await within(section).findByRole('button', { name: 'אישור התצוגה' })
    expect(approve).toBeDisabled()
    await user.click(within(section).getByRole('checkbox', { name: /אני מאשר\/ת החלה על פריטים קיימים/ }))
    await user.click(approve)
    await waitFor(() => expect(calls.some((c) => c.op === 'approve-inventory')).toBe(true))
    expect(calls.find((c) => c.op === 'approve-inventory')).toEqual({ op: 'approve-inventory', digest: PREVIEW.digest, confirmInventory: true })
    const applyBtn = await within(section).findByRole('button', { name: 'החלה על המלאי' })
    expect(applyBtn).toBeDisabled()
    expect(calls.some((c) => c.op === 'apply-inventory')).toBe(false)
    await user.click(within(section).getByRole('checkbox', { name: /אני מאשר\/ת להחיל את הכללים/ }))
    await user.click(applyBtn)
    await waitFor(() => expect(calls.some((c) => c.op === 'apply-inventory')).toBe(true))
    expect(calls.find((c) => c.op === 'apply-inventory')).toEqual({ op: 'apply-inventory', digest: PREVIEW.digest, confirmInventory: true })
    expect(await screen.findByText(/מצב תוכנית בלבד: לא בוצע דבר/)).toBeInTheDocument()
  })

  test('תוכנית ריקה: אי אפשר לאשר החלה', async () => {
    const user = userEvent.setup()
    server({ preview: { body: { ok: true, preview: { ...PREVIEW, totals: { items: 5, matchedItems: 0, ops: 0, skipped: 0 }, perRule: {}, items: [] }, ruleIds: [], globalDryRun: true } } })
    render(<RulesScreen />)
    const section = await screen.findByRole('region', { name: 'החלה על מלאי קיים' })
    await user.click(within(section).getByRole('button', { name: 'תצוגה מקדימה לכל הכללים המופעלים' }))
    await user.click(await within(section).findByRole('checkbox', { name: /אני מאשר\/ת החלה/ }))
    expect(within(section).getByRole('button', { name: 'אישור התצוגה' })).toBeDisabled()
  })

  test('שגיאת טעינה (למשל 403): הודעה בעברית ובלי רשימה', async () => {
    server({ list: { status: 403, body: { ok: false, error: 'forbidden_role', message: 'המסך פתוח למפתחים ולמנהל כללי בלבד.' } } })
    render(<RulesScreen />)
    expect(await screen.findByRole('alert')).toHaveTextContent('המסך פתוח למפתחים ולמנהל כללי בלבד.')
    expect(screen.queryByRole('button', { name: 'כלל חדש' })).toBeNull()
  })
})
