import { readPluginAsset, pluginFileSha256, PLUGIN_FILE_BASENAME } from './pluginStorage.js'

/**
 * טביעת SHA-256 של קובץ התוסף החי. מסמכים ישנים אינם מחזיקים אותה עד ההורדה הראשונה (download/route.js),
 * ולכן אימות ("תוסף מאומת") היה נכשל עד שמישהו מוריד. כאן היא מחושבת מהקובץ השמור ונשמרת אידמפוטנטית:
 * התנאי pluginFileSha256:null (וגרסה/fileUpdatedAt) מונע דריסה של קובץ שהוחלף בינתיים.
 * @param {{ _id: any, version?: string, pluginFileSha256?: string|null, pluginFileExt?: string, fileUpdatedAt?: Date|null }} plugin lean
 * @param {{ updateOne: Function }} PluginModel
 * @returns {Promise<string|null>} null כשאין קובץ, או שהמסמך השתנה בינתיים
 */
export async function ensureCurrentFileSha256(plugin, PluginModel) {
  if (plugin.pluginFileSha256) return plugin.pluginFileSha256
  let buf
  try {
    buf = await readPluginAsset(String(plugin._id), `${PLUGIN_FILE_BASENAME}${plugin.pluginFileExt || '.otzplugin'}`)
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
  const sha256 = pluginFileSha256(buf)
  const res = await PluginModel.updateOne(
    {
      _id: plugin._id, version: plugin.version, pluginFileSha256: null,
      ...(plugin.fileUpdatedAt ? { fileUpdatedAt: plugin.fileUpdatedAt } : {}),
    },
    { $set: { pluginFileSha256: sha256 } }
  )
  return res?.modifiedCount ? sha256 : null
}
