import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import mongoose from 'mongoose'
import { resolveWorksOffline } from '@/lib/pluginNetwork'
import dbConnect from '@/lib/db'
import Plugin from '@/models/Plugin'
import PluginCategory from '@/models/PluginCategory'
import StoreSettings from '@/models/StoreSettings'
import { invalidatePluginSearchIndex } from '@/lib/pluginSearchIndex'
import { CACHE_TAGS, revalidateNow } from '@/lib/cacheTags'
import { sendPluginApprovalNotification } from '@/lib/emailService'
import {
  deletePendingPluginDir,
  deletePluginDir,
  ensurePluginDir,
  getPendingPluginDir,
  removePluginAsset,
  clearImageOptCache,
  promotePendingPluginImage,
  pluginFileSha256
} from '@/lib/pluginStorage'
import { archiveCurrentVersion } from '@/lib/pluginVersions'
import { compareVersions } from '@/lib/pluginManifest'
import path from 'path'
import { promises as fs } from 'fs'
import { hasPluginsAccess } from '@/lib/roles'
import {
  SUSPEND_ACTIONS,
  applySuspension,
  suspensionError
} from '@/lib/pluginVisibility'
import { requireAccess, badRequest, notFound, serverError } from '@/lib/apiResponse'
import ServicePluginReview from '@/models/ServicePluginReview'
import { ACTIVE_STATUSES } from '@/lib/servicePlugins/policy'
import { deleteReviewFiles } from '@/lib/servicePlugins/storage'
import { isServicePlugin, serviceBlockedBody } from '@/lib/servicePlugins/existingPaths'
import { carryVerification, deriveIsVerified, settleTrustMarks, trustMarksState } from '@/lib/pluginVerifiedArtifacts'

