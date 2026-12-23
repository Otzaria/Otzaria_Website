/**
 * בניית ההיסטוריה ל-Claude Messages API מתוך ההודעות השמורות — לוגיקה טהורה (history.test.mjs).
 *
 * עקרונות:
 * - הודעת assistant חוזרת ל-API בדיוק כפי שהתקבלה (thinking עם חתימה, compaction וכו'): "preserved thinking"
 *   בודק שההיסטוריה לא נערכה. כל טרנספורמציה כאן דטרמיניסטית — אותה היסטוריה תמיד מפיקה אותה בקשה.
 * - הודעה של אדם מקבלת שורת "[מאת: שם]" — כמה אנשים משתתפים באותה שיחה, וההנחיה מסבירה למודל את הפורמט.
 * - אחרי fallback באמצע פלט: thinking / tool_use שלפני בלוק ה-fallback האחרון לא חוזרים (כלל ה-API).
 * - כל tool_use חייב tool_result בהודעה שאחריו; חסר (תשובה שנעצרה, אישור שלא ניתן) — נוצרת תוצאת שגיאה.
 */

export const SENDER_PREFIX = 'מאת'

/** שורת השולח בראש הודעה של אדם */
export function senderLine(userName) {
  return `[${SENDER_PREFIX}: ${String(userName || 'משתמש').replace(/[\[\]\n]/g, ' ').trim()}]`
}

/**
 * תוכן assistant להחזרה ל-API: אחרי fallback באמצע פלט — בלי thinking/redacted_thinking/tool_use ובלי
 * server_tool_use שאין לו תוצאה, מלפני בלוק ה-fallback האחרון. בלוק ה-fallback עצמו נשאר במקומו.
 * @param {any[]} content
 */
export function replayAssistantContent(content) {
  if (!Array.isArray(content)) return []
  const lastFallback = findLastIndex(content, (b) => b?.type === 'fallback')
  if (lastFallback < 0) return content
  const serverResults = new Set(
    content.filter((b) => typeof b?.type === 'string' && b.type.endsWith('_tool_result') && b.tool_use_id).map((b) => b.tool_use_id)
  )
  return content.filter((b, i) => {
    if (i >= lastFallback) return true
    if (b?.type === 'thinking' || b?.type === 'redacted_thinking' || b?.type === 'tool_use') return false
    if (b?.type === 'server_tool_use') return serverResults.has(b.id)
    return true
  })
}

/**
 * בלוקי tool_use שיש להריץ מתשובה: רק אלה שאחרי בלוק ה-fallback האחרון (אלה שלפניו בוטלו בסירוב).
 * @param {any[]} content
 */
export function effectiveToolUses(content) {
  if (!Array.isArray(content)) return []
  const lastFallback = findLastIndex(content, (b) => b?.type === 'fallback')
  return content.filter((b, i) => b?.type === 'tool_use' && i > lastFallback)
}

/**
 * תוכן חלקי של תשובה שנעצרה או נכשלה באמצע: נשמרים רק בלוקי טקסט לא ריקים. כך השמירה והשחזור זהים
 * (בלי thinking בלי חתימה ובלי tool_use בלי תוצאה), והבקשה הבאה תקינה.
 * @param {any[]} content
 */
export function partialAssistantContent(content) {
  if (!Array.isArray(content)) return []
  return content.filter((b) => b?.type === 'text' && typeof b.text === 'string' && b.text.trim()).map((b) => ({ type: 'text', text: b.text }))
}

/**
 * הטקסט הגלוי של תשובה (לתצוגה ולחיפוש). בלוקי טקסט צמודים מתחברים כמו שהם (ציטוטים מפצלים פסקה לכמה
 * בלוקים); בלוקי טקסט שמופרדים בהפעלת כלי — בשורה ריקה ביניהם.
 */
export function assistantText(content) {
  if (!Array.isArray(content)) return ''
  let out = ''
  let gap = false
  for (const b of content) {
    if (b?.type === 'text' && typeof b.text === 'string') {
      if (gap && out && b.text) out += out.endsWith('\n\n') ? '' : out.endsWith('\n') ? '\n' : '\n\n'
      out += b.text
      gap = false
    } else if (b?.type !== 'thinking' && b?.type !== 'redacted_thinking') gap = true
  }
  return out
}

/**
 * @typedef {{ kind: 'user'|'assistant'|'tool_results', text?: string, content?: any, userName?: string, attachmentBlocks?: any[], stopReason?: string|null, toolResultsDraft?: any[]|null }} StoredMessage
 * attachmentBlocks — בלוקי הקבצים שכבר נבנו (lib/ai/attachments.js), לפני הטקסט.
 */

/**
 * ההיסטוריה ל-API.
 * @param {StoredMessage[]} messages  ממוינות לפי seq
 * @returns {Array<{ role: 'user'|'assistant', content: any[] }>}
 */
