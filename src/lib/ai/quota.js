/**
 * מכסות השימוש של צ'אט ה-AI — לוגיקה טהורה (quota.test.mjs).
 *
 * שני חלונות לכל משתמש, כמו במסך השימוש של Claude:
 *   "סשן נוכחי" — 5 שעות מהבקשה הראשונה בחלון; "שבוע נוכחי" — 7 ימים מהבקשה הראשונה בחלון.
 * חלון שנגמר אינו נפתח מעצמו: הבקשה הבאה פותחת חלון חדש (openWindows). כל עוד אין חלון פתוח — הניצול 0%.
 * המכסה נמדדת בעלות משוערת (דולר), ומוצגת למשתמש באחוזים בלבד. למנהל — גם בדולרים.
 */

export const SESSION_MS = 5 * 60 * 60 * 1000
export const WEEK_MS = 7 * 24 * 60 * 60 * 1000

/**
 * החלון הנוכחי, או null כשאין חלון פתוח (מעולם לא נפתח, או שנגמר).
 * @param {Date|string|number|null|undefined} start
 * @param {Date|number} now
 * @param {number} durationMs
 * @returns {{ start: Date, resetsAt: Date } | null}
 */
export function currentWindow(start, now, durationMs) {
  if (!start) return null
  const s = new Date(start)
  if (Number.isNaN(s.getTime())) return null
  const resetsAt = new Date(s.getTime() + durationMs)
  return toMs(now) < resetsAt.getTime() ? { start: s, resetsAt } : null
}

/**
 * תחילות החלונות אחרי בקשה עכשיו: חלון פתוח נשמר, חלון שנגמר (או שלא היה) נפתח עכשיו.
 * @returns {{ sessionStart: Date, weekStart: Date, changed: boolean }}
 */
export function openWindows({ sessionStart, weekStart }, now) {
  const session = currentWindow(sessionStart, now, SESSION_MS)
  const week = currentWindow(weekStart, now, WEEK_MS)
  const nowDate = new Date(toMs(now))
  return {
    sessionStart: session ? session.start : nowDate,
    weekStart: week ? week.start : nowDate,
    changed: !session || !week,
  }
}

/**
 * המכסות בפועל: אישיות כשהוגדרו, אחרת ברירות המחדל.
 * @param {{ sessionLimitUsd?: number|null, weeklyLimitUsd?: number|null, blocked?: boolean } | null | undefined} userLimit
 * @param {{ defaultSessionLimitUsd?: number, defaultWeeklyLimitUsd?: number }} settings
 */
export function effectiveLimits(userLimit, settings) {
  const pick = (own, def) => (typeof own === 'number' && own >= 0 ? own : typeof def === 'number' && def >= 0 ? def : 0)
  return {
    sessionLimitUsd: pick(userLimit?.sessionLimitUsd, settings?.defaultSessionLimitUsd),
    weeklyLimitUsd: pick(userLimit?.weeklyLimitUsd, settings?.defaultWeeklyLimitUsd),
    blocked: userLimit?.blocked === true,
  }
}

/**
 * מצב המכסות של משתמש.
 * @param {{ limits: ReturnType<typeof effectiveLimits>, sessionStart?: any, weekStart?: any, sessionUsedUsd: number, weekUsedUsd: number, now: Date|number }} p
 *   sessionUsedUsd / weekUsedUsd — סכום העלות מתחילת החלון הנוכחי (0 כשאין חלון).
 */
