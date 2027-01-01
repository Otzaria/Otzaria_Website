import test from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryStore } from './store.js'
import { loadQueueConfig, saveQueueConfig } from './queueStore.js'

test('queue defaults, admin save and concurrent edit protection', async () => {
  const store = createMemoryStore()
  const defaults = { core: { he: 'ליבה', owners: [] } }
  const raw = { website: { he: 'אתר', owners: [] } }
  assert.deepEqual((await loadQueueConfig(store, defaults)).queues, defaults)
  assert.equal((await saveQueueConfig(store, { raw, expectedVersion: null, actor: { siteAdmin: false } })).status, 403)
  const actor = { siteAdmin: true, login: 'admin' }
  assert.equal((await saveQueueConfig(store, { raw, expectedVersion: undefined, actor })).status, 400)
  assert.equal((await saveQueueConfig(store, { raw: { bad: { he: '', owners: [] } }, expectedVersion: null, actor })).status, 400)
  assert.equal((await saveQueueConfig(store, { raw, expectedVersion: null, actor })).version, 1)
  assert.deepEqual((await loadQueueConfig(store, defaults)).queues, raw)
  assert.equal((await saveQueueConfig(store, { raw: defaults, expectedVersion: null, actor })).status, 409)
  assert.equal((await saveQueueConfig(store, { raw: defaults, expectedVersion: 1, actor })).version, 2)
})

test('shared queue edit cannot persist an unknown or private repository mapping', async () => {
  const store = createMemoryStore()
  const actor = { siteAdmin: true, login: 'admin' }
  const publicRepoNames = new Set(['public'])
  const input = (repo) => ({ core: { he: 'ליבה', owners: [], repos: [repo] } })
  assert.equal((await saveQueueConfig(store, { raw: input('unknown'), expectedVersion: null, actor, publicRepoNames })).status, 400)
  assert.equal((await saveQueueConfig(store, { raw: input('Public'), expectedVersion: null, actor, publicRepoNames })).status, 200)
})
