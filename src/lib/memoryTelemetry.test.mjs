import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_INTERVAL_MINUTES,
  memorySnapshot,
  readProcStatus,
  startMemoryTelemetry,
  telemetryIntervalMs,
} from './memoryTelemetry.js'

const MB = 1024 * 1024

test('telemetryIntervalMs: ברירת מחדל, טווח, וכיבוי', () => {
  assert.equal(telemetryIntervalMs({}), DEFAULT_INTERVAL_MINUTES * 60_000)
  assert.equal(telemetryIntervalMs({ MEMORY_LOG_INTERVAL_MINUTES: '' }), DEFAULT_INTERVAL_MINUTES * 60_000)
  assert.equal(telemetryIntervalMs({ MEMORY_LOG_INTERVAL_MINUTES: '5' }), 5 * 60_000)
  assert.equal(telemetryIntervalMs({ MEMORY_LOG_INTERVAL_MINUTES: '0.1' }), 60_000)
  assert.equal(telemetryIntervalMs({ MEMORY_LOG_INTERVAL_MINUTES: '99999' }), 24 * 60 * 60_000)
  assert.equal(telemetryIntervalMs({ MEMORY_LOG_INTERVAL_MINUTES: '0' }), 0)
  assert.equal(telemetryIntervalMs({ MEMORY_LOG_INTERVAL_MINUTES: 'off' }), 0)
  assert.equal(telemetryIntervalMs({ MEMORY_LOG_INTERVAL_MINUTES: '-3' }), 0)
})

test('readProcStatus: קורא VmSwap ו-VmHWM, ו-null כשאין /proc', () => {
  const status = 'Name:\tnext-server\nVmHWM:\t  983680 kB\nVmRSS:\t  814952 kB\nVmSwap:\t   85080 kB\n'
  assert.deepEqual(readProcStatus(() => status), { swapMb: 83, hwmMb: 961 })
  assert.deepEqual(readProcStatus(() => { throw new Error('ENOENT') }), { swapMb: null, hwmMb: null })
  assert.deepEqual(readProcStatus(() => 'Name:\tx\n'), { swapMb: null, hwmMb: null })
})

test('memorySnapshot: מגה-בייט שלמים ו-untracked = rss + swap − heapTotal − external', () => {
  const snap = memorySnapshot({
    now: new Date('2026-12-13T12:00:00Z'),
    usage: { rss: 900 * MB, heapTotal: 400 * MB, heapUsed: 350 * MB, external: 50 * MB, arrayBuffers: 30 * MB },
    heap: { heap_size_limit: 2240 * MB },
    spaces: [
      { space_name: 'old_space', space_used_size: 300 * MB },
      { space_name: 'large_object_space', space_used_size: 40 * MB },
    ],
    proc: { swapMb: 100, hwmMb: 980 },
    uptimeSeconds: 36_090,
  })
  assert.deepEqual(snap, {
    at: '2026-12-13T12:00:00.000Z',
    uptimeH: 10,
    rssMb: 900,
    swapMb: 100,
    hwmMb: 980,
    heapUsedMb: 350,
    heapTotalMb: 400,
    heapLimitMb: 2240,
    oldSpaceMb: 300,
    largeObjectMb: 40,
    externalMb: 50,
    arrayBuffersMb: 30,
    untrackedMb: 550,
  })
})

test('memorySnapshot: בלי /proc (לא לינוקס) — swap נחשב 0 ב-untracked', () => {
  const snap = memorySnapshot({
    usage: { rss: 200 * MB, heapTotal: 100 * MB, heapUsed: 80 * MB, external: 10 * MB, arrayBuffers: 5 * MB },
    heap: { heap_size_limit: 4096 * MB },
    spaces: [],
    proc: { swapMb: null, hwmMb: null },
    uptimeSeconds: 0,
  })
  assert.equal(snap.swapMb, null)
  assert.equal(snap.oldSpaceMb, null)
  assert.equal(snap.untrackedMb, 90)
})

test('memorySnapshot: ברירות המחדל האמיתיות מחזירות מספרים', () => {
  const snap = memorySnapshot()
  for (const key of ['rssMb', 'heapUsedMb', 'heapTotalMb', 'heapLimitMb', 'externalMb', 'arrayBuffersMb', 'untrackedMb']) {
    assert.equal(Number.isInteger(snap[key]), true, key)
  }
  assert.ok(snap.heapLimitMb > snap.heapUsedMb)
})

function harness(env = {}) {
  const lines = []
  const timers = []
  const store = {}
  const start = () => startMemoryTelemetry({
    env,
    log: (line) => lines.push(line),
    snapshot: () => ({ rssMb: 1 }),
    setIntervalImpl: (fn, ms) => {
      const timer = { fn, ms, unrefCalled: false, unref() { this.unrefCalled = true } }
      timers.push(timer)
      return timer
    },
    store,
  })
  return { lines, timers, start }
}

test('startMemoryTelemetry: שורת בסיס מיד, טיימר unref, ופעם אחת בלבד לתהליך', () => {
  const h = harness()
  assert.equal(h.start(), true)
  assert.equal(h.start(), false)
  assert.deepEqual(h.lines, ['[memory] {"rssMb":1}'])
  assert.equal(h.timers.length, 1)
  assert.equal(h.timers[0].ms, DEFAULT_INTERVAL_MINUTES * 60_000)
  assert.equal(h.timers[0].unrefCalled, true)
  h.timers[0].fn()
  assert.equal(h.lines.length, 2)
})

test('startMemoryTelemetry: כבוי ב-0 — בלי שורה ובלי טיימר', () => {
  const h = harness({ MEMORY_LOG_INTERVAL_MINUTES: '0' })
  assert.equal(h.start(), false)
  assert.deepEqual(h.lines, [])
  assert.equal(h.timers.length, 0)
})

test('startMemoryTelemetry: כשל בתמונה או בלוג אינו זורק', () => {
  const timers = []
  const ok = startMemoryTelemetry({
    env: {},
    log: () => { throw new Error('log down') },
    snapshot: () => { throw new Error('boom') },
    setIntervalImpl: (fn) => { timers.push(fn); return {} },
    store: {},
  })
  assert.equal(ok, true)
  assert.doesNotThrow(() => timers[0]())
})
