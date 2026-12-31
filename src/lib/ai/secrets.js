/**
 * הצפנת סודות ה-AI (מפתח Anthropic API) לשמירה ב-DB — AES-256-GCM. לוגיקה טהורה (secrets.test.mjs).
 *
 * מפתח ההצפנה: AI_SECRETS_KEY מ-env (מחרוזת אקראית ארוכה). בלעדיו — נגזר מ-NEXTAUTH_SECRET, כדי שהמערכת
 * תעבוד בלי הגדרה נוספת; אבל אז החלפת NEXTAUTH_SECRET מחייבת להזין את מפתח ה-API מחדש.
 * הפורמט השמור: "v1:<iv>:<tag>:<ciphertext>" (base64url).
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto'

const VERSION = 'v1'

/** @returns {Buffer | null} */
export function secretsKey(env = process.env) {
  const own = (env.AI_SECRETS_KEY || '').trim()
  if (own) return createHash('sha256').update(`otzaria-ai:${own}`).digest()
  const fallback = (env.NEXTAUTH_SECRET || '').trim()
  if (fallback) return createHash('sha256').update(`otzaria-ai-fallback:${fallback}`).digest()
  return null
}

/**
 * @param {string} plaintext
 * @param {Buffer} key
 */
export function encryptSecret(plaintext, key) {
  if (!key) throw new Error('חסר מפתח הצפנה (AI_SECRETS_KEY) בשרת')
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const enc = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return [VERSION, iv.toString('base64url'), tag.toString('base64url'), enc.toString('base64url')].join(':')
}

/**
 * @param {string} stored
 * @param {Buffer} key
 * @returns {string | null} null כשאי אפשר לפענח (מפתח הוחלף, נתון פגום)
 */
export function decryptSecret(stored, key) {
  if (!stored || !key) return null
  const parts = String(stored).split(':')
  if (parts.length !== 4 || parts[0] !== VERSION) return null
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(parts[1], 'base64url'))
    decipher.setAuthTag(Buffer.from(parts[2], 'base64url'))
    return Buffer.concat([decipher.update(Buffer.from(parts[3], 'base64url')), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}

/** 4 התווים האחרונים, לתצוגה במסך הניהול ("…a1b2") */
export function secretHint(secret) {
  const s = String(secret || '').trim()
  return s.length >= 8 ? `…${s.slice(-4)}` : null
}

/** בדיקה בסיסית של מפתח API של Anthropic (sk-ant-...) — לפני שמירה */
export function looksLikeAnthropicKey(key, { admin = false } = {}) {
  const s = String(key || '').trim()
  return admin ? /^sk-ant-admin[0-9A-Za-z_-]{20,}$/.test(s) : /^sk-ant-[0-9A-Za-z_-]{20,}$/.test(s) && !s.startsWith('sk-ant-admin')
}
