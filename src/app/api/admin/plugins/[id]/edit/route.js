import path from 'path'
import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import { promises as fs } from 'fs'
import dbConnect from '@/lib/db'
import Plugin from '@/models/Plugin'
import { sendPluginUploadNotification } from '@/lib/emailService'
import { hasPluginsAccess } from '@/lib/roles'
import { isPluginOwner } from '@/lib/pluginVisibility'
import {
  PLUGIN_VERSION_RE,
  assertPluginTextLimits,
  getEditableSource,
  getLivePluginData,
  isHttpUrl,
  normalizeTags,
  parseJsonArrayField
} from '@/lib/pluginSubmission'
import { readManifestFromPlugin, compareVersions } from '@/lib/pluginManifest'
import {
  buildEditResponse,
  deriveOwnerFieldsFromManifest,
  getAssetSources,
  resolveDesignTagDecision,
  validateBasicEditFields
} from '@/lib/pluginEditLogic'
import { invalidatePluginSearchIndex } from '@/lib/pluginSearchIndex'
import { CACHE_TAGS, revalidateNow } from '@/lib/cacheTags'
import { archiveCurrentVersion } from '@/lib/pluginVersions'
import { validatePluginArchive, OTZARIA_DESIGN_TAG } from '@/lib/pluginValidation'
import { sendPluginReportNoticeIfNeeded } from '@/lib/systemMessages'
import { isServicePlugin, serviceBlockedBody, serviceManageUrl } from '@/lib/servicePlugins/existingPaths'
import { getServicePluginConfig } from '@/lib/servicePlugins/config'
import { manifestWorksOffline, resolveWorksOffline } from '@/lib/pluginNetwork'
import { readYesNoFormValue } from '@/lib/pluginSections'
import { settleTrustMarks, trustMarksState } from '@/lib/pluginVerifiedArtifacts'
import {
  MAX_IMAGE_BYTES,
  MAX_PLUGIN_BYTES,
  MAX_SCREENSHOTS,
  MAX_SCREENSHOT_BYTES,
  PLUGIN_FILE_BASENAME,
  IMAGE_BASENAME,
  deletePendingPluginDir,
  ensurePluginDir,
  getPendingPluginDir,
  imageExtFromMime,
  isAllowedImage,
  readPluginAsset,
  removePluginAsset,
  saveFileFromFormData,
  saveOptimizedImage,
  clearImageOptCache,
  promotePendingPluginImage,
  pluginFileSha256
} from '@/lib/pluginStorage'

const PLUGIN_FILE_EXT = '.otzplugin'

function bad(message, status = 400) {
  return NextResponse.json({ error: message }, { status })
}

// asOwner: הבקשה הגיעה מהנתיב הציבורי (/api/plugins/[id]/edit) — שם כל אחד,
// גם מנהל, עורך את התוסף שלו כמשתמש רגיל לכל דבר (השדות נגזרים מהמניפסט,
// חובה להעלות גרסה וכו'). הרשאות המנהל זמינות רק דרך ממשק הניהול.
async function getAuthorizedPlugin(id, session, { asOwner = false } = {}) {
  await dbConnect()

  const plugin = await Plugin.findById(id)
  if (!plugin || plugin.isHidden) {
    return { error: bad('Plugin not found', 404) }
  }

  const isOwner = isPluginOwner(plugin, session.user?.id)
  const isAdmin = asOwner ? false : hasPluginsAccess(session.user)
  if (!isAdmin && !isOwner) {
    return {
      error: bad(
        asOwner && hasPluginsAccess(session.user)
          ? 'עריכת תוספים כמנהל זמינה רק בממשק הניהול.'
          : 'Forbidden - You do not have permission to edit this plugin',
        403
      )
    }
  }

  return { plugin, isAdmin, isOwner }
}

// מחזיר את מזהה התוסף (id מתוך manifest.json). אם טרם נשמר pluginUid (תוספים ישנים
// שקדמו לשמירת המזהה) — קורא את הקובץ החי מהדיסק ומחלץ ממנו את ה-id, כדי שאפשר יהיה
// לאכוף זהות קבועה גם עליהם. מחזיר מחרוזת ריקה אם לא נמצא מזהה.
async function resolveExistingManifestId(plugin) {
  const stored = (plugin.pluginUid || '').toString().trim()
  if (stored) return stored
  try {
    const buffer = await readPluginAsset(
      plugin._id.toString(),
      `${PLUGIN_FILE_BASENAME}${plugin.pluginFileExt || PLUGIN_FILE_EXT}`
    )
    const manifest = await readManifestFromPlugin(buffer)
    const id = (manifest.id || '').toString().trim()
    if (!id) throw new Error('Stored manifest has no plugin id')
    return id
  } catch (error) {
    console.error('Reading existing plugin identity failed:', error)
    throw new Error('לא ניתן לאמת את מזהה התוסף הקיים; השינויים לא נשמרו. נסה שוב מאוחר יותר.')
  }
}