// PATCH /api/admin/plugins/[id]  body: { action: 'approve' | 'unapprove' | 'suspend' | 'resume' }
// באישור נתמך גם categoryIds אופציונלי — שיבוץ התוסף לקטגוריות החנות מיד עם האישור.
// verifyNewVersion: true — באישור עדכון של תוסף מאומת, גם הקובץ החדש מאומת. בלעדיו הקובץ החדש אינו מאומת.
// suspend/resume: השהיית התוסף מהחנות והחזרתו (ראו src/lib/pluginVisibility.js).
// (פעולות pin/unpin בוטלו ב-31/07/2026 — הוחלפו ב"תוספים נבחרים" ב-store-settings.)
export async function PATCH(request, { params }) {
  try {
    const session = await getServerSession(authOptions)
    const denied = requireAccess(session, hasPluginsAccess)
    if (denied) return denied

    const { id } = await params
    let body
    try {
      body = await request.json()
    } catch {
      return badRequest('Invalid JSON body')
    }
    const action = body?.action
    if (!['approve', 'unapprove', ...SUSPEND_ACTIONS].includes(action)) {
      return badRequest('Invalid action')
    }

    await dbConnect()
    const plugin = await Plugin.findById(id).populate('authorId', 'name email')
    if (!plugin) {
      return notFound('Plugin not found')
    }

    // Approval and suspension must still be valid if another request converts
    // this plugin between findById and save (including the save inside approve).
    plugin.$where = SUSPEND_ACTIONS.includes(action)
      ? { isApproved: true }
      : { hasService: { $ne: true } }
    // סימני האמון לפני הפעולה: השהיה, אישור וביטול אישור משנים את הנראות בבדיקת העדכונים (iat עולה),
    // ועדכון שמחליף קובץ אינו מאומת. השמירה מותנית ב-iat הקודם — שינוי מקביל מקבל 409.
    const trustBefore = trustMarksState(plugin)
    plugin.$where.trustMarksUpdatedAt = plugin.trustMarksUpdatedAt ?? null

    // השהיה/החזרה — מסלול קצר ונפרד מזרימת האישור
    if (SUSPEND_ACTIONS.includes(action)) {
      const suspendError = suspensionError(plugin, action, { isAdmin: true })
      if (suspendError) {
        return badRequest(suspendError)
      }
      applySuspension(plugin, action, { userId: session.user.id, isAdmin: true })
      Object.assign(plugin, settleTrustMarks(trustBefore, plugin))
      await plugin.save()
      invalidatePluginSearchIndex()
      revalidateNow(CACHE_TAGS.PLUGINS_PUBLIC)
      return NextResponse.json({
        success: true,
        message: action === 'suspend'
          ? 'התוסף הושהה והוסר מהחנות'
          : 'התוסף הוחזר לחנות',
        plugin
      })
    }

    // ביטול אישור היה מנתק את isApproved ממצביעי הבדיקה; לתוספי שירות — השהיה בלבד
    if ((action === 'approve' || action === 'unapprove') && isServicePlugin(plugin)) {
      return NextResponse.json(serviceBlockedBody(action, plugin._id.toString()), { status: 409 })
    }

    if (action === 'approve') {
      const approvalEmailData = {
        recipientEmail: plugin.authorId?.email || '',
        recipientName: plugin.authorId?.name || plugin.author || '',
        pluginId: plugin._id.toString(),
        pluginName: plugin.name,
        version: plugin.version,
        status: plugin.status,
        submissionType: plugin.pendingUpdate ? 'update' : (plugin.submissionType || 'new')
      }

      if (plugin.pendingUpdate) {
        const pending = plugin.pendingUpdate
        const pluginId = plugin._id.toString()
        const pluginDir = await ensurePluginDir(pluginId)
        const wasVerified = deriveIsVerified(plugin)

        // עליית גרסה ממש → מארכבים את הגרסה החיה היוצאת להיסטוריה לפני הדריסה.
        // עדכון באותה גרסה (תיקון ללא שינוי מספר) דורס ואינו נשמר בהיסטוריה.
        if (compareVersions(pending.version, plugin.version) > 0) {
          try {
            await archiveCurrentVersion(plugin)
          } catch (archiveErr) {
            console.error('Failed to archive outgoing plugin version:', archiveErr)
            // הארכוב הוא תנאי הכרחי לפיצ'ר הגרסאות — בלעדיו תאבד הגרסה הקיימת
            // ומשתמשים בגרסת אוצריא ישנה לא יוכלו לקבל את הגרסה התואמת הקודמת.
            // לכן לא מאשרים ולא דורסים אם הארכוב נכשל.
            return serverError('שמירת הגרסה הקודמת בהיסטוריה נכשלה. העדכון לא אושר כדי לא לאבד את הגרסה הקיימת.')
          }
        }

        plugin.name = pending.name
        plugin.shortDescription = pending.shortDescription
        plugin.description = pending.description
        plugin.version = pending.version
        plugin.status = pending.status
        plugin.author = pending.author
        plugin.compatibleWith = pending.compatibleWith
        plugin.maxAppVersion = pending.maxAppVersion || null
        plugin.requiresNetwork = pending.requiresNetwork === true
        plugin.worksOffline = resolveWorksOffline(pending.requiresNetwork, pending.worksOffline)
        plugin.tags = pending.tags || []
        plugin.homepage = pending.homepage || ''
        plugin.pluginFileName = pending.pluginFileName
        plugin.pluginFileExt = pending.pluginFileExt
        plugin.pluginFileSize = pending.pluginFileSize || 0

        if (pending.assetSources?.pluginFile === 'pending') {
          const source = path.join(getPendingPluginDir(pluginId), `plugin${pending.pluginFileExt}`)
          const target = path.join(pluginDir, `plugin${pending.pluginFileExt}`)
          await fs.rm(target, { force: true })
          await fs.rename(source, target)
          plugin.pluginFileSha256 = pluginFileSha256(await fs.readFile(target))
          // קובץ התוסף הוחלף בפועל — מעדכן את תאריך העדכון המוצג בחנות
          plugin.fileUpdatedAt = new Date()
        }

        if (pending.assetSources?.image === 'none') {
          if (plugin.image?.ext) {
            await removePluginAsset(pluginId, `image${plugin.image.ext}`).catch(() => {})
          }
          await clearImageOptCache(pluginId)
          plugin.image = { ext: null, contentType: null }
        } else if (pending.assetSources?.image === 'pending') {
          if (plugin.image?.ext) {
            await removePluginAsset(pluginId, `image${plugin.image.ext}`).catch(() => {})
          }
          await clearImageOptCache(pluginId)
          await promotePendingPluginImage(pluginId, pending.image.ext)
          plugin.image = pending.image
        }

        if (pending.assetSources?.screenshots === 'none') {
          for (let index = 0; index < (plugin.screenshots || []).length; index += 1) {
            const screenshot = plugin.screenshots[index]
            if (screenshot?.ext) {
              await removePluginAsset(pluginId, path.join('screenshots', `${index}${screenshot.ext}`)).catch(() => {})
            }
          }
          plugin.screenshots = []
        } else if (pending.assetSources?.screenshots === 'pending') {
          for (let index = 0; index < (plugin.screenshots || []).length; index += 1) {
            const screenshot = plugin.screenshots[index]
            if (screenshot?.ext) {
              await removePluginAsset(pluginId, path.join('screenshots', `${index}${screenshot.ext}`)).catch(() => {})
            }
          }
          for (let index = 0; index < (pending.screenshots || []).length; index += 1) {
            const screenshot = pending.screenshots[index]
            const source = path.join(getPendingPluginDir(pluginId), 'screenshots', `${index}${screenshot.ext}`)
            const target = path.join(pluginDir, 'screenshots', `${index}${screenshot.ext}`)
            await fs.rm(target, { force: true })
            await fs.rename(source, target)
          }
          plugin.screenshots = pending.screenshots || []
        }

        const now = new Date()
        if (body.verifyNewVersion === true) {
          carryVerification(plugin, { wasVerified, userId: session.user.id, now })
        }

        plugin.pendingUpdate = null
        plugin.pendingChangeSummary = []
        plugin.submissionType = 'new'
        plugin.isApproved = true
        plugin.approvedBy = session.user.id
        plugin.approvedAt = now
        Object.assign(plugin, settleTrustMarks(trustBefore, plugin, now))
        await plugin.save()
        await deletePendingPluginDir(pluginId).catch(() => {})

        approvalEmailData.pluginName = plugin.name
        approvalEmailData.version = plugin.version
        approvalEmailData.status = plugin.status
      } else {
        plugin.isApproved = true
        Object.assign(plugin, settleTrustMarks(trustBefore, plugin))
        await plugin.approve(session.user.id)
      }

      // שיבוץ אופציונלי לקטגוריות החנות מיד עם האישור (המנהל המאשר בוחר היכן לשכן).
      // היעדר השדה = התנהגות זהה לעבר; קליינטים ישנים אינם נשברים.
      if (Array.isArray(body.categoryIds) && body.categoryIds.length > 0) {
        const validIds = body.categoryIds.filter(
          (catId) => typeof catId === 'string' && mongoose.Types.ObjectId.isValid(catId)
        )
        if (validIds.length > 0) {
          await PluginCategory.updateMany(
            { _id: { $in: validIds } },
            { $addToSet: { pluginIds: plugin._id } }
          )
        }
      }

      // הוספה אופציונלית ל"נבחרים" בדף הבית — אטומית ($addToSet) בצד השרת,
      // כדי לא לדרוס עריכות מקבילות של רשימת הנבחרים ע"י מנהל אחר.
      if (body.addToFeatured === true) {
        await StoreSettings.updateOne(
          { key: 'store' },
          {
            $addToSet: { featuredPluginIds: plugin._id },
            $setOnInsert: { homeTitle: '', homeSubtitle: '' }
          },
          { upsert: true }
        )
      }

      try {
        await sendPluginApprovalNotification(approvalEmailData)
      } catch (emailError) {
        console.error('Failed to send plugin approval notification:', emailError)
      }
    } else {
      plugin.isApproved = false
      plugin.approvedBy = null
      plugin.approvedAt = null
      Object.assign(plugin, settleTrustMarks(trustBefore, plugin))
      // מכוון: ביטול אישור אינו מסיר מקטגוריות ומהנבחרים — השיבוץ נשמר לקראת
      // אישור מחדש (ציבורית התוסף ממילא מסונן כל עוד אינו מאושר).
      await plugin.save()
    }

    invalidatePluginSearchIndex()
    revalidateNow(CACHE_TAGS.PLUGINS_PUBLIC)
    return NextResponse.json({
      success: true,
      message: action === 'approve' ? 'Plugin approved successfully' : 'Plugin approval revoked successfully',
      plugin
    })
  } catch (error) {
    if (error?.name === 'DocumentNotFoundError' || error?.name === 'VersionError') {
      return NextResponse.json({ error: 'מצב התוסף השתנה. יש לרענן את הדף.' }, { status: 409 })
    }
    console.error('Error updating plugin status:', error)
    return serverError('Failed to update plugin')
  }
}

