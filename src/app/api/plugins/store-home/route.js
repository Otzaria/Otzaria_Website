import { NextResponse } from 'next/server'
import dbConnect from '@/lib/db'
import Plugin from '@/models/Plugin'
import PluginCategory from '@/models/PluginCategory'
import { getStoreSettings } from '@/models/StoreSettings'
import { formatPluginForPublic } from '@/lib/pluginSubmission'
import {
  getListedPluginFilter,
  fetchPublicPluginsByIds,
  orderByIds,
  orderCategoryPlugins,
  formatCategorySummary
} from '@/lib/pluginStore'
import {
  readAppVersionParam,
  invalidAppVersionMessage,
  hasCompatibleVersion,
  resolveForAppVersion
} from '@/lib/pluginCompatibility'
import {
  readPluginSectionParam,
  invalidPluginSectionMessage,
  isInPluginSection,
  pluginSectionFilter
} from '@/lib/pluginSections'

// GET /api/plugins/store-home?appVersion= — כל דף הבית של החנות בקריאה אחת:
// טקסטים + תוספים נבחרים + קטגוריות (עם שורת תוספים לקטגוריות דף-הבית).
//
// עם appVersion: כל תוסף מוחזר בגרסה התואמת הגבוהה ביותר, ותוספים שאין להם אף
// גרסה תואמת מושמטים — גם מהמונים (pluginCount, totalPublicPlugins), אחרת
// המספרים בחנות היו מבטיחים תוספים שלא ניתן להתקין.
//
// ?section=verified|independent — דף הבית של מדור אחד: הנבחרים, שורות הקטגוריות והמונים
// כוללים רק את תוספי המדור. בלי הפרמטר — כל התוספים, כמו קודם.
export async function GET(request) {
  try {
    await dbConnect()

    const { searchParams } = new URL(request.url)
    const { appVersion, invalid } = readAppVersionParam(searchParams)
    if (invalid) {
      return NextResponse.json({ error: invalidAppVersionMessage() }, { status: 400 })
    }
    const { section, invalid: invalidSection } = readPluginSectionParam(searchParams)
    if (invalidSection) {
      return NextResponse.json({ error: invalidPluginSectionMessage() }, { status: 400 })
    }

    const [settings, categories, totalPublicPlugins] = await Promise.all([
      getStoreSettings(),
      PluginCategory.find({ isVisible: true }).sort({ order: 1 }).lean(),
      countPublicPlugins(appVersion, section)
    ])

    // שאילפת תוספים אחת מרוכזת: נבחרים + כל המשובצים בקטגוריות
    // (נדרשים כולם כדי ש-pluginCount ו-homeLimit ייספרו על ציבוריים בלבד)
    const neededIds = [
      ...settings.featuredPluginIds,
      ...categories.flatMap((category) => category.pluginIds || [])
    ]
    const pluginsById = await fetchPublicPluginsByIds(neededIds)

    // סינון המדור והתאימות מתבצע על המסמכים, לפני חיתוך homeLimit וספירת pluginCount
    const visible = (plugins) => plugins.filter((plugin) =>
      isInPluginSection(plugin, section, appVersion) && (!appVersion || hasCompatibleVersion(plugin, appVersion)))

    // התוספים הנבחרים נשארים בסדר הידני של המנהל — זו בחירה עריכותית ולא
    // פופולריות, ולכן הדירוגים אינם ממיינים אותה.
    const featured = visible(orderByIds(settings.featuredPluginIds, pluginsById))
      .map((plugin) => resolveForAppVersion(formatPluginForPublic(plugin, { isFeatured: true }), appVersion))

    const categoriesPayload = categories.map((category) => {
      // שורת דף-הבית מציגה את ראש הקטגוריה — ולכן באותו מיון בדיוק כמו דף הקטגוריה
      const publicPlugins = visible(orderCategoryPlugins(category, pluginsById))
      return {
        ...formatCategorySummary(category, publicPlugins.length),
        showOnHome: category.showOnHome === true,
        plugins: category.showOnHome
          ? publicPlugins
            .slice(0, category.homeLimit || 6)
            .map((plugin) => resolveForAppVersion(formatPluginForPublic(plugin), appVersion))
          : []
      }
    })

    return NextResponse.json(
      {
        settings: {
          homeTitle: settings.homeTitle || '',
          homeSubtitle: settings.homeSubtitle || ''
        },
        featured,
        categories: categoriesPayload,
        totalPublicPlugins
      },
      // TTL קצר: פשרה מכוונת בין עומס-שרת ל"תוסף שהושהה/חזר ממשיך להיות מוצג לא-מעודכן" לזמן קצר
      { headers: { 'Cache-Control': 'public, max-age=30, stale-while-revalidate=120' } }
    )
  } catch (error) {
    console.error('Error fetching store home:', error)
    return NextResponse.json({ error: 'Failed to fetch store home' }, { status: 500 })
  }
}

// מספר התוספים הציבוריים. ללא appVersion — ספירה ישירה ב-DB. עם appVersion אין
// דרך לנסח את התאימות כשאילתה (הטווח נבדק על כל רשומת גרסה בנפרד), ולכן נשלפים
// שדות התאימות בלבד — בלי התיאורים שבתוך versions — והספירה מתבצעת בזיכרון.
async function countPublicPlugins(appVersion, section) {
  const filter = { ...await getListedPluginFilter(), ...pluginSectionFilter(appVersion ? null : section) }
  if (!appVersion) return Plugin.countDocuments(filter)

  const docs = await Plugin.find(filter)
    .select('version compatibleWith maxAppVersion hasService isApproved serviceState.lastRegularVersion serviceState.currentPluginReview pluginFileSha256 verifiedArtifacts versions.version versions.pluginFileSha256 versions.compatibleWith versions.maxAppVersion')
    .lean()
  return docs.filter((doc) => hasCompatibleVersion(doc, appVersion) && isInPluginSection(doc, section, appVersion)).length
}