function serviceConversionError(plugin) {
  if (!getServicePluginConfig().enabled) return 'אפשרות ההגשה של תוספי שירות כבויה כרגע.'
  if (plugin.isSuspended) return 'יש להחזיר את התוסף מהשהיה לפני ההמרה לתוסף שירות.'
  if (!plugin.authorId) return 'יש לשייך לתוסף מעלה לפני ההמרה. רק מעלה התוסף רשאי להגיש את השירות.'
  return null
}

async function removeLiveImage(pluginId, plugin) {
  if (plugin.image?.ext) {
    await removePluginAsset(pluginId, `${IMAGE_BASENAME}${plugin.image.ext}`).catch(() => {})
  }
}

async function removeLiveScreenshots(pluginId, plugin) {
  for (let index = 0; index < (plugin.screenshots || []).length; index += 1) {
    const screenshot = plugin.screenshots[index]
    if (screenshot?.ext) {
      await removePluginAsset(pluginId, path.join('screenshots', `${index}${screenshot.ext}`)).catch(() => {})
    }
  }
}

async function saveLiveAssets(pluginId, plugin, editableSource, nextPluginData, files) {
  const dir = await ensurePluginDir(pluginId)
  const pendingDir = getPendingPluginDir(pluginId)

  if (!files.convertToService && files.pluginFile) {
    await saveFileFromFormData(
      files.pluginFile,
      path.join(dir, `${PLUGIN_FILE_BASENAME}${PLUGIN_FILE_EXT}`),
      MAX_PLUGIN_BYTES
    )
  } else if (!files.convertToService && editableSource.assetSources?.pluginFile === 'pending') {
    const target = path.join(dir, `${PLUGIN_FILE_BASENAME}${PLUGIN_FILE_EXT}`)
    await fs.rm(target, { force: true })
    await fs.rename(path.join(pendingDir, `${PLUGIN_FILE_BASENAME}${PLUGIN_FILE_EXT}`), target)
    nextPluginData.pluginFileSha256 = pluginFileSha256(await fs.readFile(target))
  }

  if (files.removeImage) {
    await removeLiveImage(pluginId, plugin)
    await clearImageOptCache(pluginId)
    nextPluginData.image = null
  } else if (files.imageFile) {
    await removeLiveImage(pluginId, plugin)
    await clearImageOptCache(pluginId)
    nextPluginData.image = await saveOptimizedImage(files.imageFile, dir, IMAGE_BASENAME, { maxWidth: 1200 })
  } else if (editableSource.assetSources?.image === 'pending' && editableSource.image?.ext) {
    await removeLiveImage(pluginId, plugin)
    await clearImageOptCache(pluginId)
    await promotePendingPluginImage(pluginId, editableSource.image.ext)
  }

  if (files.removeScreenshots || files.screenshotFiles.length > 0) {
    await removeLiveScreenshots(pluginId, plugin)
  }

  if (files.screenshotFiles.length > 0) {
    for (let index = 0; index < files.screenshotFiles.length; index += 1) {
      nextPluginData.screenshots[index] = await saveOptimizedImage(files.screenshotFiles[index], path.join(dir, 'screenshots'), String(index), { maxWidth: 1920 })
    }
  } else if (editableSource.assetSources?.screenshots === 'pending') {
    await removeLiveScreenshots(pluginId, plugin)
    for (let index = 0; index < (editableSource.screenshots || []).length; index += 1) {
      const screenshot = editableSource.screenshots[index]
      const target = path.join(dir, 'screenshots', `${index}${screenshot.ext}`)
      await fs.rm(target, { force: true })
      await fs.rename(path.join(pendingDir, 'screenshots', `${index}${screenshot.ext}`), target)
    }
  }
}

