// הטקסטים של חלון ההורדה של עורך הספרים לשולחן העבודה — נתונים בלבד, בלי React.

export const PLATFORM_LABELS = {
  windows: { name: 'Windows', icon: 'desktop_windows' },
  macos: { name: 'Mac', icon: 'laptop_mac' },
  linux: { name: 'Linux', icon: 'computer' },
}

const FORMAT_TITLES = {
  exe: 'קובץ התקנה',
  dmg: 'קובץ התקנה',
  deb: 'קובץ התקנה (deb)',
  appimage: 'קובץ הפעלה (AppImage)',
  zip: 'גרסה ניידת',
}

const FORMAT_NOTES = {
  deb: 'ל-Ubuntu, ל-Debian ולהפצות שמבוססות עליהן',
  appimage: 'לכל ההפצות, בלי התקנה',
}

/** כותרת ותיאור לקובץ אחד. ARM מצוין רק בקבצים שמיועדים לו — רוב המשתמשים לא צריכים לדעת מה זה */
export function describeFile(file) {
  const notes = [
    file.arch === 'arm64' && 'למחשב עם מעבד ARM (למשל Snapdragon)',
    FORMAT_NOTES[file.format],
  ].filter(Boolean)
  return {
    title: `${FORMAT_TITLES[file.format]} ל-${PLATFORM_LABELS[file.platform].name}`,
    notes: notes.length ? notes : ['מתאים לרוב המחשבים'],
  }
}

const INSTALL_STEP = {
  windows: 'פותחים את הקובץ שירד ומשלימים את ההתקנה. אם מופיעה אזהרה של Windows, לוחצים על "מידע נוסף" ואז על "הפעל בכל זאת".',
  macos: 'פותחים את הקובץ שירד וגוררים את התוכנה לתיקיית היישומים. בפתיחה הראשונה מאשרים אותה: הגדרות המערכת ← פרטיות ואבטחה ← "פתח בכל זאת".',
  linux: 'פותחים את הקובץ שירד ומתקינים. לקובץ AppImage נותנים הרשאת הפעלה במאפייני הקובץ, ואז פותחים אותו.',
}

const EXTRACT_STEP = {
  windows: 'לוחצים על הקובץ שירד בלחצן הימני של העכבר ובוחרים "חלץ הכל". נוצרת תיקייה בשם OtzariaBookEditor.',
  linux: 'מחלצים את הקובץ שירד. נוצרת תיקייה בשם OtzariaBookEditor.',
}

const PORTABLE_WARNING = {
  windows: ' אם מופיעה אזהרה של Windows, לוחצים על "מידע נוסף" ואז על "הפעל בכל זאת".',
}

/** מה עושים אחרי ההורדה, צעד אחרי צעד */
export function stepsFor(platform, usage) {
  if (usage === 'portable') {
    return [
      EXTRACT_STEP[platform],
      `במחשב שמחובר לאינטרנט פותחים את otzaria-book-editor שבתיקייה, מתחברים לחשבון ולוחצים על "הכנת כל העמודים".${PORTABLE_WARNING[platform] ?? ''}`,
      `סוגרים את התוכנה ומעתיקים את כל התיקייה לדיסק-און-קי. עכשיו אפשר לערוך ממנה בכל מחשב ${PLATFORM_LABELS[platform].name}, גם בלי אינטרנט.`,
      'כשחוזרים למחשב מחובר, פותחים את התוכנה ומתחברים שוב לחשבון. השינויים נשלחים לאתר מעצמם.',
    ]
  }
  return [
    INSTALL_STEP[platform],
    'כשיש אינטרנט, פותחים את התוכנה, מתחברים לחשבון ולוחצים על "הכנת כל העמודים". העמודים שתפסתם נשמרים במחשב.',
    'עורכים גם בלי אינטרנט. כשהחיבור חוזר והתוכנה פתוחה, השינויים נשלחים לאתר מעצמם.',
  ]
}
