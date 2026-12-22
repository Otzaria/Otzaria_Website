//! גרסה ניידת (Windows ו-Linux): כשליד קובץ התוכנה יש תיקייה בשם `OtzariaEditorData`, כל
//! הנתונים של ה-webview (העותקים המקומיים, הטיוטות, ה-Service Worker וה-cookies) נשמרים בה,
//! ולא בתיקיית הנתונים של המשתמש במחשב. כך מעתיקים את תיקיית התוכנה (למשל לדיסק-און-קי)
//! וכל העבודה עוברת איתה. בלי התיקייה — התנהגות הגרסה המותקנת, בלי שינוי.
//!
//! ב-Linux "קובץ התוכנה" הוא קובץ ה-AppImage (משתנה הסביבה APPIMAGE), ולא קובץ ההפעלה
//! שבתוך מערכת הקבצים הזמנית שלו. ב-macOS אין דרך ציבורית לשמור את נתוני WKWebView בנתיב
//! שרירותי, ולכן אין שם גרסה ניידת.
//!
//! ב-Windows הגרסה הניידת משתמשת ב-WebView2 שמותקן בכל מחשב, ולכן הגרסה שלו משתנה בין
//! מחשבים — ופתיחת נתונים בגרסה ישנה יותר עלולה למחוק אותם (ראו `is_downgrade` ו-README).

use std::path::{Path, PathBuf};

use crate::fatal::Fatal;
#[cfg(any(windows, test))]
use crate::webview2::major_version;

/// התיקייה ליד קובץ התוכנה שמפעילה את הגרסה הניידת ומחזיקה את כל הנתונים
pub const DATA_DIR_NAME: &str = "OtzariaEditorData";
/// נתוני ה-webview, בתת-תיקייה (כדי שקובץ ההסבר וקובץ הגרסה יישארו גלויים בראש התיקייה)
const WEBVIEW_DIR_NAME: &str = "webview";
/// הגרסה הגבוהה ביותר של WebView2 שפתחה את הנתונים (ראו `is_downgrade`)
#[cfg(windows)]
const RUNTIME_VERSION_FILE: &str = "webview2-version.txt";

/// התיקייה שבה נמצא "קובץ התוכנה" שהמשתמש מעתיק: ה-AppImage ב-Linux, קובץ ההפעלה בשאר.
pub fn app_home(exe: &Path, appimage: Option<&std::ffi::OsStr>) -> Option<PathBuf> {
    let file = match appimage.filter(|value| !value.is_empty()) {
        Some(appimage) if cfg!(target_os = "linux") => PathBuf::from(appimage),
        _ => exe.to_path_buf(),
    };
    file.parent().map(Path::to_path_buf)
}

/// סיומת יציבה למזהה האפליקציה, לפי מיקום תיקיית הנתונים: עותק נייד ועותק מותקן (או שני
/// עותקים ניידים במקומות שונים) רצים במקביל, כל אחד עם הנתונים שלו; שתי הפעלות של אותו
/// עותק נייד — לא (המופע השני מעביר את המיקוד לראשון). FNV-1a, כדי שלא תשתנה בין גרסאות Rust.
pub fn instance_suffix(data_dir: &Path) -> String {
    let text = data_dir.to_string_lossy();
    // ב-Windows שמות קבצים אינם תלויי רישיות
    let text = if cfg!(windows) { text.to_lowercase() } else { text.into_owned() };
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in text.as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("portable-{hash:016x}")
}

/// האם פתיחת הנתונים ברכיב הנוכחי היא שנמוך לגרסה ראשית ישנה יותר. מבני האחסון (IndexedDB,
/// localStorage, cookies) משתנים בין גרסאות ראשיות של Chromium, וגרסה ישנה שפוגשת מבנה חדש
/// ממנה מוחקת אותו (Microsoft: "Downgrade can cause corruption ... User data loss").
#[cfg(any(windows, test))]
pub fn is_downgrade(recorded: Option<&str>, current: &str) -> bool {
    match (recorded.and_then(major_version), major_version(current)) {
        (Some(recorded), Some(current)) => current < recorded,
        _ => false,
    }
}

