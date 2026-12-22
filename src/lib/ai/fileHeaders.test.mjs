import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanUploadFilename, contentDisposition, uploadErrorStatus, MAX_UPLOAD_BYTES } from './fileHeaders.js'
import { classifyAttachment, ATTACHMENT_LIMITS } from './attachments.js'

test('cleanUploadFilename: בלי נתיב, תווי בקרה וכיווניות; ארוך — נחתך עם הסיומת', () => {
  assert.equal(cleanUploadFilename('C:\\Users\\me\\מסמך.docx'), 'מסמך.docx')
  assert.equal(cleanUploadFilename('../../etc/passwd'), 'passwd')
  assert.equal(cleanUploadFilename('doc\u202Efdp.exe'), 'docfdp.exe')
  assert.equal(cleanUploadFilename('a\u0000b\nc.txt'), 'abc.txt')
  assert.equal(cleanUploadFilename(''), 'file')
  assert.equal(cleanUploadFilename('..'), 'file')
  const long = cleanUploadFilename(`${'א'.repeat(300)}.pdf`)
  assert.equal(long.length, 200)
  assert.ok(long.endsWith('.pdf'))
})

test('contentDisposition: ASCII לגיבוי + filename* ב-UTF-8, inline לתמונות', () => {
  assert.equal(contentDisposition('דוח "סופי".pdf'), `attachment; filename="___ ______.pdf"; filename*=UTF-8''${encodeURIComponent('דוח "סופי".pdf')}`)
  assert.equal(contentDisposition("it's (1).png", { inline: true }), `inline; filename="it's (1).png"; filename*=UTF-8''it%27s%20%281%29.png`)
  assert.ok(!/[\r\n]/.test(contentDisposition('a\r\nSet-Cookie: x.txt')))
})

test('uploadErrorStatus: גדול מדי — 413, סוג לא נתמך / ריק — 400', () => {
  const big = new Uint8Array(ATTACHMENT_LIMITS.maxBytes.text + 1).fill(0x61)
  const tooBig = classifyAttachment({ filename: 'a.txt', buffer: big })
  assert.equal(tooBig.ok, false)
  assert.equal(uploadErrorStatus(tooBig), 413)
  const exe = classifyAttachment({ filename: 'a.exe', buffer: new Uint8Array([0x4d, 0x5a, 0, 0]) })
  assert.equal(uploadErrorStatus(exe), 400)
  assert.equal(uploadErrorStatus(classifyAttachment({ filename: 'a.txt', buffer: new Uint8Array() })), 400)
  assert.equal(MAX_UPLOAD_BYTES, 10 * 1024 * 1024)
})
