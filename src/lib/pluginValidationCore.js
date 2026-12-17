import otzariaValidator from 'otzaria-plugin-validator'
import { extractZipFiles, readPluginZipDirectory, parsePluginManifest } from './pluginArchive.js'

// node_modules מקומי אינו מתעדכן כש-package-lock.json משתנה. התקנה ישנה
// (למשל 1.14, שבה main הוא ה-Action עצמו ואינו מייצא דבר)
// נכשלה עד כה ב-TypeError סתום בשימוש הראשון. הבדיקה זולה ובלי I/O, ונכשלת רק
// כשייצוא שהחנות צורכת באמת חסר — כשהחבילה תקינה אין לה שום השפעה.
export function assertPluginValidatorExports(validator, names) {
  const missing = names.filter(name => validator?.[name] === undefined)
  if (missing.length === 0) return
  throw new Error(
    `otzaria-plugin-validator המותקן אינו תואם: חסרים הייצואים ${missing.join(', ')}. ` +
    'כנראה התקנה ישנה מהגרסה הנעולה ב-package-lock.json. ' +
    'לתיקון: npm ci — ולהשוואת הגרסאות: npm run check:plugin-validator. ' +
    '(Installed otzaria-plugin-validator is stale or incompatible; run `npm ci`.)'
  )
}

assertPluginValidatorExports(otzariaValidator, [
  'buildManifest', 'validateManifestFields', 'validateStartupWhenConditions',
  'analyzeApiUsage', 'checkDesignCompliance', 'isCodeLikeFile', 'isStyleLikeFile',
  'validateNetwork', 'analyzePlatforms', 'stripCommentsForScan',
])

const {
  buildManifest, validateManifestFields, validateStartupWhenConditions,
  analyzeApiUsage, checkDesignCompliance, isCodeLikeFile, isStyleLikeFile,
  validateNetwork, analyzePlatforms, stripCommentsForScan,
} = otzariaValidator

// כללי המניפסט שהחנות חוסמת עליהם. שאר הכללים ב-MANIFEST_RULES (id, version,
// stability, databaseSources, toolTab.iconName) נאכפים ב-CI של התוסף ובאריזה
// באוצריא — הרחבתם לחנות היא החלטת מדיניות, לא רפקטור.
const STORE_MANIFEST_RULES = [
  'schemaVersion',
  'name',
  'description',
  'toolTabTitle',
  'permissions',
  'platforms',
]

// --- Public entry point ------------------------------------------------------

/**
 * Validate a plugin archive (.otzplugin ZIP) against the official Otzaria SDK spec.
 *
 * שלוש רמות ממצא:
 *   errors    — פוסל.
 *   warnings  — פוסל גם הוא (מדיניות החנות: לא מאחסנים תוסף שאינו תואם ל-SDK).
 *   advisories — מידע והמלצות שאינם פוסלים: הרשאות בסיס או הסקה סטטית של
 *                זמינות לפי פלטפורמה, שאינה מוכיחה תקלה בזמן ריצה.
 *
 * @param {Buffer} buffer - the plugin file as Buffer
 * @returns {{errors: string[], warnings: string[], advisories: string[], platforms: object|null, spec: {source: string, fetchedAt: string}}}
 */
