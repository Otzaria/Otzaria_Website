/**
 * לולאת הסוכן של צ'אט ה-AI: קריאה ל-Claude בהזרמה, שמירה רציפה ב-DB, הרצת כלי קריאה של GitHub,
 * והכנת כלי כתיבה לאישור של אדם (הריצה נעצרת עד שמישהו מאשר או דוחה — ראו את ראוט ה-actions של השיחה).
 *
 * הריצה מחזיקה את נעילת השיחה (runLock.js) — מי שקורא ל-runAgentTurn כבר לקח אותה, והיא משתחררת כאן בסוף.
 * אירועים בזמן אמת: runRegistry.publish (לדפדפן של מי שהפעיל); כל השאר רואים דרך ה-DB (/events).
 */
import Anthropic from '@anthropic-ai/sdk'
import AiConversation from '@/models/AiConversation'
import AiMessage from '@/models/AiMessage'
import { getAiSettings, getAnthropicClient, settingsModels, settingsDefaultModel } from './settings.js'
import { pickModel, builtinModel, estimateCostUsd, usageFromApi } from './models.js'
import { buildSystemPrompt, todayHebrew } from './prompts.js'
import { assistantText, partialAssistantContent, effectiveToolUses } from './history.js'
import { describeToolCall, APPROVAL_TOOLS } from './toolDisplay.js'
import { githubConfigured, accessibleRepos } from './githubApi.js'
import { githubToolDefinitions, GITHUB_TOOL_NAMES, runReadTool, prepareWriteAction } from './githubTools.js'
import { appendMessage, loadMessages, buildHistoryForApi, serializeMessage } from './conversationService.js'
import { heartbeat, releaseRun } from './runLock.js'
import { getUserQuota, getMonthlySpend, recordUsage } from './usageStore.js'
import { quotaBlockMessage } from './quota.js'
import { publish } from './runRegistry.js'
import { maybeGenerateTitle } from './titles.js'

/** מספר מרבי של קריאות למודל בתור אחד (כל סבב כלים = קריאה) */
const MAX_ITERATIONS = 40
const MAX_TOKENS = 64000
const FLUSH_MS = 700
const HEARTBEAT_EVERY = 2 // כל 2 שמירות ביניים (~1.4 שניות)
// בזמן הרצת הכלים (גיטהאב יכול לקחת דקות) — heartbeat כדי שהנעילה לא תיחשב מתה (STALE_MS ב-runLock.js)
const TOOLS_HEARTBEAT_MS = 20_000

/** שגיאת API → הודעה ידידותית בעברית (בלי פרטים טכניים ובלי המפתח) */
export function friendlyError(err) {
  if (err instanceof Anthropic.AuthenticationError) return 'מפתח ה-API של Anthropic אינו תקין. מנהל המערכת צריך לעדכן אותו במסך הניהול.'
  if (err instanceof Anthropic.PermissionDeniedError) return 'לחשבון ה-API אין הרשאה למודל או לפעולה הזו. כדאי לבחור מודל אחר או לפנות למנהל.'
  if (err instanceof Anthropic.NotFoundError) return 'המודל שנבחר אינו זמין בחשבון ה-API. כדאי לבחור מודל אחר.'
  if (err?.status === 402 || /credit balance/i.test(String(err?.message))) return 'נגמרה יתרת הקרדיט בחשבון ה-API. מנהל המערכת צריך להטעין אותה.'
  // שגיאה שמגיעה באמצע הזרם (אירוע error ב-SSE) נזרקת כ-APIError בלי status — רק עם סוג השגיאה (type)
  if (err instanceof Anthropic.RateLimitError || err?.type === 'rate_limit_error') return 'יש עומס על חשבון ה-API כרגע. אפשר לנסות שוב בעוד דקה.'
  if (err?.status === 529 || err instanceof Anthropic.InternalServerError || err?.type === 'overloaded_error' || err?.type === 'api_error') return 'שירות ה-AI עמוס או לא זמין כרגע. אפשר לנסות שוב בעוד כמה רגעים.'
  if (err instanceof Anthropic.APIConnectionError) return 'אין חיבור לשירות ה-AI. אפשר לנסות שוב.'
  if (err instanceof Anthropic.BadRequestError) {
    // רק שגיאות אורך ("prompt is too long…", "…exceed context limit") — לא כל הודעה שמזכירה context (למשל context_management)
    if (/prompt is too long|exceeds? (the )?context (limit|window)/i.test(String(err.message))) return 'השיחה ארוכה מדי למודל. אפשר להתחיל שיחה חדשה או להסתעף מהודעה מוקדמת יותר.'
    return 'הבקשה לשירות ה-AI נדחתה. אפשר לנסות שוב, ואם זה חוזר — לפנות למנהל.'
  }
  return 'אירעה שגיאה בקבלת התשובה. אפשר לנסות שוב.'
}

