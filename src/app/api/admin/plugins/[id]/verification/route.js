import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import mongoose from 'mongoose'
import dbConnect from '@/lib/db'
import Plugin from '@/models/Plugin'
import { invalidatePluginSearchIndex } from '@/lib/pluginSearchIndex'
import { CACHE_TAGS, revalidateNow } from '@/lib/cacheTags'
import { hasPluginsAccess } from '@/lib/roles'
import { requireAccess, badRequest, notFound, serverError, apiError } from '@/lib/apiResponse'
import { parsePluginMarksUpdate } from '@/lib/pluginSections'
import { planTrustMarksUpdate, MISSING_SHA256_ERROR } from '@/lib/pluginVerifiedArtifacts'
import { ensureCurrentFileSha256 } from '@/lib/pluginFileSha256Backfill'

const CURRENT_SELECT =
  '_id name version pluginFileSha256 verifiedArtifacts isVerified aiTorahContent aiTorahContentSetByAdmin trustMarksUpdatedAt verifiedAt createdAt pluginFileExt fileUpdatedAt'
const RESPONSE_SELECT = '_id name isVerified verifiedAt verifiedBy aiTorahContent verifiedArtifacts'

const SHA256_HEX = /^[0-9a-f]{64}$/

// GET — הגרסה וה-SHA-256 של הקובץ החי שהמנהל עומד לאמת (מחושב ונשמר אם עדיין חסר במסמך ישן).
export async function GET(request, { params }) {
  try {
    const session = await getServerSession(authOptions)
    const denied = requireAccess(session, hasPluginsAccess)
    if (denied) return denied
    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) return notFound('Plugin not found')
    await dbConnect()
    const current = await Plugin.findById(id).select(CURRENT_SELECT).lean()
    if (!current) return notFound('Plugin not found')
    const sha256 = await ensureCurrentFileSha256(current, Plugin)
    return NextResponse.json({ version: current.version, sha256: sha256 || null }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('Error reading plugin verification target:', error)
    return serverError()
  }
}

// PUT /api/admin/plugins/[id]/verification  body: { isVerified?: boolean, aiTorahContent?: boolean, expectedVersion?, expectedSha256? }
// isVerified:true מחייב expectedVersion + expectedSha256 — מה שהמנהל ראה וביקר בממשק (GET למעלה);
// אם הקובץ/הגרסה במסד שונים (עדכון בינתיים) — 409, כדי שלא יאומת קובץ שלא נבדק.
// "תוסף מאומת" (אימות ואישור של צוות אוצריא) ותיקון הצהרת התוכן התורני מבינה מלאכותית.
// isVerified:true מאמת את התוצר הנוכחי (גרסה + SHA-256); false מבטל את האימות של כל הגרסאות.
// עריכה של המפתח אינה מאמתת. ראו src/lib/pluginVerifiedArtifacts.js.
export async function PUT(request, { params }) {
  try {
    const session = await getServerSession(authOptions)
    const denied = requireAccess(session, hasPluginsAccess)
    if (denied) return denied

    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) return notFound('Plugin not found')

    let body
    try {
      body = await request.json()
    } catch {
      return badRequest('Invalid JSON body')
    }
    const { marks, error } = parsePluginMarksUpdate(body)
    if (error) return badRequest(error)

    await dbConnect()
    const current = await Plugin.findById(id).select(CURRENT_SELECT).lean()
    if (!current) return notFound('Plugin not found')
    if (marks.isVerified === true) {
      const expectedVersion = typeof body.expectedVersion === 'string' ? body.expectedVersion : ''
      const expectedSha256 = typeof body.expectedSha256 === 'string' ? body.expectedSha256.toLowerCase() : ''
      if (!expectedVersion || !SHA256_HEX.test(expectedSha256)) {
        return badRequest('לאימות יש לציין את הגרסה וטביעת ה-SHA-256 שנבדקו (expectedVersion, expectedSha256).')
      }
      const sha256 = await ensureCurrentFileSha256(current, Plugin)
      if (!sha256) return apiError(409, MISSING_SHA256_ERROR)
      current.pluginFileSha256 = sha256
      if (current.version !== expectedVersion || sha256.toLowerCase() !== expectedSha256) {
        return apiError(409, 'הקובץ או הגרסה של התוסף השתנו מאז שנבדקו. יש לרענן, לבדוק את הקובץ הנוכחי ולאמת שוב.')
      }
    }
    const plan = planTrustMarksUpdate(current, marks, { userId: session.user.id })
    if (plan.error) return apiError(409, plan.error)

    // מותנה בקובץ ובמצב הסימנים שעליהם חושב השינוי — כדי ש-iat יעלה ממש ושלא יאומת קובץ שהוחלף בינתיים
    const changed = Object.keys(plan.set).length > 0
    const query = changed
      ? Plugin.findOneAndUpdate({
        _id: id,
        version: current.version,
        pluginFileSha256: current.pluginFileSha256 ?? null,
        trustMarksUpdatedAt: current.trustMarksUpdatedAt ?? null
      }, { $set: plan.set }, { new: true })
      : Plugin.findById(id)
    const plugin = await query.select(RESPONSE_SELECT).populate('verifiedBy', 'name').lean()
    if (!plugin) return apiError(409, 'מצב התוסף השתנה. יש לרענן את הדף.')

    if (changed) {
      invalidatePluginSearchIndex()
      revalidateNow(CACHE_TAGS.PLUGINS_PUBLIC)
    }

    return NextResponse.json({
      success: true,
      isVerified: plugin.isVerified === true,
      verifiedAt: plugin.verifiedAt || null,
      verifiedBy: plugin.verifiedBy ? { _id: String(plugin.verifiedBy._id), name: plugin.verifiedBy.name || '' } : null,
      aiTorahContent: plugin.aiTorahContent === true,
      verifiedArtifacts: plugin.verifiedArtifacts || [],
      message: verificationMessage(marks, plugin.name)
    })
  } catch (error) {
    console.error('Error updating plugin verification:', error)
    return serverError()
  }
}

function verificationMessage(marks, name) {
  if ('isVerified' in marks) {
    return marks.isVerified
      ? `"${name}" סומן כתוסף מאומת ויוצג במדור "תוספים".`
      : `האימות של "${name}" בוטל בכל הגרסאות. התוסף עבר למדור "הרחבות".`
  }
  return marks.aiTorahContent
    ? `"${name}" סומן כתוסף עם תוכן תורני שנכתב בבינה מלאכותית.`
    : `הסימון "תוכן תורני מבינה מלאכותית" הוסר מ-"${name}".`
}