/// מצב הגרסה הניידת אחרי ההכנה
pub struct Portable {
    /// תיקיית הנתונים (OtzariaEditorData) ליד קובץ התוכנה
    pub data_dir: PathBuf,
}

impl Portable {
    /// תיקיית הנתונים של ה-webview (WebviewWindowBuilder::data_directory)
    pub fn webview_dir(&self) -> PathBuf {
        self.data_dir.join(WEBVIEW_DIR_NAME)
    }
}

/// מוודא שאפשר לכתוב בתיקייה: יוצר אותה, כותב קובץ בדיקה ומוחק אותו
fn ensure_writable(dir: &Path) -> std::io::Result<()> {
    use std::io::Write;
    std::fs::create_dir_all(dir)?;
    let probe = dir.join(format!(".write-test-{}", std::process::id()));
    let result = std::fs::File::create(&probe).and_then(|mut file| {
        file.write_all(b"ok")?;
        file.sync_all()
    });
    let _ = std::fs::remove_file(&probe);
    result
}

/// מזהה את הגרסה הניידת ומכין אותה, לפני שנוצר ה-webview הראשון. `Ok(None)` — גרסה מותקנת.
/// כשהתיקייה קיימת אבל אי אפשר לכתוב בה — שגיאה, ולעולם לא נפילה בשקט לתיקיית המשתמש
/// (המשתמש היה בטוח שהנתונים נמצאים עם התוכנה, והם לא).
pub fn prepare() -> Result<Option<Portable>, Fatal> {
    let exe = std::env::current_exe()
        .map_err(|error| Fatal::new("exe-path", format!("לא ניתן לאתר את קובץ התוכנה.\n\nפרטים: {error}")))?;
    let appimage = std::env::var_os("APPIMAGE");
    let Some(home) = app_home(&exe, appimage.as_deref()) else { return Ok(None) };
    let data_dir = home.join(DATA_DIR_NAME);
    if !cfg!(any(windows, target_os = "linux")) || !data_dir.is_dir() {
        return Ok(None);
    }
    let portable = Portable { data_dir };
    ensure_writable(&portable.webview_dir()).map_err(|error| {
        Fatal::new(
            "data-dir-not-writable",
            format!(
                "לא ניתן לשמור נתונים בתיקייה:\n{}\n\n\
                 הגרסה הניידת שומרת את כל הנתונים בתיקייה הזו, ליד קובץ התוכנה. ייתכן שהכונן מוגן \
                 מפני כתיבה (דיסק-און-קי נעול, תקליטור) או שאין הרשאת כתיבה לתיקייה.\n\n\
                 העבירו את תיקיית התוכנה כולה למקום שאפשר לכתוב בו, או שחררו את הנעילה, ונסו שוב.\n\n\
                 התוכנה לא תשמור את הנתונים במקום אחר, כדי שלא תחשבו בטעות שהם נמצאים עם התוכנה.\n\n\
                 פרטים: {error}",
                portable.data_dir.display()
            ),
        )
    })?;
    // משתנה סביבה שמפנה את נתוני WebView2 למקום אחר גובר על התיקייה שהאפליקציה מעבירה
    // (תיעוד CreateCoreWebView2EnvironmentWithOptions) — בגרסה הניידת מתעלמים ממנו. (גם ערך
    // UserDataFolder במדיניות הרישום, לשם קובץ התוכנה הזה בדיוק, גובר; רק מנהל מערכת מגדיר כזה.)
    #[cfg(windows)]
    // SAFETY: עדיין לא רצים תהליכונים אחרים (לפני יצירת ה-runtime של Tauri)
    unsafe {
        std::env::remove_var("WEBVIEW2_USER_DATA_FOLDER");
    }
    Ok(Some(portable))
}

