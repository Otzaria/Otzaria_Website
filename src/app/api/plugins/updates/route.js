import { NextResponse } from 'next/server'
import dbConnect from '@/lib/db'
import Plugin from '@/models/Plugin'
import { checkRateLimit } from '@/lib/rate-limit'
import { getClientIp } from '@/lib/client-ip'
import { PUBLIC_PLUGIN_FILTER } from '@/lib/pluginStore'
import { APP_VERSION_PARAM, isValidAppVersion } from '@/lib/pluginCompatibility'
import { parseUpdateRequestList, resolvePluginUpdates, MAX_UPDATE_REQUESTS } from '@/lib/pluginUpdates'
import { PLUGIN_MARK_SELECT, withPluginMarks } from '@/lib/pluginSections'
import { pluginArtifactTrustToken } from '@/lib/pluginTrustToken'

// GET /api/plugins/updates?appVersion=0.9.97&plugins=<uid>@<installedVer>,...
//   → בדיקת עדכונים ב-batch עבור אפליקציית אוצריא: לכל תוסף מותקן (מזוהה לפי
//     pluginUid מה-manifest) האם קיימת גרסה תואמת חדשה יותר, וקישור הורדה
//     מוצמד-גרסה. uid שאינו בחנות (או מוסתר/מושהה) מושמט מהתשובה בשקט.
//     רשומה שהוחלפה בתוסף אחר (Plugin.supersededBy) — מקבלת בנוסף supersededBy: { id, uid, name, storeUrl }.
//
// נתיב ציבורי שאפליקציות קוראות לו מחזורית — מוגבל-קצב ועד 100 תוספים לבקשה.
export async function GET(request) {
  try {
    const ip = getClientIp(request)
    if (!checkRateLimit(ip, 'plugin-updates', 30, 'minute')) {
      return NextResponse.json({ error: 'Too many update checks. Try again later.' }, { status: 429 })
    }

    const { searchParams } = new URL(request.url)
    const appVersion = (searchParams.get(APP_VERSION_PARAM) || '').trim()
    if (!isValidAppVersion(appVersion)) {
      return NextResponse.json(
        { error: `Invalid or missing ${APP_VERSION_PARAM} - expected a version like 0.9.94` },
        { status: 400 }
      )
    }

    const { requests } = parseUpdateRequestList(searchParams.get('plugins'))
    if (!requests) {
      return NextResponse.json(
        { error: `Invalid plugins parameter - expected up to ${MAX_UPDATE_REQUESTS} entries of <uid>@<installedVersion>` },
        { status: 400 }
      )
    }

    await dbConnect()
    const plugins = await Plugin.find({
      pluginUid: { $in: requests.map((r) => r.uid) },
      ...PUBLIC_PLUGIN_FILTER
    })
      .select('pluginUid version status compatibleWith maxAppVersion requiresNetwork worksOffline pluginFileExt pluginFileSize pluginFileSha256 versions updatedAt hasService isApproved serviceState.lastRegularVersion serviceState.currentPluginReview supersededBy')
      .lean()
      // שדות הסימנים — ל-withPluginMarks שלמטה
      .select(PLUGIN_MARK_SELECT)

    // רשומות שהוחלפו בתוסף אחר (uid חדש) — פרטי המחליף הציבורי מצורפים לתשובה (supersededBy)
    const successorIds = [...new Set(plugins.filter((p) => p.supersededBy).map((p) => String(p.supersededBy)))]
    const successors = successorIds.length === 0
      ? new Map()
      : new Map((await Plugin.find({ _id: { $in: successorIds }, ...PUBLIC_PLUGIN_FILTER, supersededBy: null }).select('name pluginUid').lean())
        .map((doc) => [String(doc._id), doc]))

    const updates = resolvePluginUpdates(plugins, requests, appVersion, successors)
    return NextResponse.json(
      // כל רשומה (גם hasUpdate:false) נושאת trustToken של הגרסה המותקנת, ו-hasUpdate גם targetTrustToken
      // של הגרסה המוצעת (src/lib/pluginSections.js, pluginTrustToken.js). isVerified/aiTorahContent — לתצוגה.
      { appVersion, updates: withPluginMarks(updates, plugins, requests, pluginArtifactTrustToken) },
      // TTL קצר: פשרה מכוונת — השהיית תוסף עלולה להתעכב עד כדי כך בהעלמות מהתשובה
      { headers: { 'Cache-Control': 'public, max-age=20, stale-while-revalidate=60' } }
    )
  } catch (error) {
    console.error('Error checking plugin updates:', error)
    return NextResponse.json({ error: 'Failed to check plugin updates' }, { status: 500 })
  }
}
