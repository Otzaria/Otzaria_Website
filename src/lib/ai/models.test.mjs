import test from 'node:test'
import assert from 'node:assert/strict'
import { BUILTIN_MODELS, resolveModels, pickModel, estimateCostUsd, usageFromApi, addUsage, builtinModel, isValidModelId } from './models.js'

test('resolveModels: בלי הגדרה שמורה — כל המובנים, מופעלים לפי ברירת המחדל', () => {
  const models = resolveModels(null)
  assert.equal(models.length, BUILTIN_MODELS.length)
  assert.equal(models.find((m) => m.id === 'claude-opus-5-5').enabled, true)
  assert.equal(models.find((m) => m.id === 'claude-fable-5-2').enabled, false)
})

test('resolveModels: רשומה שמורה דורסת, סדר נשמר, מודל לא מוכר נשמר עם מחיר מהמנהל, כפילות נזרקת', () => {
  const models = resolveModels([
    { id: 'claude-haiku-5-5', enabled: false, effort: 'low' },
    { id: 'claude-new-9', label: 'חדש', enabled: true, inputPrice: 3, outputPrice: 9 },
    { id: 'claude-haiku-5-5', enabled: true },
  ])
  assert.equal(models[0].id, 'claude-haiku-5-5')
  assert.equal(models[0].enabled, false)
  assert.equal(models[0].effort, 'low')
  assert.equal(models[1].id, 'claude-new-9')
  assert.equal(models[1].builtin, false)
  assert.equal(models[1].input, 3)
  assert.equal(models.filter((m) => m.id === 'claude-haiku-5-5').length, 1)
  // שאר המובנים נוספו אחריהם
  assert.ok(models.some((m) => m.id === 'claude-opus-5-5'))
})

test('pickModel: מבוקש מופעל → הוא; מושבת → ברירת המחדל; אין ברירת מחדל מופעלת → הראשון; אין כלום → null', () => {
  const models = resolveModels([{ id: 'claude-opus-5-5', enabled: true }, { id: 'claude-sonnet-5-5', enabled: false }])
  assert.equal(pickModel(models, 'claude-opus-5-5', 'claude-opus-5-5').id, 'claude-opus-5-5')
  assert.equal(pickModel(models, 'claude-sonnet-5-5', 'claude-opus-5-5').id, 'claude-opus-5-5')
  assert.equal(pickModel(models, null, 'claude-sonnet-5-5').id, 'claude-opus-5-5')
  assert.equal(pickModel(models.map((m) => ({ ...m, enabled: false })), null, null), null)
})

test('estimateCostUsd: קלט, פלט, כתיבה וקריאה מהמטמון וחיפושים', () => {
  const opus = builtinModel('claude-opus-5-5')
  // מיליון קלט = 4$, מיליון פלט = 20$
  assert.equal(estimateCostUsd(opus, { inputTokens: 1_000_000 }), 4)
  assert.equal(estimateCostUsd(opus, { outputTokens: 1_000_000 }), 20)
  // כתיבה למטמון פי 1.25, קריאה — המחיר המפורש (0.2$)
  assert.equal(estimateCostUsd(opus, { cacheWriteTokens: 1_000_000 }), 5)
  assert.equal(estimateCostUsd(opus, { cacheReadTokens: 1_000_000 }), 0.2)
  assert.equal(estimateCostUsd(opus, { webSearches: 3 }), 0.03)
  // ערכים לא תקינים — אפס
  assert.equal(estimateCostUsd(opus, { inputTokens: -5, outputTokens: NaN }), 0)
})

test('estimateCostUsd: Haiku 5.5 — מחיר מדרגה מעל 100K טוקני הנחיה', () => {
  const haiku = builtinModel('claude-haiku-5-5')
  assert.equal(estimateCostUsd(haiku, { inputTokens: 100_000 }), 0.01)
  assert.equal(estimateCostUsd(haiku, { inputTokens: 200_000 }), 0.1)
})

test('estimateCostUsd: בלי מחירון — רק חיפושים', () => {
  assert.equal(estimateCostUsd(null, { inputTokens: 5000, webSearches: 1 }), 0.01)
})

test('usageFromApi + addUsage', () => {
  const u = usageFromApi({ input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 7, server_tool_use: { web_search_requests: 2 } })
  assert.deepEqual(u, { inputTokens: 10, outputTokens: 5, cacheReadTokens: 100, cacheWriteTokens: 7, webSearches: 2 })
  assert.deepEqual(addUsage({ ...u, costUsd: 0.1 }, { ...u, costUsd: 0.2 }), { inputTokens: 20, outputTokens: 10, cacheReadTokens: 200, cacheWriteTokens: 14, webSearches: 4, costUsd: 0.3 })
  assert.deepEqual(usageFromApi(null), { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, webSearches: 0 })
})

test('isValidModelId', () => {
  assert.equal(isValidModelId('claude-sonnet-6'), true)
  assert.equal(isValidModelId('gpt-5'), false)
  assert.equal(isValidModelId('claude-<script>'), false)
})