/// מונע פתיחה של נתונים ניידים ברכיב ישן מזה שכבר פתח אותם (ראו `is_downgrade`), ורושם את
/// הגרסה הנוכחית אם היא החדשה ביותר עד כה.
#[cfg(windows)]
pub fn guard_runtime_version(portable: &Portable, current: &str) -> Result<(), Fatal> {
    let file = portable.data_dir.join(RUNTIME_VERSION_FILE);
    let recorded = std::fs::read_to_string(&file).ok();
    let recorded = recorded.as_deref().map(str::trim).filter(|value| !value.is_empty());
    if is_downgrade(recorded, current) {
        return Err(Fatal::new(
            "webview2-downgrade",
            format!(
                "הנתונים בתיקייה הזו כבר נפתחו בגרסה חדשה יותר של רכיב התצוגה (WebView2) מזו שבמחשב הזה.\n\
                 הגרסה שפתחה אותם: {recorded}\n\
                 הגרסה במחשב הזה: {current}\n\n\
                 גרסה ישנה יותר עלולה למחוק את העותקים המקומיים ואת הטיוטות שלא סונכרנו, ולכן התוכנה \
                 לא תפתח אותם כאן.\n\n\
                 מה עושים: פותחים את התוכנה שוב במחשב שבו היא עבדה ומסנכרנים את הטיוטות.",
                recorded = recorded.unwrap_or_default(),
            ),
        ));
    }
    // רושמים רק גרסה ראשית חדשה יותר (או ראשונה) — שנמוך כבר נעצר למעלה
    if recorded.and_then(major_version) != major_version(current) {
        let _ = std::fs::write(&file, current.trim());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ffi::OsStr;

    #[test]
    fn app_home_is_the_folder_of_the_file_the_user_copies() {
        let exe = Path::new("/tmp/.mount_abc/usr/bin/otzaria-book-editor");
        let appimage = OsStr::new("/media/usb/Otzaria.AppImage");
        let expected = if cfg!(target_os = "linux") { "/media/usb" } else { "/tmp/.mount_abc/usr/bin" };
        assert_eq!(app_home(exe, Some(appimage)).unwrap(), PathBuf::from(expected));
        assert_eq!(app_home(exe, None).unwrap(), PathBuf::from("/tmp/.mount_abc/usr/bin"));
        assert_eq!(app_home(exe, Some(OsStr::new(""))).unwrap(), PathBuf::from("/tmp/.mount_abc/usr/bin"));
    }

    #[test]
    fn instance_suffix_is_stable_and_per_folder() {
        let a = instance_suffix(Path::new("E:\\Otzaria\\OtzariaEditorData"));
        assert_eq!(a, instance_suffix(Path::new("E:\\Otzaria\\OtzariaEditorData")));
        assert_ne!(a, instance_suffix(Path::new("F:\\Otzaria\\OtzariaEditorData")));
        assert!(a.starts_with("portable-") && a.len() == "portable-".len() + 16);
        // רק תווים שמותרים בשם mutex של Windows ובשם D-Bus
        assert!(a.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'));
        if cfg!(windows) {
            assert_eq!(a, instance_suffix(Path::new("e:\\otzaria\\otzariaeditordata")));
        }
    }

    #[test]
    fn downgrade_is_only_an_older_major_version() {
        assert!(is_downgrade(Some("160.0.1.2"), "159.0.4402.78"));
        assert!(!is_downgrade(Some("159.0.4402.80"), "159.0.4402.78")); // אותה גרסה ראשית
        assert!(!is_downgrade(Some("158.0.4370.61"), "159.0.4402.78")); // שדרוג — מותר
        assert!(!is_downgrade(None, "159.0.4402.78")); // נתונים חדשים
        assert!(!is_downgrade(Some("garbage"), "159.0.4402.78"));
    }

    #[test]
    fn ensure_writable_creates_the_folder_and_leaves_no_probe() {
        let dir = std::env::temp_dir().join(format!("otzaria-portable-test-{}", std::process::id())).join("a").join("b");
        ensure_writable(&dir).unwrap();
        assert!(dir.is_dir());
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
        let _ = std::fs::remove_dir_all(dir.parent().unwrap().parent().unwrap());
    }
}
