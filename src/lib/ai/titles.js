/**
 * כותרת אוטומטית לשיחה: אחרי התשובה המלאה הראשונה, מודל זול (Haiku) מנסח כותרת קצרה.
 * הכותרת נכתבת רק אם עוד לא נקבעה (titleSource 'pending') — שינוי שם ידני של משתמש לא נדרס לעולם.
 * כשהקריאה נכשלת — הכותרת הזמנית (תחילת הודעת הפתיחה) נשארת וה-titleSource עובר ל-'auto', כדי לא לנסות שוב בכל תור.
 */
import AiConversation from '@/models/AiConversation'
import AiMessage from '@/models/AiMessage'
import { TITLE_MODEL_ID, builtinModel, estimateCostUsd, usageFromApi } from './models.js'
import { TITLE_SYSTEM_PROMPT, titleRequestText, cleanTitle, fallbackTitle } from './prompts.js'
import { assistantText } from './history.js'
import { recordUsage } from './usageStore.js'

/**
 * @param {{ conversationId: string, user: { id: string, name: string }, settings: any, client: any }} p
 * @returns {Promise<string|null>} הכותרת החדשה, או null אם לא נקבעה כאן
 */
export async function maybeGenerateTitle({ conversationId, user, client }) {
  const conv = await AiConversation.findById(conversationId).select('titleSource').lean()
  if (!conv || conv.titleSource !== 'pending') return null
  const [firstUser] = await AiMessage.find({ conversationId, kind: 'user' }).sort({ seq: 1 }).limit(1).select('text').lean()
  const [firstReply] = await AiMessage.find({ conversationId, kind: 'assistant', status: 'complete' }).sort({ seq: -1 }).limit(1).select('content text').lean()
  const userText = firstUser?.text || ''
  let title = null
  try {
    const res = await client.messages.create({
      model: TITLE_MODEL_ID,
      max_tokens: 100,
      // Haiku 5.5: חשיבה כבויה מותרת ב-effort עד high; לכותרת אין צורך בחשיבה
      thinking: { type: 'disabled' },
      output_config: { effort: 'low' },
      system: TITLE_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: titleRequestText(userText, assistantText(firstReply?.content) || firstReply?.text || '') }],
    })
    const usage = usageFromApi(res.usage)
    await recordUsage({ user, conversationId, model: res.model || TITLE_MODEL_ID, purpose: 'title', usage, costUsd: estimateCostUsd(builtinModel(TITLE_MODEL_ID), usage) }).catch(() => {})
    if (res.stop_reason !== 'refusal') title = cleanTitle(assistantText(res.content))
  } catch (err) {
    console.error('[ai] title generation failed:', err?.status || '', err?.message || err)
  }
  const finalTitle = title || fallbackTitle(userText)
  const r = await AiConversation.updateOne({ _id: conversationId, titleSource: 'pending' }, { $set: { title: finalTitle, titleSource: 'auto' } })
  return r.modifiedCount ? finalTitle : null
}