// DELETE /api/admin/plugins/[id] - דחייה / מחיקה (כולל קבצים מהדיסק)
export async function DELETE(request, { params }) {
  try {
    const session = await getServerSession(authOptions)
    const denied = requireAccess(session, hasPluginsAccess)
    if (denied) return denied

    const { id } = await params

    await dbConnect()
    const plugin = await Plugin.findById(id)
    if (!plugin) {
      return notFound('Plugin not found')
    }

    if (plugin.isApproved && plugin.pendingUpdate) {
      plugin.pendingUpdate = null
      plugin.pendingChangeSummary = []
      plugin.submissionType = 'new'
      await plugin.save()
      await deletePendingPluginDir(id).catch((fsErr) => {
        console.error('Failed to delete pending plugin storage dir:', fsErr)
      })
      return NextResponse.json({
        success: true,
        message: 'Pending plugin update rejected successfully'
      })
    }

    if (isServicePlugin(plugin) && !(await releaseServiceReviews(plugin._id, session.user.id))) {
      return NextResponse.json(serviceBlockedBody('deleteWhileReviewing', id), { status: 409 })
    }

    try {
      await deletePluginDir(id)
    } catch (fsErr) {
      console.error('Failed to delete plugin storage dir:', fsErr)
    }

    await Plugin.findByIdAndDelete(id)

    // ניקוי עקבי: הסרת התוסף שנמחק מכל קטגוריה ומרשימת הנבחרים של דף הבית
    await PluginCategory.updateMany({ pluginIds: id }, { $pull: { pluginIds: id } }).catch((err) => {
      console.error('Failed to remove deleted plugin from categories:', err)
    })
    await StoreSettings.updateOne({ key: 'store' }, { $pull: { featuredPluginIds: id } }).catch((err) => {
      console.error('Failed to remove deleted plugin from featured list:', err)
    })
    invalidatePluginSearchIndex()
    revalidateNow(CACHE_TAGS.PLUGINS_PUBLIC)
    revalidateNow(CACHE_TAGS.PLUGIN_CATEGORIES)
    revalidateNow(CACHE_TAGS.STORE_SETTINGS)

    return NextResponse.json({
      success: true,
      message: 'Plugin rejected and deleted successfully'
    })
  } catch (error) {
    console.error('Error deleting plugin:', error)
    return serverError('Failed to delete plugin')
  }
}

