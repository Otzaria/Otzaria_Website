import { test } from 'node:test'
import assert from 'node:assert/strict'
import { zipSync, strToU8 } from 'fflate'
import validator from 'otzaria-plugin-validator'
import { validatePluginArchiveCore } from './pluginValidationCore.js'

const spec = validator.mergeWithFallback(validator.buildFallbackSpec())
const validate = (changes = {}, script = '') => {
  const manifest = {
    schemaVersion: 1, id: 'test.shared', name: 'בדיקה', version: '1.0.0',
    entrypoint: 'main.js', minAppVersion: '0.9.99', permissions: [], ...changes,
  }
  return validatePluginArchiveCore(Buffer.from(zipSync({
    'manifest.json': strToU8(JSON.stringify(manifest)),
    'main.js': strToU8(script),
  })), spec)
}

test('הוולידציה המשותפת מבחינה בין הרשאות מקומיות ולאינטרנט', () => {
  for (const [permissions, allowlist, missing] of [
    [['network.access'], ['http://localhost:8000'], 'network.localhost'],
    [['network.localhost'], ['https://api.example.org'], 'network.access'],
  ]) {
    const result = validate({ permissions, network: { enabled: true, allowlist } })
    assert.ok(result.errors.some(message => message.includes(`"${missing}"`)))
    assert.deepEqual(result.advisories, [])
  }
  const valid = validate({
    permissions: ['network.access', 'network.localhost'],
    network: { enabled: true, allowlist: ['localhost', '127.0.0.255', 'https://api.example.org'] },
  })
  assert.deepEqual([...valid.errors, ...valid.warnings], [])
})

test('גבול הגרסה וכללי network.enabled נלקחים מהוולידטור המשותף', () => {
  const manifest = { permissions: ['network.access'], network: { enabled: true, allowlist: ['localhost'] } }
  const legacy = validate({ ...manifest, minAppVersion: '0.9.98' })
  assert.deepEqual(legacy.errors, [])
  assert.ok(legacy.warnings.some(message => message.includes('network.localhost')))
  const strict = validate({ ...manifest, minAppVersion: '0.9.98.1' })
  assert.ok(strict.errors.some(message => message.includes('network.localhost')))
  const disabled = validate({ ...manifest, network: { ...manifest.network, enabled: false } })
  assert.deepEqual([...disabled.errors, ...disabled.warnings], [])
})

test('allowlist חסרה עדיין חוסמת גם כשהתוסף מבקש רק network.localhost', () => {
  const result = validate({ permissions: ['network.localhost'] })
  assert.ok(result.warnings.some(message => message.includes('network.allowlist')))
  assert.deepEqual(result.advisories, [])
})

test('שדה platforms חסר תקין, ושדה לא תקין חוסם לפי הכלל המשותף', () => {
  const absent = validate()
  assert.deepEqual([...absent.errors, ...absent.warnings], [])
  assert.equal(absent.platforms.declared, null)
  for (const platforms of [[], ['windows', 'windows'], ['unknown'], 'windows', null]) {
    const result = validate({ platforms })
    assert.ok(result.errors.some(message => message.includes('platforms')) ||
      result.errors.some(message => message.includes('פעמיים')))
  }
})

test('הסקת פלטפורמה היא המלצה בלבד ואינה מחליפה את הצהרת המפתח', () => {
  const result = validate({
    platforms: ['android', 'windows'], permissions: ['ui.create_shortcut'],
  }, "Otzaria.call('shortcut.create', {})")
  assert.deepEqual([...result.errors, ...result.warnings], [])
  assert.ok(result.advisories.some(message => message.includes('shortcut.create')))
  assert.deepEqual(result.platforms.declared, ['windows', 'android'])
  assert.deepEqual(result.platforms.inferred, ['windows', 'linux', 'macos'])
  assert.equal(result.platforms.heuristic, true)
})

test('תוסף בלי הצהרת platforms מקבל הצעה שאינה חוסמת פרסום', () => {
  const result = validate({ permissions: ['ui.create_shortcut'] }, "Otzaria.call('shortcut.create', {})")
  assert.deepEqual([...result.errors, ...result.warnings], [])
  assert.equal(result.platforms.declared, null)
  assert.ok(result.advisories.some(message => message.includes('platforms')))
})
