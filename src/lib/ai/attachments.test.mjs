import test from 'node:test'
import assert from 'node:assert/strict'
import { zipSync, strToU8 } from 'fflate'
import { classifyAttachment, extractDocxText, attachmentBlock, requestWeight, imageTypeOf, isUtf8Text, ATTACHMENT_LIMITS } from './attachments.js'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const PDF = strToU8('%PDF-1.7\n...')

function docx(bodyXml) {
  return zipSync({
    '[Content_Types].xml': strToU8('<Types/>'),
    'word/document.xml': strToU8(`<?xml version="1.0"?><w:document xmlns:w="x"><w:body>${bodyXml}</w:body></w:document>`),
  })
}

test('classifyAttachment: לפי תוכן הקובץ, לא לפי השם', () => {
  assert.deepEqual(classifyAttachment({ filename: 'a.pdf', buffer: PDF }), { ok: true, kind: 'pdf', contentType: 'application/pdf' })
  // PNG בשם .jpg — מזוהה כ-PNG
  assert.deepEqual(classifyAttachment({ filename: 'a.jpg', buffer: PNG }), { ok: true, kind: 'image', contentType: 'image/png' })
  assert.equal(classifyAttachment({ filename: 'd.docx', buffer: docx('') }).kind, 'docx')
  assert.equal(classifyAttachment({ filename: 'n.txt', buffer: strToU8('שלום') }).kind, 'text')
  assert.equal(classifyAttachment({ filename: 'code.js', buffer: strToU8('let x') }).kind, 'text')
})

test('classifyAttachment: נדחה — ריק, סוג לא נתמך, טקסט בינארי, zip שאינו docx, גדול מדי', () => {
  assert.equal(classifyAttachment({ filename: 'a.txt', buffer: new Uint8Array() }).ok, false)
  assert.equal(classifyAttachment({ filename: 'a.exe', buffer: strToU8('MZ...') }).ok, false)
  assert.equal(classifyAttachment({ filename: 'a.txt', buffer: new Uint8Array([0x41, 0, 0x42]) }).ok, false)
  assert.equal(classifyAttachment({ filename: 'a.zip', buffer: docx('') }).ok, false)
  const big = new Uint8Array(ATTACHMENT_LIMITS.maxBytes.image + 1)
  big.set(PNG)
  const r = classifyAttachment({ filename: 'big.png', buffer: big })
  assert.equal(r.ok, false)
  assert.match(r.error, /גדול מדי/)
})

test('imageTypeOf + isUtf8Text', () => {
  assert.equal(imageTypeOf(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg')
  assert.equal(imageTypeOf(strToU8('GIF89a')), 'image/gif')
  assert.equal(imageTypeOf(strToU8('RIFF\0\0\0\0WEBPVP8')), 'image/webp')
  assert.equal(imageTypeOf(strToU8('hello')), null)
  assert.equal(isUtf8Text(new Uint8Array([0xc3, 0x28])), false)
})

test('extractDocxText: פסקאות, טאב, שבירה, ישויות; טבלה לא נבלעת', () => {
  const xml =
    '<w:p><w:r><w:t>שלום</w:t></w:r><w:r><w:t xml:space="preserve"> עולם</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>א</w:t><w:tab/><w:t>ב</w:t><w:br/><w:t>A &amp; B &lt;3 &#1488;</w:t></w:r></w:p>' +
    '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>תא</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
  assert.equal(extractDocxText(docx(xml)), 'שלום עולם\nא\tב\nA & B <3 א\nתא')
})

test('extractDocxText: zip בלי document.xml או קובץ פגום — שגיאה בעברית', () => {
  assert.throws(() => extractDocxText(zipSync({ 'x.txt': strToU8('x') })), /אינו מסמך Word/)
  assert.throws(() => extractDocxText(strToU8('not a zip')), /פגום/)
})

test('attachmentBlock + requestWeight', () => {
  const img = attachmentBlock({ kind: 'image', contentType: 'image/png', filename: 'a.png' }, Buffer.from(PNG))
  assert.equal(img.type, 'image')
  assert.equal(img.source.media_type, 'image/png')
  const pdf = attachmentBlock({ kind: 'pdf', contentType: 'application/pdf', filename: 'f.pdf' }, Buffer.from(PDF))
  assert.equal(pdf.type, 'document')
  assert.equal(pdf.title, 'f.pdf')
  assert.equal(pdf.source.type, 'base64')
  const txt = attachmentBlock({ kind: 'docx', contentType: 'x', filename: 'd.docx', extractedText: 'טקסט' }, null)
  assert.deepEqual(txt.source, { type: 'text', media_type: 'text/plain', data: 'טקסט' })
  assert.equal(requestWeight({ kind: 'pdf', size: 100 }), 100)
  assert.equal(requestWeight({ kind: 'text', size: 999, extractedText: 'אב' }), 4)
})