/** תוכן JSON נקי לשמירה (ה-SDK מוסיף שדות פנימיים לא-ספירים) */
const plain = (v) => JSON.parse(JSON.stringify(v ?? null))

function buildTools(settings, githubOn) {
  const tools = githubOn ? githubToolDefinitions() : []
  if (settings.webTools !== false) {
    tools.push({ type: 'web_search_20260318', name: 'web_search', max_uses: 8 }, { type: 'web_fetch_20260318', name: 'web_fetch', max_uses: 8 })
  }
  return tools
}

function buildParams({ model, system, tools, messages, container }) {
  const info = builtinModel(model.id)
  const betas = ['compact-2026-01-12']
  /** @type {any} */
  const params = {
    model: model.id,
    max_tokens: MAX_TOKENS,
    system: [{ type: 'text', text: system }],
    messages,
    cache_control: { type: 'ephemeral' },
    context_management: { edits: [{ type: 'compact_20260112' }] },
  }
  if (tools.length) params.tools = tools
  if (info) {
    params.thinking = { type: 'adaptive', display: 'summarized' }
    if (model.effort) params.output_config = { effort: model.effort }
  }
  if (info?.fallbacks) {
    betas.push('server-side-fallback-2026-07-01')
    params.fallbacks = 'default'
  }
  if (container?.id && container.expiresAt && new Date(container.expiresAt).getTime() > Date.now() + 30_000) params.container = container.id
  params.betas = betas
  return params
}

/** בדיקת מכסה ותקרה חודשית באמצע תור (לפני כל קריאה נוספת) */
async function limitReached(user, settings) {
  const [quota, month] = await Promise.all([getUserQuota(user.id, settings), getMonthlySpend(settings)])
  if (quota.exceeded) return quotaBlockMessage(quota, new Date())
  if (month.exceeded) return 'תקרת ההוצאה החודשית של מערכת ה-AI נוצלה. התשובה נעצרה; מנהל המערכת יכול להגדיל את התקרה.'
  return null
}

/**
 * תור אחד של הסוכן (מההיסטוריה הנוכחית ועד תשובה סופית / בקשת אישור / עצירה / שגיאה).
 * @param {{ conversationId: string, runId: string, user: { id: string, name: string }, modelId?: string|null }} p
 */
