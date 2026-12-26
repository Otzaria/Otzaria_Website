import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { createAppJwt, createInstallationAuth, createTokenTransport, createTokenGraphqlQuery, createTokenGraphqlWriter } from './appAuth.js'
import { createGithubReader, assertReadOnlyGraphql } from './githubRead.js'
import { verifySignature, computeSignature } from './signature.js'
import { gqlNode } from './testWorld.js'
import { pull, repo } from './testFixtures.js'

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } })
const res = (status, body, headers = {}) => ({ status, headers: new Map(Object.entries(headers)), json: async () => body })

test('app JWT: RS256, issuer = app id, expires within 10 minutes, verifies with the public key; bad inputs rejected', () => {
  const now = Date.parse('2026-12-17T10:00:00Z')
  const jwt = createAppJwt({ appId: 123456, privateKey, now })
  const [h, b, s] = jwt.split('.')
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { alg: 'RS256', typ: 'JWT' })
  const body = JSON.parse(Buffer.from(b, 'base64url'))
  assert.equal(body.iss, '123456'); assert.ok(body.exp - Math.floor(now / 1000) <= 600); assert.ok(body.iat < Math.floor(now / 1000))
  assert.equal(crypto.verify('RSA-SHA256', Buffer.from(`${h}.${b}`), publicKey, Buffer.from(s, 'base64url')), true)
  assert.throws(() => createAppJwt({ appId: 'abc', privateKey }), /numeric/)
  assert.throws(() => createAppJwt({ appId: 1, privateKey: 'not a key' }), /PEM/)
})

test('installation token: cached until one minute before expiry, refreshed after, auth failure is typed, the token is never put in the error', async () => {
  let t = Date.parse('2026-12-17T10:00:00Z'); const calls = []
  const f = async (url, init) => { calls.push({ url, init }); return calls.length === 3 ? res(401, { message: 'bad' }) : res(201, { token: `ghs_${'a'.repeat(30)}${calls.length}`, expires_at: new Date(t + 3600 * 1000).toISOString() }) }
  const auth = createInstallationAuth({ appId: 1, installationId: 99, privateKey, fetch: f, clock: () => t })
  const a = await auth.getToken(); assert.equal(await auth.getToken(), a); assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://api.github.com/app/installations/99/access_tokens'); assert.equal(calls[0].init.method, 'POST')
  t += 59 * 60 * 1000 + 30000
  const b = await auth.getToken(); assert.notEqual(b, a); assert.equal(calls.length, 2)
  auth.invalidate(); t += 1
  await assert.rejects(auth.getToken(), (e) => e.code === 'APP_AUTH_FAILED' && !String(e.message).includes('ghs_'))
  assert.throws(() => createInstallationAuth({ appId: 1, installationId: 'x', privateKey }), /numeric/)
})

test('token transports: GET only on api.github.com paths with a bearer token; graphql query feeds the read-only reader; writer maps errors to retry classes', async () => {
  const seen = []
  const r = repo('otzaria'); const p = pull(r, 1)
  const f = async (url, init) => {
    seen.push({ url, init })
    if (url.endsWith('/graphql')) {
      const q = JSON.parse(init.body)
      if (q.query.includes('mutation')) return res(200, { errors: [{ type: 'FORBIDDEN', message: 'Resource not accessible by integration' }] })
      return res(200, { data: { repository: { pullRequests: { pageInfo: { hasNextPage: false }, nodes: [gqlNode(p)] } } } })
    }
    return res(200, [{ ok: true }], { 'x-ratelimit-remaining': '4999' })
  }
  const getToken = async () => 'tok'
  const t = createTokenTransport({ getToken, fetch: f })
  const got = await t.get('/orgs/Otzaria/repos?per_page=100')
  assert.equal(got.status, 200); assert.equal(got.headers['x-ratelimit-remaining'], '4999')
  assert.equal(seen[0].init.method, 'GET'); assert.equal(seen[0].init.headers.authorization, 'Bearer tok'); assert.ok(seen[0].url.startsWith('https://api.github.com/'))
  await assert.rejects(t.get('https://evil.example/x'), /bad path/)
  const gh = createGithubReader(t, { gql: assertReadOnlyGraphql(createTokenGraphqlQuery({ getToken, fetch: f })), sleep: async () => {} })
  assert.equal((await gh.listPrSignals({ fullName: 'Otzaria/otzaria' })).size, 1)
  const w = createTokenGraphqlWriter({ getToken, fetch: f })
  await assert.rejects(w('mutation { x }', {}), (e) => e.code === 'FORBIDDEN')
  const w429 = createTokenGraphqlWriter({ getToken, fetch: async () => res(403, { message: 'You have exceeded a secondary rate limit' }, { 'retry-after': '90' }) })
  await assert.rejects(w429('mutation { x }', {}), (e) => e.code === 'RATE_LIMITED' && e.retryAfterSec === 90)
  const w500 = createTokenGraphqlWriter({ getToken, fetch: async () => res(502, null) })
  await assert.rejects(w500('mutation { x }', {}), (e) => e.code === 'SERVER_ERROR')
  const down = createTokenTransport({ getToken, fetch: async () => { throw new Error('ECONNRESET') } })
  await assert.rejects(down.get('/x'), (e) => e.code === 'transport')
})

