import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import mongoose from 'mongoose'
import dbConnect from '@/lib/db'
import Plugin from '@/models/Plugin'
import { invalidatePluginSearchIndex } from '@/lib/pluginSearchIndex'
import { CACHE_TAGS, revalidateNow } from '@/lib/cacheTags'
import { hasPluginsAccess } from '@/lib/roles'
import { requireAccess, badRequest, notFound, serverError } from '@/lib/apiResponse'
import { parsePluginMarksUpdate, trustMarksChanged } from '@/lib/pluginSections'

// PUT /api/admin/plugins/[id]/verification  body: { isVerified?: boolean, aiTorahContent?: boolean }
// "הרחבה לאוצריא" (אימות ואישור של צוות אוצריא) ותיקון הצהרת התוכן התורני מבינה מלאכותית.
// רק כאן נקבע isVerified — עריכה של המפתח אינה נוגעת בו. ראו src/lib/pluginSections.js.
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
    const { set, error } = parsePluginMarksUpdate(body, { userId: session.user.id })
    if (error) return badRequest(error)

    await dbConnect()
    const current = await Plugin.findById(id).select('isVerified aiTorahContent').lean()
    if (!current) return notFound('Plugin not found')
    // ה-iat של אסימון האמון — רק כשהסימנים השתנו בפועל
    if (trustMarksChanged(current, set)) set.trustMarksUpdatedAt = new Date()
    const plugin = await Plugin.findOneAndUpdate({ _id: id }, { $set: set }, { new: true })
      .select('_id name isVerified verifiedAt verifiedBy aiTorahContent')
      .populate('verifiedBy', 'name')
      .lean()
    if (!plugin) return notFound('Plugin not found')

    invalidatePluginSearchIndex()
    revalidateNow(CACHE_TAGS.PLUGINS_PUBLIC)

    return NextResponse.json({
      success: true,
      isVerified: plugin.isVerified === true,
      verifiedAt: plugin.verifiedAt || null,
      verifiedBy: plugin.verifiedBy ? { _id: String(plugin.verifiedBy._id), name: plugin.verifiedBy.name || '' } : null,
      aiTorahContent: plugin.aiTorahContent === true,
      message: verificationMessage(set, plugin.name)
    })
  } catch (error) {
    console.error('Error updating plugin verification:', error)
    return serverError()
  }
}

function verificationMessage(set, name) {
  if ('isVerified' in set) {
    return set.isVerified
      ? `"${name}" סומן כהרחבה לאוצריא ויוצג במדור "הרחבות לאוצריא".`
      : `האימות של "${name}" בוטל. התוסף עבר למדור "תוספים עצמאיים".`
  }
  return set.aiTorahContent
    ? `"${name}" סומן כתוסף עם תוכן תורני שנכתב בבינה מלאכותית.`
    : `הסימון "תוכן תורני מבינה מלאכותית" הוסר מ-"${name}".`
}
