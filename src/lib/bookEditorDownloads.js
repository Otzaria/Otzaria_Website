// קובצי ההורדה של עורך הספרים לשולחן העבודה (התוכנה לעריכת עמודים בלי אינטרנט) — לוגיקה טהורה.
// הקבצים מתפרסמים ב-Releases של המאגר הזה, בתגיות desktop-vX.Y.Z (desktop-editor.yml).

import { detectOs, detectPlatform } from './detectOs.js'

/** המערכות שהתוכנה זמינה להן, לפי סדר ההצגה */
export const BOOK_EDITOR_PLATFORMS = ['windows', 'macos', 'linux']

/** דף הגרסאות — כשאי אפשר לטעון את רשימת הקבצים */
export const BOOK_EDITOR_RELEASES_PAGE = 'https://github.com/Otzaria/Otzaria_Website/releases'

const RELEASE_TAG = /^desktop-v(\d+\.\d+\.\d+)$/
const ASSET_NAME = /^otzaria-book-editor-[\d.]+-(win|mac|linux)-(x64|arm64|universal)(-portable\.zip|\.exe|\.dmg|\.deb|\.AppImage)$/
const PLATFORM_BY_KEY = { win: 'windows', mac: 'macos', linux: 'linux' }

/** הגרסה הראשונה (החדשה ביותר) של התוכנה ברשימת ה-Releases, או null */
export function pickBookEditorRelease(releases) {
  return releases.find((release) => release && !release.draft && !release.prerelease && RELEASE_TAG.test(release.tag_name)) ?? null
}

/** desktop-v1.1.0 → 1.1.0 */
export function bookEditorVersion(tagName) {
  return RELEASE_TAG.exec(tagName)?.[1] ?? null
}

/**
 * הקבצים של גרסה אחת. קובץ בשם לא מוכר מושמט.
 * usage: 'installed' — להתקנה במחשב; 'portable' — גרסה ניידת.
 */
export function parseBookEditorAssets(assets) {
  return assets.flatMap((asset) => {
    if (typeof asset?.browser_download_url !== 'string' || !asset.browser_download_url.startsWith('https://')) return []
    if (asset.state && asset.state !== 'uploaded') return []
    const match = ASSET_NAME.exec(asset.name)
    if (!match) return []
    const [, platform, arch, suffix] = match
    const portable = suffix === '-portable.zip'
    return [{
      platform: PLATFORM_BY_KEY[platform],
      usage: portable ? 'portable' : 'installed',
      arch,
      format: portable ? 'zip' : suffix.slice(1).toLowerCase(),
      url: asset.browser_download_url,
      size: asset.size,
    }]
  })
}

// הארכיטקטורה המבוקשת (או קובץ אוניברסלי) קודמת לחלופות, ו-deb קודם ל-AppImage.
const rank = (file, arch) => (file.arch === arch || file.arch === 'universal' ? 0 : 2) + (file.format === 'appimage' ? 1 : 0)

/** הקבצים שמתאימים לבחירה; הראשון הוא ההורדה הראשית. */
export function selectBookEditorFiles(files, platform, usage, arch = 'x64') {
  return files
    .filter((file) => file.platform === platform && file.usage === usage)
    .sort((a, b) => rank(a, arch) - rank(b, arch))
}

/** זיהוי רק כשהדפדפן מדווח במפורש על ARM של 64 סיביות. */
export function isArm64EditorDevice({ userAgent = '', platform = '' } = {}) {
  return /\b(?:arm64|aarch64)\b/i.test(platform) || /\b(?:arm64|aarch64)\b/i.test(userAgent)
}

/** המחשב של המבקר. platform הוא null כשהוא לא זוהה, או כשזה טלפון / טאבלט (גם iPad שמתחזה ל-Mac) */
export function detectEditorDevice(nav) {
  if (detectOs(nav) === 'mobile') return { platform: null, mobile: true }
  const platform = detectPlatform(nav)
  return { platform: BOOK_EDITOR_PLATFORMS.includes(platform) ? platform : null, mobile: false }
}
