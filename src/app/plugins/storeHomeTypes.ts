// טיפוסי הנתונים של דף הבית של חנות התוספים — משותפים בין ה-Server Component
// (src/app/plugins/page.tsx, ששולף אותם מה-DB) לבין ה-Client Component
// (PluginsStoreHomeClient.tsx, שמציג אותם). זהה במבנה לתשובת /api/plugins/store-home,
// פרט לתוספים עצמם: רק שדות הכרטיס (PluginCardData, ראו src/lib/pluginCardData.js).
// לכל מדור (src/lib/pluginSections.js) — דף בית משלו, כמו תשובת store-home עם ?section=.

import type { PluginCardData, PluginCategorySummary } from '@/components/plugins/types'
import type { StoreSection } from '@/components/plugins/sections/useStoreSection'

export interface StoreHomeCategory extends PluginCategorySummary {
  showOnHome: boolean
  plugins: PluginCardData[]
}

export interface StoreHomeSectionData {
  featured: PluginCardData[]
  categories: StoreHomeCategory[]
  totalPublicPlugins: number
}

export interface StoreHomeData {
  settings: { homeTitle: string; homeSubtitle: string }
  sections: Record<StoreSection, StoreHomeSectionData>
}
