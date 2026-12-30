import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkLink, isPublicAddress, publicLookup } from './linkCheck.js'

const LINK = 'https://example.org/book/1'
const answers = (...list) => {
  const seen = []
  const request = async (url) => {
    seen.push(url.href)
    const next = list.shift()
    if (next instanceof Error) throw next
    return { location: null, body: '', ...next }
  }
  return { request, seen }
}
const failure = (code) => Object.assign(new Error(code), { code })

test('סטטוסים: נפתח / לא קיים / לא ניתן לוודא', async () => {
  const expected = { 200: 'ok', 206: 'ok', 404: 'missing', 410: 'missing', 401: 'unverified', 403: 'unverified', 418: 'unverified', 429: 'unverified', 500: 'unverified', 503: 'unverified' }
  for (const [status, result] of Object.entries(expected)) {
    assert.equal((await checkLink(LINK, answers({ status: Number(status) }))).status, result, status)
  }
})

test('כשל רשת: אתר שלא קיים — missing; כל השאר לא חוסם', async () => {
  assert.equal((await checkLink(LINK, answers(failure('ENOTFOUND')))).status, 'missing')
  for (const code of ['EAI_AGAIN', 'ECONNREFUSED', 'ETIMEDOUT', 'CERT_HAS_EXPIRED', 'ABORT_ERR']) {
    assert.equal((await checkLink(LINK, answers(failure(code)))).status, 'unverified', code)
  }
})

test('HebrewBooks: ספר חסר מוגש כ-200 עם שם האתר בלבד', async () => {
  const page = (title) => answers({ status: 200, body: `<html><title>\r\n ${title} \r\n</title>` })
  assert.equal((await checkLink('https://hebrewbooks.org/99999999', page('HebrewBooks.org'))).status, 'missing')
  assert.equal((await checkLink('https://www.hebrewbooks.org/14', page('HebrewBooks.org Sefer Detail: אחי וראש'))).status, 'ok')
  assert.equal((await checkLink(LINK, page('HebrewBooks.org'))).status, 'ok')
})

test('הפניות: נעקבות עד היעד, עם תקרה ובלי יציאה מ-http', async () => {
  const moved = answers({ status: 302, location: '/book/2' }, { status: 404 })
  assert.equal((await checkLink(LINK, moved)).status, 'missing')
  assert.deepEqual(moved.seen, [LINK, 'https://example.org/book/2'])
  const loop = async (url) => ({ status: 301, location: url.href, body: '' })
  assert.equal((await checkLink(LINK, { request: loop })).status, 'unverified')
  assert.equal((await checkLink(LINK, answers({ status: 302, location: 'file:///etc/passwd' }))).status, 'unverified')
  assert.equal((await checkLink(LINK, answers({ status: 302, location: 'http://example.org:6379/' }))).status, 'unverified')
})

test('כתובות פנימיות חסומות, גם ב-IPv6 ובכתובת ממופה', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1',
    '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', 'x']) {
    assert.equal(isPublicAddress(ip), false, ip)
  }
  for (const ip of ['8.8.8.8', '172.32.0.1', '2a00:1450:4001:81b::200e']) assert.equal(isPublicAddress(ip), true, ip)
})

test('הבקשה האמיתית: כתובת פנימית נדחית לפני חיבור, ושם שמצביע אליה נדחה ב-lookup', async () => {
  for (const link of ['http://127.0.0.1/x', 'http://169.254.169.254/latest/meta-data', 'http://2130706433.0/x', 'http://[::1]/x']) {
    assert.equal((await checkLink(link)).status, 'invalid', link)
  }
  for (const all of [true, false]) {
    const error = await new Promise((resolve) => publicLookup('localhost', { all }, resolve))
    assert.equal(error.code, 'EFORBIDDENADDRESS')
  }
})
