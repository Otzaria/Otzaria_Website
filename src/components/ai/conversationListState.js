/**
 * רשימת השיחות בסרגל (דפדפן) ושגיאות בקשה — לוגיקה טהורה (conversationListState.test.js).
 */

function timeOf(value) {
  const t = new Date(value ?? 0).getTime()
  return Number.isFinite(t) ? t : 0
}

/** מיון כמו בשרת: lastMessageAt יורד, ובשוויון — id יורד */
function compareConversations(a, b) {
  const d = timeOf(b.lastMessageAt) - timeOf(a.lastMessageAt)
  if (d) return d
  return String(b.id) < String(a.id) ? -1 : String(b.id) > String(a.id) ? 1 : 0
}

/**
 * איחוד שיחות לרשימה קיימת: לפי id, בלי לדרוס עדכון חדש בישן (updatedAt), וממוין מחדש.
 * snippet מהחיפוש נשמר כשהעדכון החדש לא מביא אחד.
 * @param {any[]} items
 * @param {any[]} incoming
 */
export function mergeConversations(items, incoming) {
  const byId = new Map((items || []).map((c) => [c.id, c]))
  for (const c of incoming || []) {
    if (!c?.id) continue
    const prev = byId.get(c.id)
    if (prev && timeOf(c.updatedAt) < timeOf(prev.updatedAt)) continue
    byId.set(c.id, prev ? { ...prev, ...c, snippet: c.snippet ?? prev.snippet } : c)
  }
  return [...byId.values()].sort(compareConversations)
}

/**
 * עדכון שיחה אחת מתוך מסך השיחה (שינוי שם, ריצה, הודעה חדשה). שיחה ריקה (messageCount 0) לא נכנסת
 * לרשימה — כמו בשרת. בזמן חיפוש לא מוסיפים שיחה שלא נמצאה בו, רק מעדכנים קיימת.
 */
export function upsertListItem(items, conversation, { searching = false } = {}) {
  if (!conversation?.id) return items
  const exists = (items || []).some((c) => c.id === conversation.id)
  if (!exists && (searching || !(conversation.messageCount > 0))) return items
  return mergeConversations(items, [conversation])
}

/**
 * שגיאת בקשה של שליחה/אישור/ניסיון חוזר → מצב לתצוגה.
 * @param {{ status: number, data: any, error: string|null }} r
 * @returns {{ kind: 'busy'|'quota'|'budget'|'not_configured'|'duplicate'|'already_decided'|'error', text: string, holder?: any, quota?: any }}
 */
export function requestErrorFrom(r) {
  const code = r?.data?.code
  if (r?.status === 409 && code === 'busy') {
    const name = r.data.holder?.userName
    return { kind: 'busy', holder: r.data.holder || null, text: name ? `כרגע נכתבת תשובה ל${name} בשיחה הזו. אפשר לשלוח כשהיא תסתיים.` : 'כרגע נכתבת תשובה בשיחה הזו. אפשר לשלוח כשהיא תסתיים.' }
  }
  if (r?.status === 409 && code === 'duplicate') return { kind: 'duplicate', text: 'ההודעה כבר נשלחה.' }
  if (r?.status === 409 && code === 'already_decided') return { kind: 'already_decided', text: 'הפעולה כבר הוכרעה.' }
  if (r?.status === 429 && code === 'quota') return { kind: 'quota', quota: r.data.quota || null, text: r.data.quota?.message || r.error || 'מכסת השימוש נוצלה.' }
  if (r?.status === 429 && code === 'budget') return { kind: 'budget', text: r.error || 'תקרת התקציב החודשית נוצלה.' }
  if (r?.status === 503 && code === 'not_configured') return { kind: 'not_configured', text: 'הצ\'אט עוד לא הוגדר (חסר מפתח API). יש לפנות למנהל המערכת.' }
  return { kind: 'error', text: r?.error || 'אירעה שגיאה. נסו שוב.' }
}

/** "כרגע נכתבת תשובה ל<שם>" — ניסוח ניטרלי למגדר, לתשובה של מישהו אחר שבכתיבה */
export function activeRunText(activeRun, viewerName) {
  if (!activeRun) return null
  if (activeRun.userName && activeRun.userName !== viewerName) {
    return `כרגע נכתבת תשובה ל${activeRun.userName} בשיחה הזו. אפשר לשלוח כשהיא תסתיים.`
  }
  return null
}
