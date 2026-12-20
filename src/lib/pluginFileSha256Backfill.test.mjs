import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'

// בדיקה על הדיסק האמיתי: ensureCurrentFileSha256 קורא מ-getPluginDir
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'plug-'))
process.env.PLUGIN_STORAGE_DIR = dir
const storage = await import('./pluginStorage.js')
const { ensureCurrentFileSha256 } = await import('./pluginFileSha256Backfill.js')

test('מחשב SHA מהקובץ ושומר בתנאי null; מסמך עם SHA לא נוגע בדיסק', async () => {
  const id = '0123456789abcdef01234567'
  const pdir = storage.getPluginDir(id)
  await fs.mkdir(pdir, { recursive: true })
  const content = Buffer.from('hello')
  await fs.writeFile(path.join(pdir, `${storage.PLUGIN_FILE_BASENAME}.otzplugin`), content)
  const expected = crypto.createHash('sha256').update(content).digest('hex')
  const calls = []
  const Model = { updateOne: async (f, u) => { calls.push([f, u]); return { modifiedCount: 1 } } }
  assert.equal(await ensureCurrentFileSha256({ _id: id, version: '1.0.0', pluginFileExt: '.otzplugin' }, Model), expected)
  assert.deepEqual(calls[0][0], { _id: id, version: '1.0.0', pluginFileSha256: null })
  assert.deepEqual(calls[0][1], { $set: { pluginFileSha256: expected } })
  assert.equal(await ensureCurrentFileSha256({ _id: id, pluginFileSha256: 'x' }, Model), 'x')
  assert.equal(calls.length, 1)
  // המסמך הוחלף בינתיים (לא נשמר) → null
  assert.equal(await ensureCurrentFileSha256({ _id: id, version: '1' }, { updateOne: async () => ({ modifiedCount: 0 }) }), null)
  // אין קובץ → null
  assert.equal(await ensureCurrentFileSha256({ _id: 'fedcba987654321001234567', version: '1' }, Model), null)
})
