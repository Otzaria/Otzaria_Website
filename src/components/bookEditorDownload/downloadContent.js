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
  appimage: 'להפצות שתומכות ב-AppImage, בלי התקנה',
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
  windows: 'פותחים את קובץ ההתקנה שהורד מ-GitHub ומשלימים את ההתקנה.',
  macos: 'פותחים את הקובץ שירד וגוררים את התוכנה לתיקיית היישומים. בפתיחה הראשונה מאשרים אותה: הגדרות המערכת ← פרטיות ואבטחה ← "פתח בכל זאת".',
  linux: 'פותחים את הקובץ שירד ומתקינים. לקובץ AppImage נותנים הרשאת הפעלה במאפייני הקובץ, ואז פותחים אותו.',
}

const EXTRACT_STEP = {
  windows: 'לוחצים על הקובץ שירד בלחצן הימני של העכבר ובוחרים "חלץ הכל". נוצרת תיקייה בשם OtzariaBookEditor.',
  linux: 'מחלצים את הקובץ שירד. בתיקייה OtzariaBookEditor מוודאים שבמאפייני קובץ ה-AppImage מותר להפעיל אותו.',
}

const PORTABLE_APP = {
  windows: 'otzaria-book-editor.exe',
  linux: 'otzaria-book-editor.AppImage',
}

const WINDOWS_REQUIREMENT = 'ב-Windows נדרש Microsoft Edge WebView2 111 ומעלה. אם צריך לעדכן במחשב בלי אינטרנט, מורידים מראש את Evergreen Standalone Installer ממיקרוסופט.'

/** מה עושים אחרי ההורדה, צעד אחרי צעד */
export function stepsFor(platform, usage) {
  if (usage === 'portable') {
    return [
      EXTRACT_STEP[platform],
      `במחשב מחובר מפעילים את ${PORTABLE_APP[platform]}, מתחברים ולוחצים על "הכנת כל העמודים".`,
      'סוגרים את התוכנה, מחכים לסיום הסגירה ומעתיקים את כל התיקייה, כולל OtzariaEditorData, לדיסק-און-קי. שני המחשבים צריכים להתאים למערכת ולסוג המעבד של הקובץ.',
      'אחרי העריכה סוגרים את התוכנה, מחזירים את התיקייה למחשב מחובר ומתחברים שוב. השינויים נשלחים לאתר.',
      ...(platform === 'windows' ? [WINDOWS_REQUIREMENT] : []),
    ]
  }
  return [
    INSTALL_STEP[platform],
    'כשיש אינטרנט, פותחים את התוכנה, מתחברים לחשבון ולוחצים על "הכנת כל העמודים". העמודים שתפסתם נשמרים במחשב.',
    'עורכים גם בלי אינטרנט. כשהחיבור חוזר והתוכנה פתוחה, השינויים נשלחים לאתר מעצמם.',
    ...(platform === 'windows' ? [WINDOWS_REQUIREMENT] : []),
  ]
}