export function buildApiMessages(messages) {
  /** @type {Array<{ role: 'user'|'assistant', content: any[] }>} */
  const out = []
  const list = withoutTrailingAnswers(messages || [])
  for (let i = 0; i < list.length; i++) {
    const m = list[i]
    if (m.kind === 'assistant' && Array.isArray(m.toolResultsDraft) && m.toolResultsDraft.length && list[i + 1]?.kind !== 'tool_results') {
      // תשובה שהמתינה לאישור ולא נסגרה בשיחה הזו (הועתקה בהסתעפות): תוצאות כלי הקריאה שכבר רצו נשמרות;
      // הפעולות שלא בוצעו מקבלות "לא בוצע" ב-repairToolPairs
      const content = replayAssistantContent(m.content)
      if (content.length) push(out, 'assistant', content)
      push(out, 'user', m.toolResultsDraft)
      continue
    }
    if (m.kind === 'user') {
      const blocks = [...(Array.isArray(m.attachmentBlocks) ? m.attachmentBlocks : [])]
      blocks.push({ type: 'text', text: `${senderLine(m.userName)}\n${m.text || ''}` })
      push(out, 'user', blocks)
    } else if (m.kind === 'assistant') {
      let content = replayAssistantContent(m.content)
      // אחרי אתחול שרת ובצילום של תשובה בזמן כתיבה נשמר לעיתים רק text, בלי בלוקי ה-API הסופיים.
      // אם באה הודעת המשך, הטקסט שהמשתמש כבר ראה חייב להישאר בהקשר (ניסיון חוזר עדיין מסיר תשובות בסוף).
      if (!content.length && typeof m.text === 'string' && m.text.trim()) content = [{ type: 'text', text: m.text }]
      if (content.length) push(out, 'assistant', content)
    } else if (m.kind === 'tool_results') {
      const content = Array.isArray(m.content) ? m.content : []
      if (content.length) push(out, 'user', content)
    }
  }
  return repairToolPairs(out)
}

/**
 * תשובות בסוף ההיסטוריה שאין להן המשך (נעצרו, נכשלו, או הושלמו) לא נשלחות: הבקשה הבאה היא ניסיון חוזר,
 * והמודלים החדשים לא מקבלים היסטוריה שמסתיימת בהודעת assistant (prefill). נשארות רק תשובה שהושהתה
 * (pause_turn — ה-API ממשיך אותה) ותשובה עם הפעלת כלים (אחריה באות תוצאות).
 * @param {StoredMessage[]} messages
 */
function withoutTrailingAnswers(messages) {
  let end = messages.length
  while (end > 0) {
    const m = messages[end - 1]
    if (m.kind !== 'assistant' || m.stopReason === 'pause_turn' || effectiveToolUses(m.content).length) break
    end--
  }
  return end === messages.length ? messages : messages.slice(0, end)
}

/** הודעות רצופות מאותו תפקיד מתמזגות (ה-API מאחד אותן ממילא; כך קל לתקן זוגות כלים) */
function push(out, role, content) {
  const last = out[out.length - 1]
  if (last && last.role === role) last.content = [...last.content, ...content]
  else out.push({ role, content: [...content] })
}

/**
 * כל tool_use בהודעת assistant מקבל tool_result בהודעת ה-user שאחריה; tool_result יתום (בלי tool_use לפניו)
 * נזרק. תוצאה חסרה — שגיאה "לא בוצע". tool_result חייבים לבוא ראשונים בהודעת ה-user.
 * @param {Array<{ role: 'user'|'assistant', content: any[] }>} msgs
 */
export function repairToolPairs(msgs) {
  const out = []
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i]
    if (m.role === 'assistant') {
      out.push(m)
      const uses = effectiveToolUses(m.content)
      if (!uses.length) continue
      const next = msgs[i + 1]
      const nextContent = next && next.role === 'user' ? next.content : []
      const results = new Map(nextContent.filter((b) => b?.type === 'tool_result').map((b) => [b.tool_use_id, b]))
      const fixed = uses.map((u) => results.get(u.id) || { type: 'tool_result', tool_use_id: u.id, is_error: true, content: 'הפעולה לא בוצעה (התשובה נעצרה או שלא אושרה).' })
      const rest = nextContent.filter((b) => b?.type !== 'tool_result')
      out.push({ role: 'user', content: [...fixed, ...rest] })
      if (next && next.role === 'user') i++
      continue
    }
    // user: בלי tool_result יתומים
    const prev = out[out.length - 1]
    const validIds = new Set(prev && prev.role === 'assistant' ? effectiveToolUses(prev.content).map((u) => u.id) : [])
    const content = m.content.filter((b) => b?.type !== 'tool_result' || validIds.has(b.tool_use_id))
    if (content.length) out.push({ role: 'user', content })
  }
  return out
}

function findLastIndex(arr, pred) {
  for (let i = arr.length - 1; i >= 0; i--) if (pred(arr[i])) return i
  return -1
}
