import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import validator from 'otzaria-plugin-validator'

test('הסורק המותקן כולל את תיקון הענפים הנפרדים בלי לשנות node_modules', () => {
  const require = createRequire(import.meta.url)
  const source = readFileSync(path.join(path.dirname(require.resolve('otzaria-plugin-validator')), 'extendedValidator.js'), 'utf8')
  const fixed = String.raw`|[^/\\[\n\r]`
  const upstreamFixed = String.raw`|[^/\\\n\r\[]`
  assert.ok(source.includes(fixed) || source.includes(upstreamFixed), 'נדרש סורק מעודכן שבו [ אינו נצרך בענף התו הכללי')
})
for (const regex of [String.raw`/[a-z]+/g`, String.raw`/[a/][b/]/`, String.raw`/\[/`, String.raw`/[^\]\\]+/`, String.raw`/[a][b][c]/i`]) {
  test(`scanner still preserves valid regex ${regex}`, () => {
    const source = `const re = ${regex}; Otzaria.call('app.getInfo', {});`
    assert.equal(validator.stripCommentsForScan(source), source)
    assert.ok(validator.scanCodeForApiUsage(source).methods.has('app.getInfo'))
  })
}
for (const prefix of ['// Otzaria.call("fake.method")\n', '/* Otzaria.call("fake.method") */', '<!-- Otzaria.call("fake.method") -->']) {
  test(`scanner still ignores ${prefix.slice(0, 4)} comments`, () => {
    const result = validator.scanCodeForApiUsage(prefix + 'Otzaria.call("app.getInfo")')
    assert.deepEqual([...result.methods], ['app.getInfo'])
  })
}
test('URLs inside strings do not consume real calls', () => {
  assert.ok(validator.scanCodeForApiUsage('const url="https://example.org/a"; Otzaria.call("app.getInfo")').methods.has('app.getInfo'))
})
