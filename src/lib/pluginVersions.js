// Uploads/storage are supplied by the live installation, not bundled build assets.
import path from 'path'
import { artifactForVersion, isArtifactVerified } from './pluginVerifiedArtifacts.js'
import { pluginArtifactTrustToken } from './pluginTrustToken.js'
import { promises as fs } from 'fs'
import { resolveWorksOffline } from './pluginNetwork.js'
import {
  getPluginDir,
  ensureVersionDir,
  PLUGIN_FILE_BASENAME
} from './pluginStorage'

// מעביר את הגרסה החיה הנוכחית להיסטוריה (versions[]) לפני שהיא נדרסת בגרסה חדשה.
// יש לקרוא *לפני* שהקובץ החי מוחלף ו*לפני* ששדות התוסף עודכנו — נשען על הערכים
// הנוכחיים של plugin. מעתיק את קובץ ה-otzplugin החי לתיקיית הגרסה ודוחף רשומת מטא-דאטה.
// מחזיר את הרשומה שנשמרה. זורק שגיאה אם אין קובץ חי/גרסה לשמר — הקוראים מסתמכים
// על כך שארכוב מוצלח שקול לשימור הגרסה הקודמת, ולכן כשל חוסם את הדריסה/האישור.
export async function archiveCurrentVersion(plugin) {
  const pluginId = plugin._id.toString()
  const version = (plugin.version || '').toString().trim()
  if (!version) {
    throw new Error('Cannot archive plugin version: missing current version')
  }

  const fileExt = plugin.pluginFileExt || '.otzplugin'
  const liveFile = path.join(/*turbopackIgnore: true*/ getPluginDir(pluginId), `${PLUGIN_FILE_BASENAME}${fileExt}`)

  try {
    await fs.access(liveFile)
  } catch {
    // אין קובץ חי לתוסף שאמור להיות פעיל — מצב נתונים שגוי. עדיף לזרוק ולחסום
    // את העדכון מאשר "להצליח" בשקט ולדרוס גרסה ללא שימורה בהיסטוריה.
    throw new Error(`Cannot archive plugin version ${version}: live plugin file not found`)
  }

  const versionDir = await ensureVersionDir(pluginId, version)
  const dest = path.join(/*turbopackIgnore: true*/ versionDir, `${PLUGIN_FILE_BASENAME}${fileExt}`)
  await fs.copyFile(liveFile, dest)

  const entry = {
    version,
    pluginFileName: plugin.pluginFileName || '',
    pluginFileExt: fileExt,
    pluginFileSize: plugin.pluginFileSize || 0,
    pluginFileSha256: plugin.pluginFileSha256 || null,
    status: plugin.status,
    compatibleWith: plugin.compatibleWith || '',
    maxAppVersion: plugin.maxAppVersion || null,
    requiresNetwork: plugin.requiresNetwork === true,
    worksOffline: resolveWorksOffline(plugin.requiresNetwork, plugin.worksOffline),
    shortDescription: plugin.shortDescription || '',
    description: plugin.description || '',
    archivedAt: new Date()
  }

  // החלפת רשומה קיימת לאותה גרסה (הגנה — בדרך כלל לא קיימת) ודחיפת החדשה.
  plugin.versions = (plugin.versions || []).filter((v) => v.version !== version)
  plugin.versions.push(entry)
  return entry
}

// בונה ייצוג ציבורי לגרסה ארכיונית, על בסיס הייצוג הציבורי של התוסף החי.
// משכפל את המידע הויזואלי (תמונה/צילומי מסך) מהגרסה הנוכחית, ודורס את שדות
// המטא-דאטה בערכי הגרסה הארכיונית. קישורי ההורדה/הדף נושאים את סיומת @version.
export function formatVersionForPublic(livePublic, plugin, versionEntry) {
  const pluginId = plugin._id.toString()
  const ref = `${pluginId}@${versionEntry.version}`
  return {
    ...livePublic,
    version: versionEntry.version,
    isVerified: isArtifactVerified(plugin, artifactForVersion(plugin, versionEntry.version)),
    trustToken: pluginArtifactTrustToken(plugin, versionEntry.version),
    status: versionEntry.status || livePublic.status,
    compatibleWith: versionEntry.compatibleWith || livePublic.compatibleWith,
    maxAppVersion: versionEntry.maxAppVersion || null,
    requiresNetwork: versionEntry.requiresNetwork === true,
    worksOffline: resolveWorksOffline(versionEntry.requiresNetwork, versionEntry.worksOffline),
    shortDescription: versionEntry.shortDescription || livePublic.shortDescription,
    description: versionEntry.description || livePublic.description,
    pluginFileSize: versionEntry.pluginFileSize || 0,
    sha256: versionEntry.pluginFileSha256 || null,
    updatedAt: versionEntry.archivedAt
      ? new Date(versionEntry.archivedAt).toISOString().split('T')[0]
      : livePublic.updatedAt,
    downloadUrl: `/api/plugins/${ref}/download`,
    supportsDirectInstall: (versionEntry.pluginFileExt || '').toLowerCase() === '.otzplugin',
    isHistoricalVersion: true,
    latestVersion: plugin.version
  }
}
