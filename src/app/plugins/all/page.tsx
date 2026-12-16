// דף "כל התוספים" — הרשימה השטוחה המלאה עם סינון מקומי (חיפוש/סטטוס/תגית).
// זהו בפועל דף החנות הקודם בהעברה (ראו docs/PLUGIN_STORE_REDESIGN_PLAN.md סעיף 7.2).
//
// Server Component: הרשימה המלאה נשלפת ישירות מה-DB (אותה לוגיקה בדיוק כמו
// /api/plugins, ראו src/app/api/plugins/route.js, בלי פרמטרי query — כמו
// שדף זה קרא לו עד כה: fetch בלי tag/status/search/appVersion) בזמן הרינדור.
// הסינון עצמו (חיפוש/סטטוס/תגית) נשאר לגמרי בצד הלקוח (AllPluginsClient),
// כולל שימור המצב ב-URL.
//
// מטמון: כמו plugins/page.tsx — Data Cache עם תגית PLUGINS_PUBLIC + חלון
// גיבוי קצר, וביטול מיידי (revalidateTag) מכל route שמשנה תוסף. ראו
// src/lib/cacheTags.js להסבר המלא (כולל למה downloadCount לא מקבל תגית).
import { unstable_cache as nextCache } from 'next/cache'
import dbConnect from '@/lib/db'
import PluginModel from '@/models/Plugin'
import { getStoreSettings } from '@/models/StoreSettings'
import { formatPluginForPublic } from '@/lib/pluginSubmission'
import { toPluginCardData } from '@/lib/pluginCardData'
import { getListedPluginFilter } from '@/lib/pluginStore'
import { CACHE_TAGS, REVALIDATE_SECONDS } from '@/lib/cacheTags'
import AllPluginsClient from './AllPluginsClient'
import type { PluginCardData } from '@/components/plugins/types'

// ליטרל מספרי בכוונה (לא REVALIDATE_SECONDS.PLUGINS_PUBLIC) — ה-segment config
// של Next נחלץ ע"י ניתוח AST סטטי שלא תומך ב-property access על אובייקט מיובא;
// לעדכן ידנית יחד עם REVALIDATE_SECONDS.PLUGINS_PUBLIC (ראו plugins/page.tsx).
export const revalidate = 600

async function loadAllPluginsUncached(): Promise<PluginCardData[]> {
  await dbConnect()

  const [plugins, settings] = await Promise.all([
    PluginModel.find(await getListedPluginFilter())
      .sort({ createdAt: -1 })
      .select('-__v -pendingUpdate -pendingChangeSummary')
      .lean(),
    getStoreSettings()
  ])

  // מיון נבחרים-ראשונים: מיפוי מזהה→מיקום ברשימת הנבחרים, יציב עבור השאר
  const featuredRank = new Map(
    settings.featuredPluginIds.map((id: { toString(): string }, index: number) => [id.toString(), index])
  )
  plugins.sort((a, b) => {
    const rankA = featuredRank.get(a._id.toString()) ?? Infinity
    const rankB = featuredRank.get(b._id.toString()) ?? Infinity
    if (rankA !== rankB) return (rankA as number) - (rankB as number)
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  })

  // רק שדות הכרטיס + התיאור המלא (שהחיפוש המקומי מחפש בו) — ראו src/lib/pluginCardData.js
  return plugins.map((plugin) =>
    toPluginCardData(
      formatPluginForPublic(plugin, { isFeatured: featuredRank.has(plugin._id.toString()) }),
      { includeDescription: true }
    ) as PluginCardData
  )
}

const loadAllPlugins = nextCache(loadAllPluginsUncached, ['plugins-all'], {
  tags: [CACHE_TAGS.PLUGINS_PUBLIC, CACHE_TAGS.STORE_SETTINGS],
  revalidate: REVALIDATE_SECONDS.PLUGINS_PUBLIC
})

export const metadata = {
  title: 'כל התוספים | חנות התוספים של אוצריא',
  description: 'רשימת כל התוספים לתוכנת אוצריא, עם חיפוש וסינון לפי תגית וסטטוס.',
}

export default async function AllPluginsPage() {
  let plugins: PluginCardData[] = []
  try {
    plugins = await loadAllPlugins()
  } catch (error) {
    console.error('Error loading plugins:', error)
  }

  return <AllPluginsClient plugins={plugins} />
}
