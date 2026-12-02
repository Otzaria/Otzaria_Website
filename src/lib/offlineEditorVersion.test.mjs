import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const {
  buildManifest,
  contentHash,
  downloadFileName,
  nextVersionState,
  resolveVersion,
} = require('../../scripts/offline-editor-version.cjs')

const day1 = new Date('2026-12-01T10:00:00Z')
const day2 = new Date('2026-12-02T10:00:00Z')

test('הבנייה הראשונה מקבלת גרסה 1', () => {
  assert.deepEqual(nextVersionState(null, 'aaa', day1), { version: 1, hash: 'aaa', releasedAt: day1.toISOString() })
})

test('אותו תוכן: אותה גרסה ואותו תאריך, גם בבנייה מאוחרת יותר', () => {
  const first = nextVersionState(null, 'aaa', day1)
  assert.equal(nextVersionState(first, 'aaa', day2), first)
})

test('תוכן שונה: הגרסה עולה באחד והתאריך מתעדכן', () => {
  const first = nextVersionState(null, 'aaa', day1)
  assert.deepEqual(nextVersionState(first, 'bbb', day2), { version: 2, hash: 'bbb', releasedAt: day2.toISOString() })
})

test('מצב פגום (בלי מספר גרסה תקין) מתחיל מגרסה 1', () => {
  assert.equal(nextVersionState({ version: 'x', hash: 'aaa' }, 'aaa', day1).version, 1)
})

test('שם הקובץ והמניפסט כוללים את הגרסה, בלי טביעת התוכן', () => {
  assert.equal(downloadFileName(7), 'dicta-editor-offline-v7.html')
  assert.deepEqual(buildManifest({ version: 7, hash: 'secret', releasedAt: day1.toISOString() }), {
    version: 7,
    releasedAt: day1.toISOString(),
    fileName: 'dicta-editor-offline-v7.html',
  })
  assert.equal(contentHash('abc'), contentHash('abc'))
  assert.notEqual(contentHash('abc'), contentHash('abd'))
})

test('resolveVersion שומר את המצב בין בניות ויוצר את התיקייה בפעם הראשונה', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'offline-editor-version-'))
  const statePath = path.join(dir, 'shared', 'offline-editor-version.json')
  try {
    assert.equal((await resolveVersion(statePath, 'aaa', day1)).version, 1)
    assert.equal((await resolveVersion(statePath, 'aaa', day2)).releasedAt, day1.toISOString())
    const second = await resolveVersion(statePath, 'bbb', day2)
    assert.equal(second.version, 2)
    assert.deepEqual(JSON.parse(await readFile(statePath, 'utf8')), second)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('קובץ מצב פגום עוצר את הבנייה במקום לאפס לגרסה 1', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'offline-editor-version-'))
  const statePath = path.join(dir, 'offline-editor-version.json')
  try {
    await writeFile(statePath, '{not json', 'utf8')
    await assert.rejects(resolveVersion(statePath, 'aaa', day1), /not valid JSON/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
