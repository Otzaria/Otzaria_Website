/**
 * הסתעפות (Fork) של שיחה — לוגיקה טהורה (fork.test.mjs).
 *
 * בממשק, "תשובה" אחת של ה-AI יכולה להיות כמה הודעות שמורות: assistant → tool_results → assistant ...
 * עד ההודעה הבאה של אדם. הסתעפות מתשובה כוללת את כל התשובה (אחרת tool_use יישאר בלי תוצאה);
 * הסתעפות מהודעה של אדם — עד ההודעה הזו, כולל.
 * עריכת הודעה ששלחת = הסתעפות עד לפניה (exclusive), ושליחת הנוסח החדש בשיחה החדשה.
 */
import { buildToolResultsContent } from './actionResults.js'

/**
 * ההודעות להעתקה.
 * @template {{ _id: any, seq: number, kind: string }} M
 * @param {M[]} messages  ממוינות לפי seq
 * @param {string} messageId
 * @param {{ inclusive?: boolean }} [opts]  inclusive=false — עד לפני ההודעה (לעריכה)
 * @returns {M[] | null} null כשההודעה לא נמצאה
 */
export function messagesToCopy(messages, messageId, { inclusive = true } = {}) {
  const list = messages || []
  const idx = list.findIndex((m) => String(m._id) === String(messageId))
  if (idx < 0) return null
  if (!inclusive) return list.slice(0, idx)
  let end = idx
  if (list[idx].kind !== 'user') {
    while (end + 1 < list.length && list[end + 1].kind !== 'user') end++
  }
  return list.slice(0, end + 1)
}

/** כותרת להסתעפות: "הסתעפות: <כותרת המקור>" (בלי כפילות קידומת) */
export function forkTitle(sourceTitle) {
  let base = String(sourceTitle || '').trim()
  while (base.startsWith('הסתעפות:')) base = base.slice('הסתעפות:'.length).trim()
  base = base || 'שיחה'
  return `הסתעפות: ${base}`.slice(0, 200)
}

/**
 * עותק של הודעה לשיחה החדשה: seq חדש, הפניה למקור, ופעולות שממתינות לאישור — נסגרות (ההסתעפות לא ממשיכה
 * בקשת כתיבה של שיחה אחרת; היסטוריית ה-API משלימה tool_result של "לא בוצע").
 * @param {any} m  הודעה שמורה (lean)
 * @param {any} conversationId
 * @param {number} seq
 */
export function copyMessage(m, conversationId, seq) {
  const actions = Array.isArray(m.actions)
    ? m.actions.map((a) => {
      if (a.status === 'pending') return { ...a, status: 'rejected', result: { note: 'נסגר בהסתעפות' } }
      if (a.status === 'approved') return { ...a, status: 'failed', result: { interrupted: true, error: 'הפעולה עדיין התבצעה בשיחה המקורית בעת יצירת ההסתעפות. יש לבדוק שם ובגיטהאב אם הושלמה לפני שמנסים שוב.' } }
      return a
    })
    : undefined
  return {
    conversationId,
    seq,
    kind: m.kind,
    userId: m.userId,
    userName: m.userName,
    text: m.text,
    content: m.content ?? null,
    attachments: m.attachments || [],
    model: m.model ?? null,
    status: m.status === 'streaming' ? 'stopped' : m.status === 'awaiting_approval' ? 'complete' : m.status,
    stopReason: m.stopReason ?? null,
    error: m.error ?? null,
    actions,
    // תוצאות כלי הקריאה מתור שהמתין לאישור — כדי שבשיחה החדשה הן לא יהפכו ל"לא בוצע" (history.js)
    toolResultsDraft: m.status === 'awaiting_approval' ? buildToolResultsContent(m.toolResultsDraft, actions) : m.toolResultsDraft ?? undefined,
    usage: m.usage,
    copiedFrom: m.copiedFrom || m._id,
    createdAt: m.createdAt,
  }
}
