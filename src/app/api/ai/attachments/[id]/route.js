// GET /api/ai/attachments/[id] — הורדת קובץ שצורף לצ'אט ה-AI (כל משתמש מורשה — כל השיחות משותפות).
// תמונות מוצגות inline; כל השאר — attachment. nosniff + CSP sandbox: הקובץ לא יפורש כ-HTML/סקריפט באתר.
// החוזה: docs/ai-chat/API.md.
import { Readable } from 'stream'
import mongoose from 'mongoose'
import { GridFSBucket } from 'mongodb'
import AiAttachment from '@/models/AiAttachment'
import { aiError, isObjectId, requireAiAccess } from '@/lib/ai/access'
import { contentDisposition } from '@/lib/ai/fileHeaders'
import { serverError } from '@/lib/ai/routeUtils'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const NOT_FOUND = 'הקובץ לא נמצא'

export async function GET(_request, { params }) {
  const auth = await requireAiAccess()
  if (!auth.ok) return auth.response
  const { id } = await params
  if (!isObjectId(id)) return aiError(404, NOT_FOUND)
  try {
    const att = await AiAttachment.findById(id).select('filename contentType kind gridfsId').lean()
    if (!att) return aiError(404, NOT_FOUND)
    // אותו bucket כמו lib/gridfs-service.js ('uploads'); הזרמה בלי לטעון את כל הקובץ לזיכרון
    const bucket = new GridFSBucket(mongoose.connection.db, { bucketName: 'uploads' })
    const [file] = await bucket.find({ _id: att.gridfsId }).limit(1).toArray()
    if (!file) return aiError(404, NOT_FOUND)
    const body = Readable.toWeb(bucket.openDownloadStream(att.gridfsId))
    return new Response(/** @type {ReadableStream} */ (body), {
      status: 200,
      headers: {
        'content-type': att.contentType,
        'content-length': String(file.length),
        'content-disposition': contentDisposition(att.filename, { inline: att.kind === 'image' }),
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; sandbox",
      },
    })
  } catch (err) {
    return serverError('download attachment', err)
  }
}
