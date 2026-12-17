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
import { PUBLIC_PLUGIN_FILTER } from '@/lib/pluginStore'
import { parsePluginIdInput, successorError, successorRef } from '@/lib/pluginSuccessor'

// PUT /api/admin/plugins/[id]/successor  body: { successor: '<id או קישור לדף התוסף>' | null }
// סימון התוסף כרשומה שהוחלפה בתוסף אחר בחנות (Plugin.supersededBy), או ביטול הסימון (null).
// הרשומה המוחלפת יוצאת מהקטלוג, דף התוסף מפנה למחליף, ובדיקת העדכונים מצרפת את פרטיו.
// ראו src/lib/pluginSuccessor.js.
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
    const raw = body?.successor
    const clearing = raw === null || raw === ''
    const successorId = clearing ? null : parsePluginIdInput(raw)
    if (!clearing && !successorId) {
      return badRequest('יש להזין מזהה תוסף או קישור לדף התוסף בחנות.')
    }

    await dbConnect()
    const plugin = await Plugin.findById(id).select('_id supersededBy').lean()
    if (!plugin) return notFound('Plugin not found')

    let successor = null
    if (!clearing) {
      const [found, predecessor] = await Promise.all([
        Plugin.findOne({ _id: successorId, ...PUBLIC_PLUGIN_FILTER }).select('_id name pluginUid supersededBy').lean(),
        Plugin.exists({ supersededBy: plugin._id })
      ])
      const error = successorError({ plugin, successor: found, hasPredecessors: Boolean(predecessor) })
      if (error) return badRequest(error)
      successor = found
    }

    await Plugin.updateOne({ _id: plugin._id }, { $set: { supersededBy: successor ? successor._id : null } })
    // Concurrent A→B and B→C (or B→A) can both pass the preflight check.
    // Remove only links introduced since that check, then recheck our target.
    // Conditional rollback cannot undo a newer administrator's choice.
    let changed = false
    if (successor) {
      await Plugin.updateMany({ supersededBy: plugin._id }, { $set: { supersededBy: null } })
      const stillValid = await Plugin.exists({ _id: successor._id, ...PUBLIC_PLUGIN_FILTER, supersededBy: null })
      const stillLinked = await Plugin.exists({ _id: plugin._id, supersededBy: successor._id })
      if (!stillValid || !stillLinked) {
        await Plugin.updateOne({ _id: plugin._id, supersededBy: successor._id }, { $set: { supersededBy: null } })
        changed = true
      }
    }
    invalidatePluginSearchIndex()
    revalidateNow(CACHE_TAGS.PLUGINS_PUBLIC)

    if (changed) return NextResponse.json({ error: 'מצב התוסף המחליף השתנה. יש לרענן ולנסות שוב.' }, { status: 409 })

    return NextResponse.json({
      success: true,
      supersededBy: successor ? successorRef(successor) : null,
      message: successor
        ? `התוסף סומן כמוחלף ב"${successor.name}". הוא יצא מהקטלוג, ודף התוסף מפנה לתוסף החדש.`
        : 'סימון ההחלפה בוטל. התוסף חוזר לקטלוג.'
    })
  } catch (error) {
    console.error('Error setting plugin successor:', error)
    return serverError()
  }
}
