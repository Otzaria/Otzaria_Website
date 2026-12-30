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
  return releases.find((release) => !release.draft && !release.prerelease && RELEASE_TAG.test(release.tag_name)) ?? null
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

// הקובץ שמתאים לרוב המחשבים ראשון: x64 (או אוניברסלי) לפני ARM, וב-Linux — deb לפני AppImage
const rank = (file) => (file.arch === 'arm64' ? 2 : 0) + (file.format === 'appimage' ? 1 : 0)

/** הקבצים שמתאימים לבחירה; הראשון הוא ההורדה הראשית. ריק — אין קובץ כזה (גרסה ניידת ל-macOS) */
export function selectBookEditorFiles(files, platform, usage) {
  return files
    .filter((file) => file.platform === platform && file.usage === usage)
    .sort((a, b) => rank(a) - rank(b))
}

/** המחשב של המבקר. platform הוא null כשהוא לא זוהה, או כשזה טלפון / טאבלט (גם iPad שמתחזה ל-Mac) */
export function detectEditorDevice(nav) {
  if (detectOs(nav) === 'mobile') return { platform: null, mobile: true }
  const platform = detectPlatform(nav)
  return { platform: BOOK_EDITOR_PLATFORMS.includes(platform) ? platform : null, mobile: false }
}
