// בדיקה שקישור לסריקה באמת קיים — בקשה אחת מהשרת לכתובת שמשתמש הדביק.
//
// שלוש תוצאות, כי "לא נפתח לנו" אינו "לא קיים": אתרים (הספרייה הלאומית, למשל) חוסמים פניות אוטומטיות ב-403.
//   ok         — הדף נפתח
//   missing    — בטוח שלא קיים: 404 / 410, אתר שאין לו כתובת ברשת, או דף "לא נמצא" מוכר שמוגש כ-200
//   unverified — לא ניתן לדעת (חסימה, עומס, זמן שעבר). לא חוסם שליחה; המנהל רואה סימון ליד הקישור
//   invalid    — כתובת שאסור לשרת לפנות אליה
//
// אבטחה (SSRF): הכתובת נבחרת בידי המשתמש, ולכן השרת פונה רק לכתובות IP ציבוריות. הבדיקה היא על הכתובת שאליה
// מתחברים בפועל (lookup של אותו חיבור), ולא בבקשת DNS נפרדת שהתשובה לה יכולה להשתנות; ושוב בכל הפניה.
// תוכן הדף לא מוחזר למשתמש — רק התוצאה.
import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { normalizeLink } from './rules.js'

const TIMEOUT_MS = 10_000
const MAX_REDIRECTS = 5
const TITLE_BYTES = 64 * 1024

const blocked = new net.BlockList()
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) blocked.addSubnet(address, prefix, 'ipv4')

const publicV6 = new net.BlockList()
publicV6.addSubnet('2000::', 3, 'ipv6')
// בתוך 2000::/3: כתובות שמגלמות IPv4 (6to4, Teredo) ותחום התיעוד
for (const [address, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16]]) blocked.addSubnet(address, prefix, 'ipv6')

/** כתובת IP ציבורית — היחידות שהשרת רשאי לפנות אליהן */
export function isPublicAddress(address) {
  const family = net.isIP(address)
  if (family === 4) return !blocked.check(address, 'ipv4')
  if (family === 6) return publicV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6')
  return false
}

const forbidden = () => Object.assign(new Error('address is not public'), { code: 'EFORBIDDENADDRESS' })

/** dns.lookup שמחזיר רק כתובות ציבוריות; אם אחת מהכתובות אינה ציבורית — החיבור נדחה */
export function publicLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error)
    if (addresses.length === 0 || !addresses.every((a) => isPublicAddress(a.address))) return callback(forbidden())
    if (options?.all) return callback(null, addresses)
    return callback(null, addresses[0].address, addresses[0].family)
  })
}

/** האתרים שמגישים דף "לא נמצא" כ-200: ב-HebrewBooks הכותרת של ספר קיים כוללת את שמו, ושל ספר חסר — רק שם האתר */
const SOFT_MISSING = [{ host: /(^|\.)hebrewbooks\.org$/i, title: /^HebrewBooks\.org$/i }]
const softMissingFor = (url) => SOFT_MISSING.find((site) => site.host.test(url.hostname)) || null

/** בקשה אחת (בלי הפניות). body — תחילת הדף, רק כש-readBody */
function requestOnce(url, { readBody, signal }) {
  return new Promise((resolve, reject) => {
    const host = url.hostname.replace(/^\[|\]$/g, '')
    if (net.isIP(host) && !isPublicAddress(host)) return reject(forbidden())
    const client = url.protocol === 'https:' ? https : http
    const req = client.get(url, {
      agent: false,
      lookup: publicLookup,
      signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; LinkCheck/1.0)', Accept: 'text/html,application/pdf,*/*', 'Accept-Encoding': 'identity' },
    }, (res) => {
      const done = (body) => {
        resolve({ status: res.statusCode, location: res.headers.location || null, body })
        res.destroy()
      }
      if (!readBody || res.statusCode !== 200) return done('')
      const chunks = []
      let size = 0
      const finish = () => done(Buffer.concat(chunks).toString('utf8'))
      res.on('data', (chunk) => {
        chunks.push(chunk)
        size += chunk.length
        if (size >= TITLE_BYTES) finish()
      })
      res.on('end', finish)
      res.on('error', reject)
      return undefined
    })
    req.on('error', reject)
    return undefined
  })
}

const pageTitle = (body) => (/<title[^>]*>([^<]*)/i.exec(body)?.[1] || '').replace(/\s+/g, ' ').trim()

/**
 * @param {string} link
 * @param {{ request?: typeof requestOnce, timeoutMs?: number }} [options] request — לבדיקות
 * @returns {Promise<{ status: 'ok' | 'missing' | 'unverified' } | { status: 'invalid', error: string }>}
 */
export async function checkLink(link, { request = requestOnce, timeoutMs = TIMEOUT_MS } = {}) {
  const normalized = normalizeLink(link)
  if (!normalized.ok) return { status: 'invalid', error: normalized.error }
  const signal = AbortSignal.timeout(timeoutMs)
  let url = new URL(normalized.value)
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const soft = softMissingFor(url)
      const res = await request(url, { readBody: Boolean(soft), signal })
      if (res.status >= 300 && res.status < 400 && res.location) {
        const next = new URL(res.location, url)
        if (next.protocol !== 'https:' && next.protocol !== 'http:') return { status: 'unverified' }
        if (next.port || next.username || next.password) return { status: 'unverified' }
        url = next
        continue
      }
      if (res.status === 404 || res.status === 410) return { status: 'missing' }
      if (res.status < 200 || res.status >= 300) return { status: 'unverified' }
      return { status: soft && soft.title.test(pageTitle(res.body)) ? 'missing' : 'ok' }
    }
    return { status: 'unverified' }
  } catch (error) {
    if (error?.code === 'EFORBIDDENADDRESS') return { status: 'invalid', error: 'אי אפשר להשתמש בקישור הזה. יש להביא קישור לאתר ציבורי' }
    if (error?.code === 'ENOTFOUND') return { status: 'missing' }
    return { status: 'unverified' }
  }
}
