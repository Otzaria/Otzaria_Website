// ניהול ישיר של פריט מתוך הרשימה: פעולה ישירה, פעולה רגישה (תצוגה מקדימה → אישור → ביצוע), 409, מצב תוכנית בלבד בשרת, וכיבוי.
import { afterEach, describe, expect, test, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { makeIssue, makePr } from '@/lib/devhub/hub/testing/fixtures'
import InlineActionPanel from './InlineActionPanel'

const reply = (status, body) => ({ status, json: async () => body })
const stubFetch = (...responses) => {
  const fn = vi.fn()
  for (const r of responses) fn.mockResolvedValueOnce(r)
  vi.stubGlobal('fetch', fn)
  return fn
}
const bodyOf = (fn, i) => JSON.parse(fn.mock.calls[i][1].body)
const pick = async (user, label, option) => {
  await user.click(screen.getByRole('button', { name: new RegExp(label) }))
  await user.click(screen.getByRole('option', { name: option }))
}
afterEach(() => { vi.unstubAllGlobals() })

describe('InlineActionPanel', () => {
  test('פעולה ישירה (עדיפות): נשלחת פעם אחת, עם הערך הנוכחי כ-expected, ומעדכנת את הפריט', async () => {
    const user = userEvent.setup()
    const fetchFn = stubFetch(reply(200, { ok: true, result: 'done', done: ['העדיפות עודכנה'] }))
    const onApplied = vi.fn()
    const onRefresh = vi.fn()
    const item = makeIssue({ number: 5, priority: 'Low' })
    render(<InlineActionPanel item={item} actionsEnabled onApplied={onApplied} onRefresh={onRefresh} />)
    await pick(user, 'פעולת ניהול', 'שינוי עדיפות')
    await pick(user, 'ערך חדש', 'גבוהה')
    await user.click(screen.getByRole('button', { name: 'שמירה' }))
    await waitFor(() => expect(onApplied).toHaveBeenCalledTimes(1))
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(fetchFn.mock.calls[0][0]).toBe('/api/developers/actions')
    expect(bodyOf(fetchFn, 0)).toMatchObject({ action: 'set-priority', repo: 'otzaria', number: 5, value: 'High', expected: 'Low', dryRun: false })
    expect(onApplied.mock.calls[0].slice(1)).toEqual(['set-priority', { value: 'High' }])
    expect(onRefresh).toHaveBeenCalledTimes(1) // אחרי הצלחה הנתונים נטענים מחדש מ-GitHub
    expect(await screen.findByText('בוצע.')).toBeInTheDocument()
  })

  test('פעולה רגישה (הוספת מטפל): קודם תצוגה מקדימה, ורק אחרי אישור מפורש — ביצוע, עם אותו מפתח idempotency', async () => {
    const user = userEvent.setup()
    const fetchFn = stubFetch(
      reply(200, { ok: true, result: 'dry-run', plan: [{ description: 'הוספת dev-b כמטפל ב-issue 5' }] }),
      reply(200, { ok: true, result: 'done', done: ['dev-b נוסף'] }),
    )
    const onApplied = vi.fn()
    const onRefresh = vi.fn()
    render(<InlineActionPanel item={makeIssue({ number: 5, assignees: ['dev-a'] })} actionsEnabled onApplied={onApplied} onRefresh={onRefresh} />)
    await pick(user, 'פעולת ניהול', 'הוספת מטפל')
    await user.type(screen.getByLabelText('שם המשתמש ב-GitHub'), 'dev-b')
    expect(screen.queryByRole('group', { name: 'אישור לפני ביצוע' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'תצוגה מקדימה' }))
    const confirm = await screen.findByRole('group', { name: 'אישור לפני ביצוע' })
    expect(confirm).toHaveTextContent('הוספת dev-b כמטפל ב-issue 5')
    expect(confirm).toHaveFocus()
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(bodyOf(fetchFn, 0)).toMatchObject({ action: 'assign', assignee: 'dev-b', expected: ['dev-a'], dryRun: true })
    expect(onApplied).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'אישור וביצוע' }))
    await waitFor(() => expect(onApplied).toHaveBeenCalledTimes(1))
    expect(fetchFn).toHaveBeenCalledTimes(2)
    expect(bodyOf(fetchFn, 1)).toMatchObject({ action: 'assign', dryRun: false })
    expect(bodyOf(fetchFn, 1).idempotencyKey).toBe(bodyOf(fetchFn, 0).idempotencyKey)
    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('בוצע.')).toBeInTheDocument()
  })

  test('חזרה לעריכה מבטלת את האישור ולא שולחת כתיבה', async () => {
    const user = userEvent.setup()
    const fetchFn = stubFetch(reply(200, { ok: true, result: 'dry-run', plan: [{ description: 'שלב' }] }))
    render(<InlineActionPanel item={makeIssue()} actionsEnabled />)
    await pick(user, 'פעולת ניהול', 'שיוך ללוח העבודה')
    await user.click(screen.getByRole('button', { name: 'תצוגה מקדימה' }))
    await user.click(await screen.findByRole('button', { name: 'חזרה לעריכה' }))
    expect(screen.queryByRole('group', { name: 'אישור לפני ביצוע' })).toBeNull()
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  test('409: מציג את הערך הנוכחי ב-GitHub בעברית, ומרענן את הנתונים; לא מעדכן את הפריט', async () => {
    const user = userEvent.setup()
    stubFetch(reply(409, { ok: false, error: 'conflict', message: 'שונה', current: ['dev-x'] }))
    const onApplied = vi.fn()
    const onRefresh = vi.fn()
    render(<InlineActionPanel item={makeIssue({ labels: ['bug'] })} actionsEnabled onApplied={onApplied} onRefresh={onRefresh} />)
    await pick(user, 'פעולת ניהול', 'שינוי סוג')
    await pick(user, 'ערך חדש', 'תכונה')
    await user.click(screen.getByRole('button', { name: 'שמירה' }))
    expect(await screen.findByText(/מישהו אחר שינה את הפריט/)).toBeInTheDocument()
    expect(screen.getByText(/הערך הנוכחי ב-GitHub/)).toHaveTextContent('dev-x')
    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(onApplied).not.toHaveBeenCalled()
  })

  test('השרת במצב תוכנית בלבד: הביצוע חוזר כ-dry-run, ההודעה אומרת שלא בוצע שינוי, והפריט לא מתעדכן', async () => {
    const user = userEvent.setup()
    stubFetch(
      reply(200, { ok: true, result: 'dry-run', plan: [{ description: 'שלב א' }] }),
      reply(200, { ok: true, result: 'dry-run', plan: [{ description: 'שלב א' }] }),
    )
    const onApplied = vi.fn()
    render(<InlineActionPanel item={makeIssue()} actionsEnabled onApplied={onApplied} />)
    await pick(user, 'פעולת ניהול', 'שיוך ללוח העבודה')
    await user.click(screen.getByRole('button', { name: 'תצוגה מקדימה' }))
    await user.click(await screen.findByRole('button', { name: 'אישור וביצוע' }))
    expect(await screen.findByText(/השרת במצב תוכנית בלבד: לא בוצע שינוי ב-GitHub/)).toBeInTheDocument()
    expect(onApplied).not.toHaveBeenCalled()
  })

  test('קלט לא תקין: הודעה מיידית ובלי בקשה לשרת', async () => {
    const user = userEvent.setup()
    const fetchFn = stubFetch()
    render(<InlineActionPanel item={makeIssue()} actionsEnabled />)
    await pick(user, 'פעולת ניהול', 'קישור ל-PR או ל-issue')
    await user.type(screen.getByLabelText('הפניה (מאגר#מספר)'), 'לא תקין')
    await user.click(screen.getByRole('button', { name: 'תצוגה מקדימה' }))
    expect(screen.getByRole('alert')).toHaveTextContent('מאגר#מספר')
    expect(fetchFn).not.toHaveBeenCalled()
  })

  test('שגיאת הרשאה מהשרת מוצגת בעברית ואינה מרעננת', async () => {
    const user = userEvent.setup()
    stubFetch(reply(403, { ok: false, error: 'github_permission' }))
    const onRefresh = vi.fn()
    render(<InlineActionPanel item={makeIssue()} actionsEnabled onRefresh={onRefresh} />)
    await pick(user, 'פעולת ניהול', 'שינוי תחום')
    await pick(user, 'ערך חדש', 'חיפוש')
    await user.click(screen.getByRole('button', { name: 'שמירה' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('אין הרשאה מספיקה במאגר')
    expect(onRefresh).not.toHaveBeenCalled()
  })

  test('הפעולות כבויות: אין בורר פעולות; PR — הסבר שמיזוג וסקירה נשארים ב-GitHub', () => {
    const { rerender } = render(<InlineActionPanel item={makeIssue()} actionsEnabled={false} />)
    expect(screen.queryByRole('button', { name: /פעולת ניהול/ })).toBeNull()
    expect(screen.getByText('פעולות הניהול אינן פעילות באתר.')).toBeInTheDocument()
    rerender(<InlineActionPanel item={makePr()} actionsEnabled />)
    expect(screen.queryByRole('button', { name: /פעולת ניהול/ })).toBeNull()
    expect(screen.getByText(/מיזוג, סקירה ו-Diff נשארים ב-GitHub/)).toBeInTheDocument()
  })

  test('לקיחה: כשמתג הלקיחה דלוק מוצג "קח לטיפולי" לפריט פנוי', () => {
    render(<InlineActionPanel item={makeIssue({ status: 'מוכן לטיפול' })} viewerLogin="vol" takeEnabled />)
    expect(screen.getByRole('button', { name: 'קח לטיפולי' })).toBeInTheDocument()
  })
})
