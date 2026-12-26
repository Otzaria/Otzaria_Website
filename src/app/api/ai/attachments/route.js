// POST /api/ai/attachments (multipart: file) — העלאת קובץ לצ'אט ה-AI. הקובץ נשמר ב-GridFS ועוד לא משויך
// להודעה; השיוך נעשה בשליחה (messages), ורק לקבצים שהשולח עצמו העלה. אין מחיקה (עקרון המערכת).
// סוג הקובץ נקבע לפי התוכן (classifyAttachment), לא לפי מה שהדפדפן הצהיר. החוזה: docs/ai-chat/API.md.
import { createHash } from 'crypto'
import AiAttachment from '@/models/AiAttachment'
import { aiError, aiJson, requireAiAccess } from '@/lib/ai/access'
import { ATTACHMENT_LIMITS, classifyAttachment, extractDocxText } from '@/lib/ai/attachments'
import { MAX_UPLOAD_BYTES, cleanUploadFilename, uploadErrorStatus } from '@/lib/ai/fileHeaders'
import { saveFileToGridFS } from '@/lib/gridfs-service'
import { actor, serverError } from '@/lib/ai/routeUtils'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const MB = 1024 * 1024
// שוליים לכותרות ה-multipart מעבר לגודל הקובץ עצמו
const MULTIPART_OVERHEAD = 64 * 1024
const TOO_LARGE = `הקובץ גדול מדי (עד ${Math.round(MAX_UPLOAD_BYTES / MB)}MB)`

export async function POST(request) {
  const auth = await requireAiAccess()
  if (!auth.ok) return auth.response
  const user = actor(auth.user)

  // דחייה לפני קריאת הגוף כולו, כשהגודל המוצהר כבר חורג
  const declared = Number(request.headers.get('content-length') || 0)
  if (declared > MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD) return aiError(413, TOO_LARGE)

  let form
  try {
    form = await request.formData()
  } catch {
    return aiError(400, 'הבקשה אינה טופס העלאה תקין')
  }
  const file = form.get('file')
  if (!file || typeof file === 'string') return aiError(400, 'לא נבחר קובץ')
  if (file.size > MAX_UPLOAD_BYTES) return aiError(413, TOO_LARGE)

  try {
    const filename = cleanUploadFilename(file.name)
    const buffer = Buffer.from(await file.arrayBuffer())
    const kind = classifyAttachment({ filename, buffer })
    if (!kind.ok) return aiError(uploadErrorStatus(kind), kind.error)

    let extractedText = null
    if (kind.kind === 'docx') {
      try {
        extractedText = extractDocxText(buffer)
      } catch (err) {
        return aiError(400, err?.message || 'קובץ ה-DOCX פגום')
      }
      if (!extractedText.trim()) return aiError(400, 'לא נמצא טקסט במסמך')
    } else if (kind.kind === 'text') {
      extractedText = new TextDecoder('utf-8').decode(buffer).replace(/^\uFEFF/, '')
    }
    if (extractedText !== null && extractedText.length > ATTACHMENT_LIMITS.maxTextChars) return aiError(413, 'הטקסט בקובץ ארוך מדי (עד מיליון תווים)')

    const sha256 = createHash('sha256').update(buffer).digest('hex')
    const saved = await saveFileToGridFS(buffer, filename, kind.contentType, { uploadedBy: user.id, purpose: 'ai-chat' })
    const att = await AiAttachment.create({
      uploadedBy: user.id,
      uploadedByName: user.name,
      filename,
      contentType: kind.contentType,
      kind: kind.kind,
      size: buffer.length,
      gridfsId: saved.gridfsId,
      fileStorageId: saved.fileStorageId,
      sha256,
      extractedText,
    })
    return aiJson({ attachment: { id: String(att._id), filename: att.filename, kind: att.kind, size: att.size, contentType: att.contentType } }, 201)
  } catch (err) {
    return serverError('upload attachment', err)
  }
}
