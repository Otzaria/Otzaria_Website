import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// adminSettingsView — מה שיוצא לדפדפן במסך הניהול: אסור שיכלול מפתח (גלוי או מוצפן), רק מקור ורמז.
vi.mock('@/lib/db', () => ({ default: vi.fn().mockResolvedValue(undefined) }))
vi.mock('./githubApi.js', () => ({ githubConfigured: () => true, listOrgRepos: vi.fn() }))

import { adminSettingsView, keySources, classifyAnthropicError } from './adminStore'
import { encryptSecret, secretsKey } from './secrets'
import { APIConnectionError, APIConnectionTimeoutError } from '@anthropic-ai/sdk'

const API_KEY = `sk-ant-api03-${'k'.repeat(40)}WXYZ`
const ADMIN_KEY = `sk-ant-admin01-${'m'.repeat(40)}ABCD`
const ENV_KEYS = ['ANTHROPIC_API_KEY', 'ANTHROPIC_ADMIN_API_KEY', 'AI_SECRETS_KEY']
let saved

beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]))
  for (const k of ENV_KEYS) delete process.env[k]
  process.env.AI_SECRETS_KEY = 'test-secret-for-ai-admin'
})
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
})

describe('adminSettingsView', () => {
  it('מפתחות שמורים ב-DB — רק מקור ורמז, בלי המפתח ובלי הערך המוצפן', () => {
    const key = secretsKey()
    const settings = {
      apiKeyEncrypted: encryptSecret(API_KEY, key), apiKeyHint: '…WXYZ',
      adminApiKeyEncrypted: encryptSecret(ADMIN_KEY, key), adminApiKeyHint: '…ABCD',
      updatedAt: new Date('2026-12-22T10:00:00Z'),
    }
    const view = adminSettingsView(settings)
    const json = JSON.stringify(view)
    expect(json).not.toContain(API_KEY)
    expect(json).not.toContain(ADMIN_KEY)
    expect(json).not.toContain(settings.apiKeyEncrypted)
    expect(json).not.toContain(settings.adminApiKeyEncrypted)
    expect(view.apiKey).toMatchObject({ source: 'db', hint: '…WXYZ', decryptable: true })
    expect(view.adminApiKey).toMatchObject({ source: 'db', hint: '…ABCD', configured: true, decryptable: true })
    expect(view.updatedAt).toBe('2026-12-22T10:00:00.000Z')
  })

  it('מפתחות מ-env — מקור env ורמז, בלי המפתח', () => {
    process.env.ANTHROPIC_API_KEY = API_KEY
    process.env.ANTHROPIC_ADMIN_API_KEY = ADMIN_KEY
    const view = adminSettingsView({})
    const json = JSON.stringify(view)
    expect(json).not.toContain(API_KEY)
    expect(json).not.toContain(ADMIN_KEY)
    expect(view.apiKey).toMatchObject({ source: 'env', hint: '…WXYZ' })
    expect(view.adminApiKey).toMatchObject({ source: 'env', hint: '…ABCD' })
    expect(keySources({})).toEqual({ api: 'env', admin: 'env' })
  })

  it('מפתח שמור שאי אפשר לפענח (מפתח ההצפנה הוחלף) — decryptable=false', () => {
    const settings = { apiKeyEncrypted: encryptSecret(API_KEY, secretsKey()), apiKeyHint: '…WXYZ' }
    process.env.AI_SECRETS_KEY = 'another-secret'
    expect(adminSettingsView(settings).apiKey.decryptable).toBe(false)
  })
})

describe('classifyAnthropicError', () => {
  it('זמן, חיבור, קוד HTTP ושגיאה אחרת', () => {
    expect(classifyAnthropicError(new APIConnectionTimeoutError())).toEqual({ kind: 'timeout', status: null })
    expect(classifyAnthropicError(new APIConnectionError({ message: 'x' }))).toEqual({ kind: 'connection', status: null })
    expect(classifyAnthropicError({ status: 401 })).toEqual({ kind: 'http', status: 401 })
    expect(classifyAnthropicError(new Error('x'))).toEqual({ kind: 'unknown', status: null })
  })
})