export async function runAgentTurn({ conversationId, runId, user, modelId = null }) {
  let finalStatus = 'complete'
  let titleClient = null
  try {
    publish(runId, 'run', { runId, conversationId })
    const settings = await getAiSettings()
    const client = getAnthropicClient(settings)
    const model = pickModel(settingsModels(settings), modelId, settingsDefaultModel(settings))
    if (!client || !model) {
      const error = !client ? 'מפתח ה-API של Anthropic עוד לא הוגדר. מנהל המערכת צריך להזין אותו במסך הניהול.' : 'אין מודל פעיל. מנהל המערכת צריך להפעיל מודל במסך הניהול.'
      await failWith(conversationId, runId, user, error)
      finalStatus = 'error'
      return
    }
    const githubOn = settings.githubTools !== false && githubConfigured()
    let repos = []
    if (githubOn) repos = await accessibleRepos(settings).catch(() => [])
    const system = buildSystemPrompt({ repos, githubTools: githubOn, webTools: settings.webTools !== false, extraInstructions: settings.extraInstructions || '', today: todayHebrew() })
    const tools = buildTools(settings, githubOn)
    // בלוקי הקבצים נבנים פעם אחת בתור (ולא נקראים מחדש מ-GridFS בכל סבב כלים)
    const blockCache = new Map()

    for (let iter = 0; iter < MAX_ITERATIONS; iter++) {
      if (iter > 0) {
        const blocked = await limitReached(user, settings)
        if (blocked) {
          await failWith(conversationId, runId, user, blocked)
          finalStatus = 'error'
          return
        }
      }
      const hb = await heartbeat(conversationId, runId)
      // הנעילה כבר לא שלנו (ריצה אחרת לקחה את השיחה) — התור נקטע, כמו אובדן נעילה באמצע ההזרמה
      if (hb.lost || hb.stopRequested) {
        finalStatus = 'stopped'
        return
      }
      const outcome = await runOneCall({ client, settings, model, system, tools, conversationId, runId, user, blockCache })
      if (outcome !== 'continue') {
        finalStatus = outcome
        break
      }
      if (iter === MAX_ITERATIONS - 1) {
        await failWith(conversationId, runId, user, 'הסוכן הגיע למספר הצעדים המרבי בתור אחד. אפשר לכתוב "המשך" כדי שימשיך.')
        finalStatus = 'error'
      }
    }
    if (finalStatus === 'complete') titleClient = client
  } catch (err) {
    console.error('[ai] run failed:', err?.message || err)
    finalStatus = 'error'
    const error = 'אירעה שגיאה פנימית בהרצת הסוכן. אפשר לנסות שוב.'
    // הודעה שנשארה "בכתיבה" בגלל השגיאה — נסגרת, כדי שלא תוצג כאילו עוד נכתבת
    // (ומתפרסמת מחדש, כדי שגם הדפדפן של השולח יראה את המצב הסופי בלי טעינה מחדש)
    try {
      const stuck = await AiMessage.find({ conversationId, runId, status: 'streaming' }).select('_id').lean()
      for (const { _id } of stuck) {
        const closed = await AiMessage.findOneAndUpdate({ _id, status: 'streaming' }, { $set: { status: 'error', error } }, { returnDocument: 'after' }).lean()
        if (closed) publish(runId, 'message', { message: serializeMessage(closed) })
      }
    } catch {
      // ה-DB עצמו נכשל — לפחות אירוע השגיאה וה-done יגיעו
    }
    publish(runId, 'error', { message: error })
  } finally {
    await releaseRun(conversationId, runId).catch(() => {})
    // הכותרת נוצרת אחרי שחרור הנעילה (אחרים יכולים כבר לשלוח), אבל לפני 'done' — כדי שהשולח יקבל אותה מיד
    if (titleClient) {
      const title = await maybeGenerateTitle({ conversationId, user, client: titleClient }).catch(() => null)
      if (title) publish(runId, 'title', { title })
    }
    publish(runId, 'done', { status: finalStatus })
  }
}

/** הודעת assistant של שגיאה (בלי קריאה למודל) */
async function failWith(conversationId, runId, user, error) {
  const msg = await appendMessage(conversationId, { kind: 'assistant', content: [], text: '', status: 'error', error, runId, userId: user.id, userName: user.name })
  publish(runId, 'message', { message: serializeMessage(msg.toObject()) })
  publish(runId, 'error', { message: error })
}

/**
 * קריאה אחת למודל. מחזיר 'continue' (יש עוד סבב: כלים / pause_turn) או סטטוס סיום.
 * @returns {Promise<'continue'|'complete'|'stopped'|'error'|'awaiting_approval'>}
 */