test('webhook secret rotation: old and new secret are both accepted during the rotation window; a wrong or short one never is', () => {
  const raw = Buffer.from('{"a":1}')
  const oldS = 'old-secret-0123456789ab'; const newS = 'new-secret-0123456789ab'
  assert.deepEqual(verifySignature([newS, oldS], raw, computeSignature(oldS, raw)), { ok: true })
  assert.deepEqual(verifySignature([newS, oldS], raw, computeSignature(newS, raw)), { ok: true })
  assert.equal(verifySignature([newS, oldS], raw, computeSignature('third-secret-0123456789a', raw)).reason, 'signature_mismatch')
  assert.equal(verifySignature([newS, 'short'], raw, computeSignature(newS, raw)).reason, 'secret_not_configured', 'a malformed configured secret fails closed')
  assert.equal(verifySignature([], raw, computeSignature(newS, raw)).reason, 'secret_not_configured')
})

test('config loaders: webhook secrets (one or two, >=16 chars) and app credentials fail closed without echoing values', async () => {
  const { loadWebhookSecrets, loadAppCredentials } = await import('./config.js')
  assert.deepEqual(loadWebhookSecrets({ OTZ_INGEST_WEBHOOK_SECRET: ' new-secret-0123456789, old-secret-0123456789 ' }), ['new-secret-0123456789', 'old-secret-0123456789'])
  assert.throws(() => loadWebhookSecrets({}), /webhook_secret_missing/)
  assert.throws(() => loadWebhookSecrets({ OTZ_INGEST_WEBHOOK_SECRET: 'tooshort' }), (e) => e.code === 'webhook_secret_short' && !String(e.message).includes('tooshort'))
  assert.throws(() => loadWebhookSecrets({ OTZ_INGEST_WEBHOOK_SECRET: 'a'.repeat(16) + ',' + 'b'.repeat(16) + ',' + 'c'.repeat(16) }), /too_many/)
  const ok = loadAppCredentials({ OTZ_INGEST_APP_ID: '12', OTZ_INGEST_INSTALLATION_ID: '34', OTZ_INGEST_APP_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----' })
  assert.equal(ok.appId, '12'); assert.ok(ok.privateKey.includes('\n'))
  assert.throws(() => loadAppCredentials({ OTZ_INGEST_APP_ID: 'x', OTZ_INGEST_INSTALLATION_ID: '1', OTZ_INGEST_APP_PRIVATE_KEY: 'k' }), /app_id_invalid/)
  assert.throws(() => loadAppCredentials({ OTZ_INGEST_APP_ID: '1', OTZ_INGEST_INSTALLATION_ID: '1', OTZ_INGEST_APP_PRIVATE_KEY: 'secret-not-pem' }), (e) => e.code === 'app_private_key_missing' && !String(e.message).includes('secret-not-pem'))
})
