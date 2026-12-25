// טיפוסים משותפים לדפי חנות התוספים (ראו docs/PLUGIN_STORE_REDESIGN_PLAN.md סעיף 7.0)

// הפניה מינימלית לקטגוריה (כפי שמצורפת לתוסף ע"י ה-API)
export interface CategoryRef {
  slug: string
  name: string
}

// הפורמט הציבורי של תוסף (כפי שמוחזר מ-/api/plugins ודומיו)
export interface Plugin {
  id: string
  name: string
  shortDescription: string
  description: string
  version: string
  status: 'stable' | 'beta' | 'experimental'
  author: string
  updatedAt: string
  originalDate?: string
  // מועד השינוי האחרון של קובץ התוסף בפועל (לא אישורים/עריכות מטא-דאטה)
  fileUpdatedAt?: string
  // מועד הפרסום הראשון (ISO) — למיון "החדשים ביותר"; null כשאין תאריך ידוע
  publishedAt?: string | null
  compatibleWith: string
  tags: string[]
  image: string
  screenshots: string[]
  downloadUrl: string
  supportsDirectInstall: boolean
  homepage: string
  isPinned?: boolean
  downloadCount?: number
  // דירוגים: הממוצע האמיתי, מספר המדרגים, כמה מהם בעלי התקנה מאומתת,
  // והתפלגות 1★..5★ (אינדקס 0 = כוכב אחד). הציון המוחלק שלפיו ממוינת החנות
  // אינו נחשף ב-API.
  ratingAvg?: number
  ratingCount?: number
  ratingVerifiedCount?: number
  ratingBreakdown?: number[]
  // מצורף רק בנתיבים שמחשבים קטגוריות (דף תוסף, חיפוש)
  categories?: CategoryRef[]
  // תוסף שפועל מול שירות מקומי — ההורדה דרך "אפשרויות הורדה" (מתקין / תוסף)
  hasService?: boolean
  requiresNetwork?: boolean
  worksOffline?: boolean
  // מדור החנות וסימני האמון (src/lib/pluginSections.js) — תמיד בוליאניים ב-API
  isVerified?: boolean
  aiTorahContent?: boolean
  hasServiceSubmission?: boolean
}

// השדות שכרטיס תוסף מציג — מה שדפי החנות מעבירים לרכיבי הלקוח (ולא את
// הייצוג המלא), ראו src/lib/pluginCardData.js. description נכלל רק בדף
// "כל התוספים", שהחיפוש המקומי שלו מחפש גם בתיאור המלא.
export type PluginCardData = Pick<
  Plugin,
  | 'id'
  | 'name'
  | 'shortDescription'
  | 'version'
  | 'status'
  | 'image'
  | 'downloadUrl'
  | 'supportsDirectInstall'
  | 'tags'
  | 'downloadCount'
  | 'ratingAvg'
  | 'ratingCount'
  | 'fileUpdatedAt'
  | 'publishedAt'
  | 'originalDate'
  | 'updatedAt'
  | 'hasService'
  | 'requiresNetwork'
  | 'worksOffline'
  | 'isVerified'
  | 'aiTorahContent'
> & { description?: string }

// תקציר קטגוריה (כפי שמוחזר מ-/api/plugins/categories ומ-store-home)
export interface PluginCategorySummary {
  id: string
  slug: string
  name: string
  description: string
  icon: string
  pluginCount: number
}

// תוצאת חיפוש — תוסף + נתוני דירוג (מ-/api/plugins/search)
export interface PluginSearchResult extends Plugin {
  score: number
  matchedFields: string[]
  categories: CategoryRef[]
}
