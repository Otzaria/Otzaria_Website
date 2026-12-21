import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { resolveOrigin, workspaceUrl, classifyUrl, isSameOrigin, isNetworkFailure, chromeUserAgent } = require('../src/urls.cjs')

test('resolveOrigin: flag, then env, then the official site', () => {
  assert.equal(resolveOrigin([], {}), 'https://otzaria.org')
  assert.equal(resolveOrigin([], { OTZARIA_EDITOR_ORIGIN: 'https://staging.example/x' }), 'https://staging.example')
  assert.equal(resolveOrigin(['electron', '.', '--origin=http://localhost:3000'], { OTZARIA_EDITOR_ORIGIN: 'https://a.example' }), 'http://localhost:3000')
})

test('resolveOrigin refuses plain http outside localhost', () => {
  assert.throws(() => resolveOrigin(['--origin=http://evil.example']), /https/)
  assert.throws(() => resolveOrigin(['--origin=file:///etc/passwd']), /https/)
})

test('workspaceUrl points at the local workspace page', () => {
  assert.equal(workspaceUrl('https://otzaria.org'), 'https://otzaria.org/library/books/offline-workspace')
})

test('classifyUrl keeps the site and Google sign-in in-app, everything else outside or blocked', () => {
  const origin = 'https://otzaria.org'
  assert.equal(classifyUrl('https://otzaria.org/library/books/x/1', origin), 'app')
  assert.equal(classifyUrl('https://accounts.google.com/o/oauth2/v2/auth', origin), 'app')
  assert.equal(classifyUrl('https://otzaria.org.evil.example/', origin), 'external')
  assert.equal(classifyUrl('https://github.com/Otzaria', origin), 'external')
  assert.equal(classifyUrl('mailto:office@example.org', origin), 'external')
  assert.equal(classifyUrl('file:///etc/passwd', origin), 'blocked')
  assert.equal(classifyUrl('blob:https://otzaria.org/untrusted', origin), 'blocked')
  assert.equal(classifyUrl('https://accounts.google.com:8443/', origin), 'external')
  assert.equal(classifyUrl('javascript:alert(1)', origin), 'blocked')
  assert.equal(classifyUrl('not a url', origin), 'blocked')
})

test('isNetworkFailure recognizes offline errors only', () => {
  assert.equal(isNetworkFailure(-106), true)
  assert.equal(isNetworkFailure(-3), false) // ERR_ABORTED: ניווט שבוטל, לא ניתוק
})

test('chromeUserAgent strips the Electron and app tokens', () => {
  const ua = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) otzaria-book-editor/1.0.0 Chrome/140.0.0.0 Electron/38.0.0 Safari/537.36'
  assert.equal(chromeUserAgent(ua), 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36')
  const productUa = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) OtzariaBookEditor/1.0.0 Chrome/156.0.0.0 Electron/45.7.0 Safari/537.36'
  assert.equal(chromeUserAgent(productUa), 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36')
})

test('isSameOrigin accepts the trailing slash Electron passes to permission checks, and nothing else', () => {
  const origin = 'https://otzaria.org'
  assert.equal(isSameOrigin('https://otzaria.org/', origin), true)
  assert.equal(isSameOrigin('https://otzaria.org/library/books/x/1', origin), true)
  assert.equal(isSameOrigin('https://otzaria.org.evil.example/', origin), false)
  assert.equal(isSameOrigin('http://otzaria.org/', origin), false)
  assert.equal(isSameOrigin('', origin), false)
  assert.equal(isSameOrigin(undefined, origin), false)
})