export async function GET(request, { params }, { asOwner = false } = {}) {
  try {
    const session = await getServerSession(authOptions)
    if (!session) {
      return bad('Unauthorized - Please login', 401)
    }

    const { id } = await params
    const access = await getAuthorizedPlugin(id, session, { asOwner })
    if (access.error) {
      return access.error
    }

    const source = getEditableSource(access.plugin)
    const blocked = isServicePlugin(access.plugin) ? { hasService: true, editBlocked: true } : {}
    // serviceEnabled: האם להציג בטופס את תיבת "דורש שירות חיצוני" (הדגל נקרא מ-env של השרת)
    return NextResponse.json({
      ...buildEditResponse(access.plugin, source),
      ...blocked,
      // שאלת התוכן התורני נעולה למפתח אחרי שמנהל קבע אותה
      aiTorahContentLocked: access.plugin.aiTorahContentSetByAdmin === true && !access.isAdmin,
      serviceEnabled: !isServicePlugin(access.plugin) && !serviceConversionError(access.plugin)
    })
  } catch (error) {
    console.error('Error loading plugin for edit:', error)
    return bad('Failed to load plugin', 500)
  }
}

export async function PUT(request, { params }, { asOwner = false } = {}) {
  try {
    const session = await getServerSession(authOptions)
    if (!session) {
      return bad('Unauthorized - Please login', 401)
    }

    const { id } = await params
    const access = await getAuthorizedPlugin(id, session, { asOwner })
    if (access.error) {
      return access.error
    }

    const { plugin, isAdmin, isOwner } = access
    // 409 ולא 403: ה-Action של הוולידטור מנסה שוב בנתיב המנהל על 403
    if (isServicePlugin(plugin)) {
      return NextResponse.json(serviceBlockedBody('edit', plugin._id.toString()), { status: 409 })
    }
    const livePlugin = getLivePluginData(plugin)
    const editableSource = getEditableSource(plugin)
    const formData = await request.formData()
    // המרה לתוסף שירות: חד-כיוונית, כמו בהעלאה ראשונה (hasService אינו מתבטל), ורק כשהתכונה דלוקה
    const convertToService = formData.get('requiresService') === 'true'
    // עריכה שקראה תוסף רגיל לא תדרוס המרה שבינתיים נשמרה.
    plugin.$where = { hasService: { $ne: true } }
    if (convertToService) {
      const error = serviceConversionError(plugin)
      if (error) return bad(error, 409)
      // קובץ התוסף של תוסף שירות מוגש ונבדק רק בדף ההגשה (כמו שהמפרט קובע: בוחרים אותו שם שוב). קובץ שיועלה כאן לא היה
      // נשמר, ומטא-דאטה שלו (גרסה, גודל, גיבוב) הייתה נכתבת למסד בלי קובץ מתאים, ולכן דוחים במפורש ולא מתעלמים בשקט.
      if (formData.get('pluginFile')?.size) {
        return bad('בהמרה לתוסף שירות לא מעלים קובץ תוסף בחלון זה. את הקובץ מגישים בדף השירות, אחרי השמירה.', 400)
      }
      Object.assign(plugin.$where, {
        isHidden: { $ne: true }, isSuspended: { $ne: true }, authorId: plugin.authorId,
        isApproved: plugin.isApproved, version: plugin.version,
      })
    }

    let name = (formData.get('name') || '').toString().trim()
    let shortDescription = (formData.get('shortDescription') || '').toString().trim()
    const description = (formData.get('description') || '').toString()
    let version = (formData.get('version') || '').toString().trim()
    let status = isAdmin
      ? (formData.get('status') || '').toString().trim()
      : (editableSource.status || livePlugin.status || 'stable')
    let author = (formData.get('author') || '').toString().trim()
    let compatibleWith = isAdmin
      ? (formData.get('compatibleWith') || '').toString().trim()
      : (editableSource.compatibleWith || livePlugin.compatibleWith || '')
    // maxAppVersion: מנהל יכול לערוך ידנית (שדה ריק מפורש = הסרת התקרה). בהיעדר
    // השדה בטופס שומרים את הקיים. לבעלים נגזר מהמניפסט בהחלפת קובץ (בהמשך).
    const existingMaxAppVersion =
      editableSource.maxAppVersion || livePlugin.maxAppVersion || null
    let maxAppVersion = isAdmin && formData.has('maxAppVersion')
      ? ((formData.get('maxAppVersion') || '').toString().trim() || null)
      : existingMaxAppVersion
    let homepage = isAdmin
      ? (formData.get('homepage') || '').toString().trim()
      : (editableSource.homepage || livePlugin.homepage || '')
    // requiresNetwork: מנהל יכול לערוך ידנית. לבעלים — נגזר מהמניפסט בהחלפת קובץ
    // (בהמשך הקוד), אחרת שומרים את הערך הקיים מהמקור הניתן לעריכה.
    let requiresNetwork = isAdmin
      ? formData.get('requiresNetwork') === 'true'
      : (editableSource.requiresNetwork ?? livePlugin.requiresNetwork) === true
    // worksOffline: כמו requiresNetwork. מנהל שלא שלח את השדה (ה-Action של הוולידטור) — נשמר הקיים,
    // ובהחלפת קובץ נגזר מהמניפסט.
    const sentWorksOffline = isAdmin && formData.has('worksOffline')
    let worksOffline = sentWorksOffline
      ? formData.get('worksOffline') === 'true'
      : editableSource.worksOffline === true

    let tags
    try {
      tags = normalizeTags(parseJsonArrayField(formData.get('tags'), 'tags'))
    } catch (error) {
      return bad(error.message)
    }

    const basicFieldsError = validateBasicEditFields({
      name,
      shortDescription,
      description,
      version,
      author,
      compatibleWith,
      status,
      maxAppVersion,
      liveVersion: livePlugin.version
    })
    if (basicFieldsError) {
      return bad(basicFieldsError)
    }

    try {
      assertPluginTextLimits({
        name,
        shortDescription,
        description,
        version,
        author,
        compatibleWith,
        homepage,
        tags
      })
    } catch (error) {
      return bad(error.message)
    }

    const pluginFile = formData.get('pluginFile')
    const imageFile = formData.get('imageFile')
    const screenshotFiles = formData.getAll('screenshots').filter(file => file && file.size > 0)
    const removeImage = formData.get('removeImage') === 'true'
    const removeScreenshots = formData.get('removeScreenshots') === 'true'

    let pluginBuffer = null
    // designCompliantFromFile: true → הקובץ עבר את בדיקת תאימות העיצוב; null → לא הועלה קובץ חדש
    // ועל כן יש להישען על מצב התגית הקיים. false → קובץ הועלה ולא עבר.
    let designCompliantFromFile = null
    let designViolations = []
    let usedApiMethods = []
    if (pluginFile?.size) {
      if (!pluginFile.name.toLowerCase().endsWith(PLUGIN_FILE_EXT)) {
        return bad('Plugin file must be .otzplugin format')
      }
      if (pluginFile.size > MAX_PLUGIN_BYTES) {
        return bad(`Plugin file exceeds ${Math.floor(MAX_PLUGIN_BYTES / 1024 / 1024)}MB limit`)
      }
      pluginBuffer = Buffer.from(await pluginFile.arrayBuffer())
      try {
        const validation = await validatePluginArchive(pluginBuffer)
        const issues = [...validation.errors, ...validation.warnings]
        if (issues.length > 0) {
          return bad(`קובץ התוסף לא עבר ולידציה מול ה-SDK הרשמי:\n- ${issues.join('\n- ')}`)
        }
        designCompliantFromFile = validation.design?.compliant === true
        designViolations = validation.design?.violations || []
        usedApiMethods = validation.usedApiMethods || []
      } catch (validationError) {
        console.error('Plugin validation crashed during edit:', validationError)
        return bad('בדיקת התוסף נכשלה או חרגה ממגבלת הזמן. השינויים לא נשמרו; נסה שוב מאוחר יותר.', 503)
      }
    }

    // אכיפת תגית "מראה תואם לאוצריא": אם הוחלף קובץ — נסמך על הבדיקה החדשה.
    // אם לא הוחלף — נסמך על המצב הקיים של התוסף (הוא כבר נבדק כשהקובץ הועלה).
    const userRequestedDesignTag = tags.includes(OTZARIA_DESIGN_TAG)
    const pluginAlreadyHadTag = Array.isArray(livePlugin.tags) && livePlugin.tags.includes(OTZARIA_DESIGN_TAG)
    let designCompliant = designCompliantFromFile === null
      ? pluginAlreadyHadTag
      : designCompliantFromFile

    // לא הועלה קובץ חדש אך המשתמש מבקש את התג והתוסף עדיין אינו נושא אותו —
    // נבדוק את הקובץ המאוחסן עצמו (נחוץ לתוספים שהועלו לפני עדכון כללי בדיקת
    // העיצוב). חשוב לקרוא את אותו קובץ שייכנס לאישור: אם המקור הנערך הוא
    // pendingUpdate — את קובץ ה-pending, בדיוק כפי ש-download route עושה.
    if (userRequestedDesignTag && !designCompliant && designCompliantFromFile === null) {
      try {
        const usePendingAsset = getAssetSources(editableSource).pluginFile === 'pending'
        const fileExt = (usePendingAsset
          ? (editableSource.pluginFileExt || plugin.pluginFileExt)
          : plugin.pluginFileExt) || PLUGIN_FILE_EXT
        const liveBuffer = await readPluginAsset(
          plugin._id.toString(),
          `${PLUGIN_FILE_BASENAME}${fileExt}`,
          { pending: usePendingAsset }
        )
        const liveValidation = await validatePluginArchive(liveBuffer)
        designViolations = liveValidation.design?.violations || []
        designCompliant = liveValidation.design?.compliant === true
      } catch (err) {
        console.error('Re-validating stored plugin for design tag failed:', err)
        designViolations = ['שגיאה בקריאת או בבדיקת קובץ התוסף המאוחסן: ' + err.message]
      }
    }

    const designTagDecision = resolveDesignTagDecision({
      tags,
      designTag: OTZARIA_DESIGN_TAG,
      designCompliant,
      userRequestedDesignTag,
      designViolations
    })
    if (designTagDecision.error) {
      return bad(designTagDecision.error)
    }
    tags = designTagDecision.tags

    if (imageFile?.size) {
      if (!isAllowedImage(imageFile.type)) {
        return bad('Image must be one of: png, jpeg, webp, gif')
      }
      if (imageFile.size > MAX_IMAGE_BYTES) {
        return bad(`Image exceeds ${Math.floor(MAX_IMAGE_BYTES / 1024 / 1024)}MB limit`)
      }
    }

    if (screenshotFiles.length > MAX_SCREENSHOTS) {
      return bad(`Too many screenshots (max ${MAX_SCREENSHOTS})`)
    }
    for (const screenshot of screenshotFiles) {
      if (!isAllowedImage(screenshot.type)) {
        return bad('Screenshots must be png, jpeg, webp, or gif')
      }
      if (screenshot.size > MAX_SCREENSHOT_BYTES) {
        return bad(`Screenshot exceeds ${Math.floor(MAX_SCREENSHOT_BYTES / 1024 / 1024)}MB limit`)
      }
    }

    const isOwnerResubmission = isOwner && !isAdmin

    // pluginUidToPersist: המזהה (id) לשמירה אם הוחלף קובץ. נשמר בעת ה-save בהמשך.
    let pluginUidToPersist = null

    // החלפת קובץ תוסף — אוכפים את זהות התוסף ואת אי-ירידת הגרסה עבור מנהל ויוצר כאחד.
    if (pluginFile?.size) {
      let newManifest
      try {
        newManifest = await readManifestFromPlugin(pluginBuffer)
      } catch {
        return bad('לא ניתן לקרוא את manifest.json מקובץ התוסף')
      }

      // המזהה (id) חייב להישאר זהה לאורך חיי התוסף — אסור לשנותו בעדכון.
      const manifestId = (newManifest.id || '').toString().trim()
      if (!manifestId) {
        return bad('חסר שדה id ב-manifest.json של קובץ התוסף')
      }
      let existingId
      try {
        existingId = await resolveExistingManifestId(plugin)
      } catch (error) {
        return bad(error.message, 503)
      }
      if (existingId && manifestId !== existingId) {
        return bad(`המזהה (id) בקובץ (${manifestId}) חייב להיות זהה למזהה הקיים של התוסף (${existingId})`)
      }
      pluginUidToPersist = manifestId
      if (!sentWorksOffline) worksOffline = manifestWorksOffline(newManifest)

      const manifestVersion = (newManifest.version || '').toString().trim()
      if (!manifestVersion) {
        return bad('חסר שדה גרסה ב-manifest.json של קובץ התוסף')
      }
      if (!PLUGIN_VERSION_RE.test(manifestVersion)) {
        return bad('גרסה לא תקינה ב-manifest.json של קובץ התוסף (נדרש פורמט X.Y.Z)')
      }
      // היוצר חייב להעלות גרסה גבוהה מהקיימת. מנהל רשאי לשמור גם על אותה גרסה
      // (למשל החלפת קובץ לתיקון), אך לעולם לא לשנמך — ירידה נחסמת בהמשך לכולם.
      if (!isAdmin && compareVersions(manifestVersion, livePlugin.version) <= 0) {
        return bad(`הגרסה בקובץ (${manifestVersion}) חייבת להיות גבוהה מהגרסה הנוכחית (${livePlugin.version})`)
      }
      version = manifestVersion

      // היוצר — שאר המטא-דאטה המוגנת נגזרת מהמניפסט (מנהל עורך אותה ידנית בטופס).
      if (!isAdmin) {
        const derived = deriveOwnerFieldsFromManifest(newManifest)
        if (derived.error) {
          return bad(derived.error)
        }
        if (derived.name) name = derived.name
        if (derived.author) author = derived.author
        if (derived.shortDescription) shortDescription = derived.shortDescription
        status = derived.status
        compatibleWith = derived.compatibleWith
        maxAppVersion = derived.maxAppVersion
        homepage = derived.homepage
        requiresNetwork = derived.requiresNetwork
      }
    }

    // לתוסף ותיק בלי pluginUid קושרים את ההגשה העתידית למזהה שבקובץ הקיים.
    if (convertToService && !pluginFile?.size && !plugin.pluginUid) {
      try {
        pluginUidToPersist = await resolveExistingManifestId(plugin)
      } catch (error) {
        return bad(error.message, 503)
      }
    }

    // משתמש רגיל (לא מנהל) שעורך ללא העלאת קובץ — השדות הנגזרים מ-manifest.json מוסתרים
    // בטופס ואינם ניתנים לעריכה ידנית. אוכפים בשרת שיישארו זהים למקור הקיים, כדי שלא
    // ייווצר חוסר התאמה בין מסד הנתונים לבין הקובץ המאוחסן (עקיפה ישירה דרך PUT).
    if (!isAdmin && !pluginFile?.size) {
      name = editableSource.name || livePlugin.name
      author = editableSource.author || livePlugin.author
      version = editableSource.version || livePlugin.version
      shortDescription = editableSource.shortDescription || livePlugin.shortDescription
    }

    // אכיפת אי-ירידת גרסה גם בעריכה ללא החלפת קובץ (למשל מנהל שעורך ידנית את שדה הגרסה).
    if (compareVersions(version, livePlugin.version) < 0) {
      return bad(`לא ניתן להוריד את גרסת התוסף. הגרסה (${version}) חייבת להיות זהה או גבוהה מהגרסה הנוכחית (${livePlugin.version}).`)
    }

    if (homepage && !isHttpUrl(homepage)) {
      return bad('Homepage must be a valid http(s) URL')
    }

    try {
      assertPluginTextLimits({
        name,
        shortDescription,
        description,
        version,
        author,
        compatibleWith,
        homepage,
        tags
      })
    } catch (error) {
      return bad(error.message)
    }

    const nextPluginData = {
      name,
      shortDescription,
      description,
      version,
      status,
      author,
      compatibleWith,
      maxAppVersion,
      requiresNetwork,
      worksOffline: resolveWorksOffline(requiresNetwork, worksOffline),
      tags,
      homepage,
      pluginFileName: editableSource.pluginFileName || livePlugin.pluginFileName,
      pluginFileExt: PLUGIN_FILE_EXT,
      pluginFileSize: editableSource.pluginFileSize || livePlugin.pluginFileSize || 0,
      pluginFileSha256: editableSource.pluginFileSha256 || null,
      image: editableSource.image ? { ...editableSource.image } : null,
      screenshots: (editableSource.screenshots || []).map((screenshot) => ({ ...screenshot })),
      assetSources: getAssetSources(editableSource)
    }

    if (pluginFile?.size) {
      nextPluginData.pluginFileName = path.basename(pluginFile.name)
      nextPluginData.pluginFileSize = pluginFile.size
      nextPluginData.pluginFileSha256 = pluginFileSha256(pluginBuffer)
    }
    if (imageFile?.size) {
      nextPluginData.image = {
        ext: imageExtFromMime(imageFile.type),
        contentType: imageFile.type.toLowerCase()
      }
    }
    if (removeScreenshots) {
      nextPluginData.screenshots = []
    } else if (screenshotFiles.length > 0) {
      nextPluginData.screenshots = screenshotFiles.map((file) => ({
        ext: imageExtFromMime(file.type),
        contentType: file.type.toLowerCase()
      }))
    }

    let pendingApproval = false
    let message = 'השינויים נשמרו בהצלחה.'
    // סימני האמון לפני העריכה: קובץ או גרסה חדשים אינם מאומתים (src/lib/pluginVerifiedArtifacts.js)
    const trustBefore = trustMarksState(plugin)
    plugin.$where.trustMarksUpdatedAt = plugin.trustMarksUpdatedAt ?? null

    {
      // עדכון חי של תוסף שכבר פומבי + עליית גרסה ממש → מארכבים את הגרסה היוצאת
      // להיסטוריה לפני שהקובץ החי נדרס. עריכה ללא שינוי מספר הגרסה דורסת ואינה נשמרת.
      // יש לארכב לפני saveLiveAssets (שמחליף את הקובץ) ולפני עדכון שדות התוסף.
      if (!convertToService && plugin.isApproved && compareVersions(nextPluginData.version, livePlugin.version) > 0) {
        try {
          await archiveCurrentVersion(plugin)
        } catch (archiveErr) {
          console.error('Failed to archive outgoing plugin version:', archiveErr)
          // הארכוב הכרחי — בלעדיו תאבד הגרסה הקיימת ומשתמשים בגרסת אוצריא ישנה
          // לא יוכלו לקבל את הגרסה התואמת הקודמת. נחסם לפני דריסת הקובץ החי.
          return bad('שמירת הגרסה הקודמת בהיסטוריה נכשלה. השינויים לא נשמרו כדי לא לאבד את הגרסה הקיימת.', 500)
        }
      }

      await saveLiveAssets(plugin._id.toString(), plugin, editableSource, nextPluginData, {
        // הקובץ יוגש לבדיקה בדף השירות. שומרים על ההורדה החיה עד שההמרה תישמר.
        convertToService,
        pluginFile: pluginFile?.size ? pluginFile : null,
        imageFile: imageFile?.size ? imageFile : null,
        screenshotFiles,
        removeImage,
        removeScreenshots
      })

      plugin.name = nextPluginData.name
      plugin.shortDescription = nextPluginData.shortDescription
      plugin.description = nextPluginData.description
      plugin.version = nextPluginData.version
      plugin.status = nextPluginData.status
      plugin.author = nextPluginData.author
      plugin.compatibleWith = nextPluginData.compatibleWith
      plugin.maxAppVersion = nextPluginData.maxAppVersion || null
      plugin.requiresNetwork = nextPluginData.requiresNetwork === true
      plugin.worksOffline = nextPluginData.worksOffline
      plugin.tags = nextPluginData.tags
      plugin.homepage = nextPluginData.homepage
      plugin.pluginFileName = nextPluginData.pluginFileName
      plugin.pluginFileExt = nextPluginData.pluginFileExt
      plugin.pluginFileSize = nextPluginData.pluginFileSize
      plugin.pluginFileSha256 = nextPluginData.pluginFileSha256
      // תאריך "עודכן" בחנות משקף רק החלפה בפועל של קובץ התוסף — לא עריכת מטא-דאטה
      if (pluginFile?.size) {
        plugin.fileUpdatedAt = new Date()
      }
      plugin.image = nextPluginData.image || { ext: null, contentType: null }
      plugin.screenshots = nextPluginData.screenshots
      // הצהרת התוכן התורני מבינה מלאכותית — רק כשנשלחה (ה-Action של הוולידטור אינו שולח אותה).
      // ערך שמנהל קבע נעול מפני המפתח. isVerified אינו נקרא מהטופס: עריכה לא קובעת ולא מאפסת אותו.
      const aiTorahContent = readYesNoFormValue(formData.get('aiTorahContent'))
      if (aiTorahContent !== null && (isAdmin || !plugin.aiTorahContentSetByAdmin)) {
        plugin.aiTorahContent = aiTorahContent
        if (isAdmin) plugin.aiTorahContentSetByAdmin = true
      }
      plugin.pendingUpdate = null
      plugin.pendingChangeSummary = []
      // מנהל שעורך ישירות לא מחליף את המעלה המקורי
      if (!isAdmin || isOwner) {
        plugin.lastSubmittedBy = session.user.id
        plugin.lastSubmittedAt = new Date()
      }

      if (isOwnerResubmission && !plugin.isApproved && !convertToService) {
        plugin.submissionType = 'new'
        plugin.isApproved = false
        plugin.approvedBy = null
        plugin.approvedAt = null
        pendingApproval = true
        message = 'השינויים נשמרו ונשלחו לאישור מנהל.'
      } else {
        plugin.submissionType = 'new'
      }
    }

    // שמירת זהות התוסף (id). קבוע לאורך חיי התוסף; כאן גם משלים backfill לתוספים ישנים.
    if (pluginUidToPersist) {
      plugin.pluginUid = pluginUidToPersist
    }

    if (convertToService) {
      plugin.hasService = true
      message = 'פרטי התוסף נשמרו. להמשך יש להגיש את השירות לבדיקה.'
      // תוסף מאושר ממשיך להיות מוגש בחנות כרגיל (הגרסה הרגילה האחרונה) עד שהשירות יעבור בדיקה:
      // ההורדה חוזרת לקובץ הרגיל כל עוד לא פורסמה גרסה בתהליך השירות (isAwaitingFirstServiceRelease),
      // והפרסום (servicePlugins/publish.js) מחליף אותו בגרסה החדשה אחרי בחירת מנהל ובדיקות אבטחה.
      const lastRegularVersion = (plugin.versions || []).reduce((latest, entry) =>
        !latest || compareVersions(entry.version, latest) > 0 ? entry.version : latest,
      plugin.isApproved ? livePlugin.version : null)
      if (lastRegularVersion) plugin.serviceState = { lastRegularVersion }
    }

    // אחרי כל השינויים (ההמרה לתוסף שירות עצמה אינה משנה את הנראות בחנות — ראו isServiceInEffect)
    Object.assign(plugin, settleTrustMarks(trustBefore, plugin))
    if (trustBefore.isVerified && !plugin.isVerified) {
      message += '\n(התוסף כבר אינו מסומן כמאומת: הגרסה החדשה תאומת רק אחרי בדיקה של צוות אוצריא.)'
    }

    await plugin.save()
    await deletePendingPluginDir(plugin._id.toString()).catch(() => {})
    // עריכה ישירה (ללא pendingApproval) משנה את הנתונים החיים → רענון אינדקס החיפוש
    invalidatePluginSearchIndex()
    revalidateNow(CACHE_TAGS.PLUGINS_PUBLIC)

    // אם הוחלף קובץ חדש שלא תאם לעיצוב — מציינים בהודעת ההצלחה שהתגית לא נוספה.
    if (designCompliantFromFile === false) {
      message += `\n(התגית "${OTZARIA_DESIGN_TAG}" לא נוספה — העיצוב אינו תואם להנחיות.)`
    }

    if (pendingApproval) {
      try {
        await sendPluginUploadNotification({
          submissionType: plugin.submissionType || 'new',
          pluginName: nextPluginData.name,
          version: nextPluginData.version,
          author: nextPluginData.author,
          uploadedBy: session.user.name || session.user.email,
          uploaderEmail: session.user.email,
          shortDescription: nextPluginData.shortDescription,
          changes: plugin.pendingChangeSummary || []
        })
      } catch (emailError) {
        console.error('Failed to send plugin update notification:', emailError)
      }
    }

    // ההודעה החד-פעמית נשלחת לבעל התוסף — הדיווחים מגיעים אליו, גם אם אדמין ערך
    if (plugin.authorId) {
      await sendPluginReportNoticeIfNeeded({ userId: plugin.authorId, usedApiMethods })
    }

    return NextResponse.json({
      success: true,
      pendingApproval,
      message,
      plugin: {
        id: plugin._id.toString(),
        name: plugin.name,
        slug: plugin.slug,
        isApproved: plugin.isApproved,
        ...(convertToService ? { hasService: true } : {})
      },
      ...(convertToService ? { serviceSubmissionUrl: serviceManageUrl(plugin._id.toString()) } : {})
    })
  } catch (error) {
    if (error?.name === 'DocumentNotFoundError' || error?.name === 'VersionError') {
      return bad('מצב התוסף השתנה במהלך העריכה. יש לרענן את הטופס.', 409)
    }
    if (error && error.code === 11000 && error.keyPattern && error.keyPattern.pluginUid) {
      return bad('כבר קיים תוסף אחר עם מזהה (id) זה ב-manifest.json. המזהה חייב להיות ייחודי.')
    }
    console.error('Error updating plugin:', error)
    return bad('Failed to update plugin', 500)
  }
}
