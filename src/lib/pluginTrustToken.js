// אסימון אמון חתום לכל תוסף — כדי שמחשב בלי רשת (תוכנת העדכון, תוספים מצורפים להתקנה) יידע מה
// מאומת ומה תוכן תורני מבינה מלאכותית, בלי לסמוך על קובץ מקומי שאפשר לזייף. האפליקציה מאמתת
// אותו במפתח ציבורי מוצמד. מודול שרת בלבד (node:crypto); האסימון דטרמיניסטי — מתאים למטמון.
//
// תבנית (חוזה משותף עם האפליקציה וכלי העדכון — לא לשנות בלי לתאם):
//   <payloadB64url>.<signatureB64url>, base64url בלי ריפוד.
//   payload = UTF-8 של {"v":1,"uid":…,"isVerified":…,"aiTorahContent":…,"iat":…} בסדר המפתחות הזה בדיוק.
//   signature = Ed25519 על בתי ה-payload. iat = מועד השינוי האחרון של הסימנים (לא "עכשיו").
import crypto from 'node:crypto'

export const TRUST_TOKEN_VERSION = 1
export const TRUST_SIGNING_KEY_ENV = 'PLUGIN_TRUST_SIGNING_KEY'
// המפתח הציבורי שמוצמד באפליקציה. מפתח פרטי שאינו תואם לו — אסימונים שהאפליקציה תדחה (מתריעים פעם אחת).
export const PINNED_TRUST_PUBLIC_KEY_B64 = 'PB03A9T2iu5zwQ658L44pS9FT3ZF7Zhqk0VDbrVl1pA='

// עטיפת PKCS#8 קבועה של זרע Ed25519 בן 32 בתים (RFC 8410)
const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex')

const toB64url = (buffer) => Buffer.from(buffer).toString('base64url')

/** זרע בן 32 בתים (Buffer) → מפתח פרטי של node:crypto */
export function privateKeyFromSeed(seed) {
  if (!Buffer.isBuffer(seed) || seed.length !== 32) throw new Error('Ed25519 seed must be 32 bytes')
  return crypto.createPrivateKey({ key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]), format: 'der', type: 'pkcs8' })
}

/** המפתח הציבורי הגולמי (32 בתים, base64) של מפתח פרטי */
export function rawPublicKeyB64(privateKey) {
  const jwk = crypto.createPublicKey(privateKey).export({ format: 'jwk' })
  return Buffer.from(jwk.x, 'base64url').toString('base64')
}

/** בתי ה-payload — סדר המפתחות קבוע, JSON דחוס */
export function trustTokenPayload({ uid, isVerified, aiTorahContent, iat }) {
  return Buffer.from(JSON.stringify({
    v: TRUST_TOKEN_VERSION,
    uid,
    isVerified: isVerified === true,
    aiTorahContent: aiTorahContent === true,
    iat
  }), 'utf8')
}

export function signTrustToken(fields, privateKey) {
  const payload = trustTokenPayload(fields)
  const signature = crypto.sign(null, payload, privateKey)
  return `${toB64url(payload)}.${toB64url(signature)}`
}

/** מועד השינוי האחרון של הסימנים בשניות. מסמך ישן: verifiedAt, אחרת createdAt, אחרת 0 */
export function trustTokenIat(plugin) {
  const date = plugin?.trustMarksUpdatedAt || plugin?.verifiedAt || plugin?.createdAt
  const ms = date ? new Date(date).getTime() : NaN
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0
}

let keyCache = { raw: undefined, key: null }
let warned = false
function warnOnce(message) {
  if (warned) return
  warned = true
  console.warn(message)
}

function signingKey() {
  const raw = process.env[TRUST_SIGNING_KEY_ENV] || ''
  if (raw === keyCache.raw) return keyCache.key
  let key = null
  if (!raw) {
    warnOnce(`${TRUST_SIGNING_KEY_ENV} is not set — plugin trust tokens are omitted (trustToken: null)`)
  } else {
    try {
      key = privateKeyFromSeed(Buffer.from(raw, 'base64'))
      if (rawPublicKeyB64(key) !== PINNED_TRUST_PUBLIC_KEY_B64) {
        warnOnce(`${TRUST_SIGNING_KEY_ENV} does not match the public key pinned in the app — its tokens will be rejected`)
      }
    } catch {
      warnOnce(`${TRUST_SIGNING_KEY_ENV} is invalid (expected base64 of a 32-byte Ed25519 seed) — trust tokens are omitted`)
    }
  }
  keyCache = { raw, key }
  return key
}

/** האסימון של תוסף, או null (אין מפתח חתימה, או לתוסף ותיק אין עדיין pluginUid) */
export function pluginTrustToken(plugin) {
  const uid = typeof plugin?.pluginUid === 'string' ? plugin.pluginUid : ''
  if (!uid) return null
  const key = signingKey()
  if (!key) return null
  return signTrustToken({
    uid,
    isVerified: plugin.isVerified === true,
    aiTorahContent: plugin.aiTorahContent === true,
    iat: trustTokenIat(plugin)
  }, key)
}
