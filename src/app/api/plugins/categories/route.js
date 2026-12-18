import { NextResponse } from 'next/server'
import dbConnect from '@/lib/db'
import PluginCategory from '@/models/PluginCategory'
import { fetchPublicPluginsByIds, orderByIds, formatCategorySummary } from '@/lib/pluginStore'
import { badRequest, serverError } from '@/lib/apiResponse'
import { readPluginSectionParam, invalidPluginSectionMessage, isInPluginSection } from '@/lib/pluginSections'

// GET /api/plugins/categories?section= — רשימת הקטגוריות הגלויות עם מונה תוספים ציבוריים
// (עם section — מונה תוספי המדור בלבד)
export async function GET(request) {
  try {
    const { section, invalid } = readPluginSectionParam(new URL(request.url).searchParams)
    if (invalid) return badRequest(invalidPluginSectionMessage())

    await dbConnect()

    const categories = await PluginCategory.find({ isVisible: true })
      .sort({ order: 1 })
      .lean()

    const pluginsById = await fetchPublicPluginsByIds(
      categories.flatMap((category) => category.pluginIds || [])
    )

    return NextResponse.json(
      categories.map((category) =>
        formatCategorySummary(
          category,
          orderByIds(category.pluginIds || [], pluginsById).filter((plugin) => isInPluginSection(plugin, section)).length
        )
      ),
      { headers: { 'Cache-Control': 'public, max-age=60, stale-while-revalidate=300' } }
    )
  } catch (error) {
    console.error('Error fetching plugin categories:', error)
    return serverError('Failed to fetch categories')
  }
}
