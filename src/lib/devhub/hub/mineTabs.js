/**
 * "המשימות שלי" ו"ה-PRs שלי" (§34-35): לא מערכת נפרדת אלא לשוניות מוכנות מעל אותו מסך של כל האיסויים / כל ה-PR —
 * אותם מסננים, עמודות, מיון, חלונית פרטים ופעולות. לשונית = (מצב טעינה מהשרת) + תנאי נוסף על השורות + מיון אופציונלי.
 * טהור; הצופה (viewerLogin) הוא חשבון ה-GitHub המקושר, והשוואת שמות בלי תלות באותיות.
 *
 * הגדרות ה"ממתין לי":
 *  - משימה: משויכת אליי, פתוחה, לא חסומה, והכדור אצלי: אין עדיין PR (waitingOn none) או שה-PR שלי דורש תיקון (author).
 *  - PR: אני המחבר או המוקצה, והוא ממתין לכותב (טיוטה, התבקשו שינויים, בדיקות נכשלו או התנגשות) — "ממתינים לתיקון שלי".
 *  - "במאגרים שבאחריותי": לפי המתחזקים המשוערים של המאגר — מסומן "לפי פעילות, לא רשמי" ואינו הרשאה.
 * "PRs שאני עוקב אחריהם" אינו נתמך: אין ב-GitHub API שנקרא כאן רשימת מעקב אישית, ולכן אין לשונית כזו.
 */
const lower = (s) => String(s || '').toLowerCase()
const isMe = (login, viewer) => Boolean(viewer) && lower(login) === lower(viewer)
const assignedTo = (item, viewer) => (item.assignees || []).some((a) => isMe(a, viewer))
const authoredBy = (item, viewer) => isMe(item.author, viewer)

/** @typedef {{ id: string, label: string, serverState: 'open'|'closed', hint: string, predicate: (item: object, viewer: string|null) => boolean, sort?: {key: string, dir: string}[] }} MineTab */

/** @type {{ issues: MineTab[], prs: MineTab[] }} */
export const MINE_TABS = Object.freeze({
  issues: Object.freeze([
    { id: 'open', label: 'פתוחות', serverState: 'open', hint: 'כל המשימות הפתוחות שמשויכות אליי', predicate: (i, v) => assignedTo(i, v) },
    { id: 'done', label: 'הושלמו', serverState: 'closed', hint: 'משימות סגורות שהיו משויכות אליי', predicate: (i, v) => assignedTo(i, v) },
    { id: 'shared', label: 'משותפות', serverState: 'open', hint: 'משימות שמשויכות אליי ולעוד מטפל', predicate: (i, v) => assignedTo(i, v) && (i.assignees || []).length > 1 },
    { id: 'blocked', label: 'חסומות', serverState: 'open', hint: 'משימות שלי שתלויות בפריט אחר', predicate: (i, v) => assignedTo(i, v) && Boolean(i.blocked) },
    {
      id: 'awaiting', label: 'ממתינות לפעולה שלי', serverState: 'open', hint: 'לא חסומות, ואין PR או שה-PR שלי דורש תיקון',
      predicate: (i, v) => assignedTo(i, v) && !i.blocked && (i.waitingOn === 'none' || i.waitingOn === 'author'),
    },
    { id: 'with-pr', label: 'עם PR', serverState: 'open', hint: 'משימות שלי שיש להן PR מקושר', predicate: (i, v) => assignedTo(i, v) && (i.linkedPrs || []).length > 0 },
    {
      id: 'by-version', label: 'לפי גרסת יעד', serverState: 'open', hint: 'משימות שלי עם גרסת יעד, מהמוקדמת למאוחרת',
      predicate: (i, v) => assignedTo(i, v) && Boolean(i.milestone),
      sort: [{ key: 'targetVersion', dir: 'asc' }, { key: 'priority', dir: 'asc' }],
    },
  ]),
  prs: Object.freeze([
    { id: 'authored', label: 'שאני כתבתי', serverState: 'open', hint: 'PR פתוחים שאני המחבר שלהם', predicate: (i, v) => authoredBy(i, v) },
    { id: 'assigned', label: 'שהוקצו אליי', serverState: 'open', hint: 'PR פתוחים שהוקצו אליי', predicate: (i, v) => assignedTo(i, v) },
    {
      id: 'review-requested', label: 'ביקשו ממני לסקור', serverState: 'open', hint: 'PR פתוחים שהתבקשתי לסקור',
      predicate: (i, v) => (i.requestedReviewers || []).some((r) => isMe(r, v)),
    },
    {
      id: 'awaiting-fix', label: 'ממתינים לתיקון שלי', serverState: 'open', hint: 'PR שלי או שהוקצו אליי, וממתינים לכותב: טיוטה, שינויים מבוקשים, בדיקות או התנגשות',
      predicate: (i, v) => (authoredBy(i, v) || assignedTo(i, v)) && i.waitingOn === 'author',
    },
    {
      id: 'my-repos', label: 'במאגרים שבאחריותי', serverState: 'open', hint: 'PR פתוחים במאגרים שאני מתחזק לפי פעילות (לא רשמי)',
      predicate: (i, v) => (i.maintainers || []).some((m) => isMe(m.login, v)),
    },
  ]),
})

/** @param {'issues'|'prs'} kind */
export const mineTabsFor = (kind) => MINE_TABS[kind] || MINE_TABS.issues
export const mineTabById = (kind, id) => mineTabsFor(kind).find((t) => t.id === id) ?? null
export const defaultMineTabId = (kind) => mineTabsFor(kind)[0].id

/** מזהה לשונית תקין מקלט לא אמין (כתובת); אחרת — ברירת המחדל */
export function normalizeMineTab(kind, raw) {
  return mineTabById(kind, typeof raw === 'string' ? raw : '')?.id ?? defaultMineTabId(kind)
}

/** תנאי השורה של לשונית; בלי צופה (אין חשבון מקושר) — אף שורה */
export function tabPredicate(kind, tabId, viewerLogin) {
  const tab = mineTabById(kind, tabId)
  if (!tab || !viewerLogin) return () => false
  return (item) => tab.predicate(item, viewerLogin)
}

/**
 * ספירה לכל לשונית — רק ללשוניות שמצבן (פתוח/סגור) זהה למה שנטען מהשרת; לשאר אין ספירה (null), ולא ספירה שגויה.
 * @param {object[]} items  פריטים שנטענו (כבר מסוננים להרשאה)
 * @param {{ loadedState: string, viewerLogin: string|null }} ctx
 */
export function tabCounts(kind, items, { loadedState, viewerLogin }) {
  const out = {}
  for (const t of mineTabsFor(kind)) {
    out[t.id] = t.serverState === loadedState && viewerLogin ? items.filter((i) => t.predicate(i, viewerLogin)).length : null
  }
  return out
}
