// The checked-in queues are defaults, not a second writable source.
// An admin's validated, versioned configuration supersedes them until changed.
import { validateQueuesDraft } from './queueConfig.js'

export async function loadQueueConfig(store, defaults) {
  const rec = await store.get('config', 'routing-queues')
  const parsed = validateQueuesDraft(rec ? rec.value.queues : defaults)
  if (rec && parsed.problems.length) throw new Error('invalid stored routing queues')
  return { ...parsed, version: rec?.version ?? null }
}

export async function saveQueueConfig(store, { raw, expectedVersion, actor }) {
  if (!actor?.siteAdmin) return { ok: false, status: 403, error: 'forbidden' }
  if (expectedVersion !== null && (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1)) {
    return { ok: false, status: 400, error: 'invalid_version' }
  }
  const { queues, problems } = validateQueuesDraft(raw)
  if (problems.length || Object.keys(queues).length > 100 ||
      Object.values(queues).some((q) => q.owners.length > 50)) return { ok: false, status: 400, error: 'invalid', problems }
  const value = { queues, updatedBy: actor.login }
  const result = expectedVersion === null
    ? await store.insertIfAbsent('config', 'routing-queues', value)
    : await store.replaceIfVersion('config', 'routing-queues', expectedVersion, value)
  if (!(result.inserted ?? result.ok)) return { ok: false, status: 409, error: 'conflict' }
  return { ok: true, status: 200, version: result.record.version, queues }
}