export function quotaStatus({ limits, sessionStart, weekStart, sessionUsedUsd, weekUsedUsd, now }) {
  const session = currentWindow(sessionStart, now, SESSION_MS)
  const week = currentWindow(weekStart, now, WEEK_MS)
  const bar = (win, used, limit) => {
    const usedUsd = win ? Math.max(0, used || 0) : 0
    return {
      limitUsd: limit,
      usedUsd: round4(usedUsd),
      // מכסה 0 = חסום לגמרי (100%)
      percent: limit > 0 ? Math.min(100, Math.round((usedUsd / limit) * 100)) : 100,
      resetsAt: win ? win.resetsAt.toISOString() : null,
    }
  }
  const s = bar(session, sessionUsedUsd, limits.sessionLimitUsd)
  const w = bar(week, weekUsedUsd, limits.weeklyLimitUsd)
  let exceeded = null
  if (limits.blocked) exceeded = 'blocked'
  else if (w.percent >= 100) exceeded = 'week'
  else if (s.percent >= 100) exceeded = 'session'
  return { session: s, week: w, blocked: limits.blocked, exceeded }
}

/**
 * הודעת החסימה למשתמש: איזו מכסה נוצלה ומתי יתאפשר שוב.
 * @param {ReturnType<typeof quotaStatus>} status
 * @param {Date|number} now
 */
export function quotaBlockMessage(status, now) {
  if (status.exceeded === 'blocked') return 'השימוש שלך ב-AI הושבת על ידי מנהל. לפרטים — פנה למנהלים.'
  if (status.exceeded === 'week') {
    return `ניצלת את המכסה השבועית. ${resetPhrase(status.week.resetsAt, now)}`
  }
  if (status.exceeded === 'session') {
    return `ניצלת את המכסה של חמש השעות. ${resetPhrase(status.session.resetsAt, now)}`
  }
  return null
}

/** "תתאפס בעוד 2 שעות ו-15 דקות" / "תתאפס ביום ה', 14:30" */
export function resetPhrase(resetsAt, now) {
  if (!resetsAt) return 'המכסה תתאפס בבקשה הבאה.'
  const ms = new Date(resetsAt).getTime() - toMs(now)
  if (ms <= 0) return 'המכסה כבר התאפסה — אפשר לנסות שוב.'
  return `המכסה תתאפס ${formatResetsIn(resetsAt, now)}.`
}

/**
 * זמן האיפוס בעברית: עד 24 שעות — "בעוד X שעות ו-Y דקות"; מעבר לזה — יום ושעה (שעון ירושלים).
 * @param {string|Date} resetsAt
 * @param {Date|number} now
 */
export function formatResetsIn(resetsAt, now) {
  const target = new Date(resetsAt)
  const ms = target.getTime() - toMs(now)
  if (ms <= 0) return 'עכשיו'
  const totalMin = Math.ceil(ms / 60000)
  if (totalMin < 24 * 60) {
    const h = Math.floor(totalMin / 60)
    const m = totalMin % 60
    if (h === 0) return `בעוד ${m === 1 ? 'דקה' : `${m} דקות`}`
    const hours = h === 1 ? 'שעה' : h === 2 ? 'שעתיים' : `${h} שעות`
    return m === 0 ? `בעוד ${hours}` : `בעוד ${hours} ו-${m === 1 ? 'דקה' : `${m} דקות`}`
  }
  const day = new Intl.DateTimeFormat('he-IL', { weekday: 'long', timeZone: 'Asia/Jerusalem' }).format(target)
  const time = new Intl.DateTimeFormat('he-IL', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Jerusalem' }).format(target)
  return `ב${day}, ${time}`
}

/** תחילת החודש הקלנדרי הנוכחי (UTC) — לתקרת ההוצאה החודשית */
export function monthStart(now) {
  const d = new Date(toMs(now))
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1))
}

/** האם תקרת ההוצאה החודשית (0 = ללא תקרה) נוצלה */
export function budgetExceeded(monthlyBudgetUsd, monthUsedUsd) {
  return typeof monthlyBudgetUsd === 'number' && monthlyBudgetUsd > 0 && monthUsedUsd >= monthlyBudgetUsd
}

function toMs(now) {
  return now instanceof Date ? now.getTime() : Number(now)
}

function round4(v) {
  return Math.round(v * 1e4) / 1e4
}