async function runOneCall({ client, settings, model, system, tools, conversationId, runId, user, blockCache }) {
  const conversation = await AiConversation.findById(conversationId).select('container').lean()
  const messages = await buildHistoryForApi(await loadMessages(conversationId), { blockCache })
  const msg = await appendMessage(conversationId, { kind: 'assistant', content: [], text: '', status: 'streaming', model: model.id, runId, userId: user.id, userName: user.name })
  const messageId = String(msg._id)
  publish(runId, 'message', { message: serializeMessage(msg.toObject()) })

  const stream = client.beta.messages.stream(buildParams({ model, system, tools, messages, container: conversation?.container }))
  let stopped = false
  let lost = false
  let ticks = 0
  let busy = false
  let lastFlushed = ''
  const timer = setInterval(async () => {
    if (busy) return
    busy = true
    try {
      const text = assistantText(stream.currentMessage?.content)
      if (text !== lastFlushed) {
        lastFlushed = text
        await AiMessage.updateOne({ _id: messageId, status: 'streaming' }, { $set: { text } })
      }
      if (++ticks % HEARTBEAT_EVERY === 0) {
        const hb = await heartbeat(conversationId, runId)
        if (hb.lost || hb.stopRequested) {
          lost = hb.lost
          stopped = true
          stream.abort()
        }
      }
    } catch {
      // שמירת ביניים שנכשלה — תיעשה בשמירה הבאה / הסופית
    } finally {
      busy = false
    }
  }, FLUSH_MS)

  let final
  try {
    let gap = false
    let sawText = false
    for await (const event of stream) {
      if (event.type === 'content_block_start') {
        const b = event.content_block
        if (b.type === 'text') {
          if (gap && sawText) publish(runId, 'text', { messageId, delta: '\n\n' })
          gap = false
          sawText = true
          if (b.text) publish(runId, 'text', { messageId, delta: b.text })
        } else if (b.type === 'fallback') {
          publish(runId, 'notice', { messageId, kind: 'fallback' })
          gap = true
        } else if (b.type === 'compaction') {
          publish(runId, 'notice', { messageId, kind: 'compaction' })
        } else if (b.type !== 'thinking' && b.type !== 'redacted_thinking') gap = true
      } else if (event.type === 'content_block_delta') {
        if (event.delta.type === 'text_delta') publish(runId, 'text', { messageId, delta: event.delta.text })
        else if (event.delta.type === 'thinking_delta') publish(runId, 'thinking', { messageId, delta: event.delta.thinking })
      } else if (event.type === 'content_block_stop') {
        const b = stream.currentMessage?.content?.[event.index]
        if (b && (b.type === 'tool_use' || b.type === 'server_tool_use')) {
          publish(runId, 'tool', { messageId, tool: { id: b.id, name: b.name, ...describeToolCall(b.name, b.input), server: b.type === 'server_tool_use' } })
        }
      }
    }
    final = await stream.finalMessage()
  } catch (err) {
    clearInterval(timer)
    const partial = stream.currentMessage
    const content = partialAssistantContent(plain(partial?.content))
    const aborted = err instanceof Anthropic.APIUserAbortError || stopped
    const usage = usageFromApi(partial?.usage)
    // בעצירה/שגיאה באמצע — אסימוני הפלט לא דווחו; הערכה גסה לפי אורך הטקסט
    if (!usage.outputTokens) usage.outputTokens = Math.ceil(assistantText(content).length / 3)
    const costUsd = await chargeUsage({ user, conversationId, messageId, model, usage, servedModel: partial?.model })
    const error = aborted ? null : friendlyError(err)
    if (!aborted) console.error('[ai] stream error:', err?.status || '', err?.message || err)
    await finalizeMessage(runId, messageId, { content, text: assistantText(content), status: aborted ? 'stopped' : 'error', error, usage: { ...usage, costUsd } })
    if (!aborted) publish(runId, 'error', { message: error })
    if (lost) return 'stopped'
    return aborted ? 'stopped' : 'error'
  }
  clearInterval(timer)
  while (busy) await new Promise((r) => setTimeout(r, 20))

  const content = plain(final.content)
  const usage = usageFromApi(final.usage)
  const costUsd = await chargeUsage({ user, conversationId, messageId, model, usage, servedModel: final.model })
  const convUpdate = { lastModel: final.model || model.id }
  if (final.container?.id) convUpdate.container = { id: final.container.id, expiresAt: final.container.expires_at ? new Date(final.container.expires_at) : null }
  await AiConversation.updateOne({ _id: conversationId }, { $set: convUpdate })

  const reason = final.stop_reason
  /** @type {Record<string, any>} */
  const set = { content, text: assistantText(content), stopReason: reason, model: final.model || model.id, usage: { ...usage, costUsd }, status: 'complete' }

  if (reason === 'tool_use') {
    const ran = await runToolsWithHeartbeat({ content, settings, conversationId, runId })
    // הנעילה אבדה בזמן הכלים: ריצה אחרת כבר לקחה את השיחה (וסגרה את ההודעה הזו) — לא כותבים יותר כלום
    if (ran.lost) return 'stopped'
    if (ran.stopped) {
      // עצירה באמצע הכלים: התשובה נשמרת כמו שהיא, בלי תוצאות (בהיסטוריה הכלים יקבלו "לא בוצע" — repairToolPairs)
      await finalizeMessage(runId, messageId, { ...set, status: 'stopped' })
      return 'stopped'
    }
    const { outcome } = ran
    if (outcome.pending) Object.assign(set, { status: 'awaiting_approval', actions: outcome.actions, toolResultsDraft: outcome.results })
    // ההודעה כבר לא "בכתיבה" (ריצה אחרת סגרה אותה) — הנעילה לא שלנו, ואין להוסיף תוצאות להיסטוריה
    if (!(await finalizeMessage(runId, messageId, set))) return 'stopped'
    if (outcome.pending) {
      publish(runId, 'approval', { messageId })
      return 'awaiting_approval'
    }
    const resultsMsg = await appendMessage(conversationId, { kind: 'tool_results', content: outcome.results, status: 'complete', runId, userId: user.id, userName: user.name })
    publish(runId, 'message', { message: serializeMessage(resultsMsg.toObject()) })
    return 'continue'
  }

  if (reason === 'max_tokens') set.error = 'התשובה נקטעה כי הגיעה לאורך המרבי. אפשר לכתוב "המשך".'
  else if (reason === 'refusal') set.error = 'המודל סירב להשיב על הבקשה הזו.'
  else if (reason === 'model_context_window_exceeded') set.error = 'השיחה ארוכה מדי למודל. אפשר להתחיל שיחה חדשה או להסתעף מהודעה מוקדמת יותר.'
  if (!(await finalizeMessage(runId, messageId, set))) return 'stopped'
  return reason === 'pause_turn' ? 'continue' : 'complete'
}