const BUSY_REVIEW_STATUSES = ['queued', 'running']

// לפני מחיקת תוסף שירות: false כשבדיקה בתור/בריצה. אחרת מבטלים את ההגשה הפעילה ומוחקים
// את קובצי כל ההגשות; מסמכי ההגשות והדוחות נשמרים.
async function releaseServiceReviews(pluginId, userId) {
  const busy = { pluginId, status: { $in: BUSY_REVIEW_STATUSES } }
  if (await ServicePluginReview.exists(busy)) return false
  const now = new Date()
  await ServicePluginReview.updateMany(
    { pluginId, status: { $in: ACTIVE_STATUSES.filter((status) => !BUSY_REVIEW_STATUSES.includes(status)) } },
    {
      $set: { status: 'cancelled', activeKey: null, cancelledBy: userId, cancelledAt: now, cancelReason: 'התוסף נמחק בידי מנהל' },
      $inc: { fence: 1 }
    }
  )
  // בודק שתפס הגשה בין שתי השאילתות — קבציה נשארים
  if (await ServicePluginReview.exists(busy)) return false
  const reviews = await ServicePluginReview.find({ pluginId }).select('_id').lean()
  for (const review of reviews) {
    await deleteReviewFiles(review._id.toString())
  }
  await ServicePluginReview.updateMany({ pluginId, filesDeletedAt: null }, { $set: { filesDeletedAt: now } })
  return true
}