export function validatePluginArchiveCore(buffer, spec) {
  const errors = []
  const warnings = []
  const advisories = []

  const bail = () => ({
    errors,
    warnings,
    advisories,
    platforms: null,
    design: { compliant: false, violations: [] },
    spec: { source: spec.source, fetchedAt: spec.fetchedAt }
  })

  let files
  let directory
  try {
    directory = readPluginZipDirectory(buffer)
    files = extractZipFiles(buffer, (name) => (
      name === 'manifest.json' || isCodeLikeFile(name) || isStyleLikeFile(name)
    ), directory)
  } catch (err) {
    errors.push(`לא ניתן לקרוא את קובץ ה-ZIP של התוסף: ${err.message}`)
    return bail()
  }

  // ---- Manifest ----
  const manifestBuf = files.get('manifest.json')
  if (!manifestBuf) {
    errors.push('manifest.json לא נמצא בקובץ התוסף')
    return bail()
  }
  let manifest
  try {
    // עורכים בווינדוז שומרים לעיתים JSON עם BOM (U+FEFF) בתחילת הקובץ. JSON.parse לא יודע להתמודד.
    manifest = parsePluginManifest(manifestBuf)
  } catch (err) {
    errors.push(`manifest.json אינו JSON תקין: ${err.message}`)
    return bail()
  }

  // מניפסט שהחנות בודקת שדה-שדה, ולכן lenient: שדה חסר לא מפיל את כל הקריאה.
  const normalized = buildManifest(manifest, { lenient: true })
  const declaredSet = new Set(normalized.permissions)

  // צורת השדה permissions — כלל מקומי לחנות, לפני שהמפרט נכנס לתמונה.
  if (manifest.permissions !== undefined && !Array.isArray(manifest.permissions)) {
    errors.push('השדה permissions ב-manifest חייב להיות מערך של מחרוזות')
  }
  if (Array.isArray(manifest.permissions)) {
    for (const perm of manifest.permissions) {
      if (typeof perm !== 'string') {
        errors.push(`הרשאה לא תקינה ב-manifest (לא מחרוזת): ${JSON.stringify(perm)}`)
      }
    }
  }

  errors.push(...validateManifestFields({
    manifest: normalized,
    validPermissions: spec.permissions,
    methodPermissions: spec.methodPermissions,
    rules: STORE_MANIFEST_RULES,
  }))

  // כללי היעדים וההרשאות משותפים ל-CI ולאפליקציה. מדיניות החנות נשמרת:
  // גם warnings חוסמים פרסום, לרבות allowlist חסרה או לא תקינה.
  validateNetwork({ manifest: normalized, declared: declaredSet, errors, warnings })

  // Existence checks use ZIP metadata, never a second inflation of every asset.
  const entrypoint = (manifest.entrypoint || '').toString()
  const hasFile = (name) => directory.entries.has(name) && !name.endsWith('/')
  if (entrypoint && !hasFile(entrypoint)) {
    errors.push(`Entrypoint שצוין ב-manifest ("${entrypoint}") לא נמצא בקובץ התוסף`)
  }
  const backgroundEntrypoint = (manifest.contributes?.background?.entrypoint || '').toString()
  if (backgroundEntrypoint && !hasFile(backgroundEntrypoint)) {
    errors.push(`קובץ הרקע שצוין ב-manifest ("${backgroundEntrypoint}") לא נמצא בקובץ התוסף`)
  }

  // ---- contributes.startup: תנאי when ----
  errors.push(...validateStartupWhenConditions(manifest))

  // ---- Code scan + cross-checks ----
  // הממצאים חוזרים מקובצים לפי סוג וללא חומרה, והחנות היא שקובעת אותה: הצהרה
  // על הרשאת בסיס היא advisory ולא warning, כי נתיבי ההעלאה והעריכה פוסלים על
  // כל אזהרה — וכאזהרה היא חסמה כל עדכון של כל תוסף שמצהיר הרשאת בסיס.
  const usage = analyzeApiUsage({ manifest: normalized, files, spec })
  for (const finding of usage.unknownMethods) warnings.push(finding.message)
  for (const finding of usage.unknownEvents) warnings.push(finding.message)
  for (const finding of usage.missingPermissions) warnings.push(finding.message)
  for (const finding of usage.baselinePermissions) advisories.push(finding.message)
  for (const finding of usage.permissionVersionErrors) errors.push(finding.message)
  for (const finding of usage.methodVersionErrors) errors.push(finding.message)
  for (const finding of usage.missingEventPermissions) warnings.push(finding.message)

  // זו הסקה סטטית של זמינות API, שאינה בודקת זרימת קוד או חלופות. היא אינה
  // בסיס לחסימה או לסינון בחנות; רק הצהרת platforms מפורשת מתארת כוונת תמיכה.
  const platforms = analyzePlatforms({
    manifest: normalized, files, apiUsage: usage.apiUsage, stripComments: stripCommentsForScan,
  })
  for (const finding of platforms.mismatches) advisories.push(finding.message)
  if (platforms.suggestion) advisories.push(platforms.suggestion.message)
  for (const finding of platforms.notes) advisories.push(finding.message)

  // ---- Design compliance ----
  let design = { compliant: false, violations: [] }
  try {
    design = checkDesignCompliance(files)
  } catch (designErr) {
    console.warn('[pluginValidation] design compliance scan failed:', designErr?.message)
  }

  return {
    errors,
    warnings,
    advisories,
    platforms,
    design,
    usedApiMethods: [...usage.apiUsage.keys()],
    spec: { source: spec.source, fetchedAt: spec.fetchedAt }
  }
}