/**
 * העדכון הסופי של הודעת ה-assistant — רק כל עוד היא "בכתיבה": אם הנעילה אבדה וריצה אחרת כבר סגרה אותה
 * (acquireRun מסמן אותה כשגיאה), לא דורסים. מפרסם את המצב השמור בפועל; מחזיר את ההודעה המעודכנת או null.
 */
async function finalizeMessage(runId, messageId, set) {
  const updated = await AiMessage.findOneAndUpdate({ _id: messageId, status: 'streaming' }, { $set: set }, { returnDocument: 'after' }).lean()
  const current = updated || (await AiMessage.findById(messageId).lean())
  if (current) publish(runId, 'message', { message: serializeMessage(current) })
  return updated
}

/**
 * הרצת הכלים כשה-heartbeat ממשיך (כך שהנעילה לא נלקחת באמצע). עצירה או אובדן נעילה בזמן הכלים — מפסיקים
 * לחכות להם מיד (אין להם ביטול; הם רק קוראים מגיטהאב, ותוצאתם נזרקת). בסוף — בדיקה שהנעילה עדיין שלנו,
 * לפני כל כתיבה.
 * @returns {Promise<{ lost: true } | { stopped: true } | { outcome: { pending: boolean, results: any[], actions: any[] } }>}
 */
