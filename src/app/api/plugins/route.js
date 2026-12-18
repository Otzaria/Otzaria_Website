import { NextResponse } from 'next/server'
import dbConnect from '@/lib/db'
import Plugin from '@/models/Plugin'
import { getStoreSettings } from '@/models/StoreSettings'
import { formatPluginForPublic } from '@/lib/pluginSubmission'
import { getListedPluginFilter } from '@/lib/pluginStore'
import { compareByRating } from '@/lib/pluginRating'
import { readPluginSectionParam, invalidPluginSectionMessage, pluginSectionFilter, isInPluginSection } from '@/lib/pluginSections'
import {
  readAppVersionParam,
  invalidAppVersionMessage,
  resolveListForAppVersion
} from '@/lib/pluginCompatibility'

// GET - קבלת כל התוספים המאושרים, עם סינון אופציונלי.
// סדר: "התוספים הנבחרים" (StoreSettings.featuredPluginIds, בסדר האצירה) ראשונים,
// אחריהם השאר מהחדש לישן. הנבחרים מסומנים isPinned:true — שם השדה נשמר
// לתאימות לאחור עם תוסף החנות שבתוך אוצריא וצרכנים חיצוניים.
//
// ?sort=rating — במקום "מהחדש לישן", השאר ממוינים לפי ציון הדירוג (הנבחרים
// נשארים ראשונים בכל מקרה). ברירת המחדל לא שונתה בכוונה: הסדר הכרונולוגי הוא
// חוזה קיים מול תוסף החנות שבתוך אוצריא וצרכנים חיצוניים.
//
// ?appVersion=0.9.94 — כל תוסף מוחזר בגרסה הגבוהה ביותר התואמת לגרסת אוצריא הזו
// (לא בהכרח האחרונה), ותוספים שאין להם אף גרסה תואמת מושמטים. כך צרכן שמציג
// את הרשימה ומתקין מ-downloadUrl מקבל תמיד משהו שיעבוד אצלו.
//
// ?section=verified|independent — רק "תוספים" (isVerified) או רק "הרחבות".
// בלי הפרמטר — כל התוספים, כמו קודם (גרסאות ישנות של תוסף החנות). ראו src/lib/pluginSections.js.
export async function GET(request) {
  try {
    await dbConnect()

    const { searchParams } = new URL(request.url)
    const tag = searchParams.get('tag')
    const status = searchParams.get('status')
    const search = searchParams.get('search')
    const { appVersion, invalid } = readAppVersionParam(searchParams)
    if (invalid) {
      return NextResponse.json({ error: invalidAppVersionMessage() }, { status: 400 })
    }
    const { section, invalid: invalidSection } = readPluginSectionParam(searchParams)
    if (invalidSection) {
      return NextResponse.json({ error: invalidPluginSectionMessage() }, { status: 400 })
    }

    const query = { ...await getListedPluginFilter() }
    if (tag && tag !== 'all') query.tags = tag
    if (status && status !== 'all') query.status = status
    if (search) query.$text = { $search: search }
    if (!appVersion) Object.assign(query, pluginSectionFilter(section))

    const [plugins, settings] = await Promise.all([
      Plugin.find(query)
        .sort({ createdAt: -1 })
        .select('-__v -pendingUpdate -pendingChangeSummary')
        .lean(),
      getStoreSettings()
    ])

    // מיון נבחרים-ראשונים: מיפוי מזהה→מיקום ברשימת הנבחרים, יציב עבור השאר
    const featuredRank = new Map(
      settings.featuredPluginIds.map((id, index) => [id.toString(), index])
    )
    const byRating = searchParams.get('sort') === 'rating'
    plugins.sort((a, b) => {
      const rankA = featuredRank.get(a._id.toString()) ?? Infinity
      const rankB = featuredRank.get(b._id.toString()) ?? Infinity
      if (rankA !== rankB) return rankA - rankB
      if (byRating) return compareByRating(a, b)
      return new Date(b.createdAt) - new Date(a.createdAt)
    })

    return NextResponse.json(
      resolveListForAppVersion(
        plugins.filter((plugin) => isInPluginSection(plugin, section, appVersion)).map((plugin) =>
          formatPluginForPublic(plugin, { isFeatured: featuredRank.has(plugin._id.toString()) })
        ),
        appVersion
      ),
      { headers: { 'Cache-Control': 'public, max-age=30, stale-while-revalidate=120' } }
    )
  } catch (error) {
    console.error('Error fetching plugins:', error)
    return NextResponse.json({ error: 'Failed to fetch plugins' }, { status: 500 })
  }
}