async function runToolsWithHeartbeat({ content, settings, conversationId, runId }) {
  const work = handleTools({ content, settings })
  let interrupt
  const interrupted = new Promise((resolve) => {
    interrupt = resolve
  })
  let busy = false
  const timer = setInterval(async () => {
    if (busy) return
    busy = true
    try {
      const hb = await heartbeat(conversationId, runId)
      if (hb.lost || hb.stopRequested) interrupt(hb)
    } catch {
      // heartbeat שנכשל — ננסה שוב בפעם הבאה (ובבדיקה שאחרי הכלים)
    } finally {
      busy = false
    }
  }, TOOLS_HEARTBEAT_MS)
  try {
    const first = await Promise.race([work.then((outcome) => ({ outcome, hb: null })), interrupted.then((hb) => ({ outcome: null, hb }))])
    if (first.hb) {
      work.catch(() => {}) // הכלים ממשיכים ברקע עד שיסתיימו; שגיאה שלהם כבר לא רלוונטית
      return first.hb.lost ? { lost: true } : { stopped: true }
    }
    const hb = await heartbeat(conversationId, runId)
    if (hb.lost) return { lost: true }
    // עצירה שהתבקשה ממש בסוף הכלים — התוצאות נשמרות, והלולאה עוצרת לפני הקריאה הבאה
    return { outcome: first.outcome }
  } finally {
    clearInterval(timer)
  }
}

/** חישוב ורישום הצריכה (גם בעצירה/שגיאה); מחזיר את העלות */
async function chargeUsage({ user, conversationId, messageId, model, usage, servedModel }) {
  const pricing = (servedModel && servedModel !== model.id && builtinModel(servedModel)) || model
  const costUsd = estimateCostUsd(pricing, usage)
  if (costUsd > 0 || usage.inputTokens || usage.outputTokens) {
    await recordUsage({ user, conversationId, messageId, model: servedModel || model.id, purpose: 'chat', usage, costUsd }).catch((e) => console.error('[ai] usage record failed:', e?.message))
  }
  return costUsd
}

/**
 * הרצת כלי הקריאה (במקביל) והכנת כלי הכתיבה לאישור.
 * כשיש פעולה שממתינה לאישור — התוצאות האחרות נשמרות ב-toolResultsDraft עד שכל הפעולות יוכרעו.
 * לא כותב כלום — מי שקורא מחליט מה לשמור (ייתכן שהנעילה אבדה בינתיים).
 */
async function handleTools({ content, settings }) {
  const uses = effectiveToolUses(content)
  const actions = []
  const results = await Promise.all(
    uses.map(async (u) => {
      if (APPROVAL_TOOLS.has(u.name)) {
        const prep = await prepareWriteAction(u.name, u.input, settings)
        if (!prep.ok) return { type: 'tool_result', tool_use_id: u.id, is_error: true, content: prep.error }
        actions.push({ toolUseId: u.id, name: u.name, input: u.input, preview: prep.preview, status: 'pending' })
        return null
      }
      if (!GITHUB_TOOL_NAMES.has(u.name)) return { type: 'tool_result', tool_use_id: u.id, is_error: true, content: `Unknown tool ${u.name}` }
      const r = await runReadTool(u.name, u.input, settings)
      return { type: 'tool_result', tool_use_id: u.id, content: r.content || '(empty)', ...(r.isError ? { is_error: true } : {}) }
    })
  )
  const done = results.filter(Boolean)
  if (actions.length) {
    // סדר הפעולות כסדר ה-tool_use
    const order = new Map(uses.map((u, i) => [u.id, i]))
    actions.sort((a, b) => order.get(a.toolUseId) - order.get(b.toolUseId))
    return { pending: true, results: done, actions }
  }
  return { pending: false, results: done, actions }
}
