//! גרסה ניידת (Windows ו-Linux): כשליד קובץ התוכנה יש תיקייה בשם `OtzariaEditorData`, כל
//! הנתונים של ה-webview (העותקים המקומיים, הטיוטות, ה-Service Worker וה-cookies) נשמרים בה,
//! ולא בתיקיית הנתונים של המשתמש במחשב. כך מעתיקים את תיקיית התוכנה (למשל לדיסק-און-קי)
//! וכל העבודה עוברת איתה. בלי התיקייה — התנהגות הגרסה המותקנת, בלי שינוי.
//!
//! ב-Linux "קובץ התוכנה" הוא קובץ ה-AppImage (משתנה הסביבה APPIMAGE), ולא קובץ ההפעלה
//! שבתוך מערכת הקבצים הזמנית שלו. ב-macOS אין דרך ציבורית לשמור את נתוני WKWebView בנתיב
//! שרירותי, ולכן אין שם גרסה ניידת.
//!
//! הגרסה הניידת המלאה ל-Windows כוללת גם את רכיב התצוגה (WebView2 Fixed Version) בתיקייה
//! `WebView2Runtime` ליד קובץ התוכנה. כך היא עובדת גם במחשב בלי WebView2, ובאותה גרסה
//! בכל מחשב — פתיחת נתונים בגרסה ישנה יותר של WebView2 עלולה למחוק אותם (ראו README).

use std::path::{Path, PathBuf};

/// התיקייה ליד קובץ התוכנה שמפעילה את הגרסה הניידת ומחזיקה את כל הנתונים
pub const DATA_DIR_NAME: &str = "OtzariaEditorData";
/// נתוני ה-webview, בתת-תיקייה (כדי שקובץ ההסבר וקובץ הגרסה יישארו גלויים בראש התיקייה)
const WEBVIEW_DIR_NAME: &str = "webview";
/// הגרסה הגבוהה ביותר של WebView2 שפתחה את הנתונים (ראו `is_downgrade`)
#[cfg(windows)]
const RUNTIME_VERSION_FILE: &str = "webview2-version.txt";
/// רכיב התצוגה המצורף בגרסה הניידת המלאה (WebView2 Fixed Version)
#[cfg(windows)]
pub const RUNTIME_DIR_NAME: &str = "WebView2Runtime";

#[cfg(any(windows, target_os = "linux"))]
const DIALOG_TITLE: &str = "עורך הספרים של אוצריא";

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

/// הגרסה הראשית של רכיב התצוגה ("159.0.4402.78" או "159.0.4402.78 beta" ← 159)
pub fn major_version(version: &str) -> Option<u32> {
    version.trim().split(['.', ' ']).next()?.parse().ok()
}

/// האם פתיחת הנתונים ברכיב הנוכחי היא שנמוך לגרסה ראשית ישנה יותר. מבני האחסון (IndexedDB,
/// localStorage, cookies) משתנים בין גרסאות ראשיות של Chromium, וגרסה ישנה שפוגשת מבנה חדש
/// ממנה מוחקת אותו (Microsoft: "Downgrade can cause corruption ... User data loss").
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

/// שגיאה שעוצרת את ההפעלה: הודעה למשתמש (או לבדיקה העצמית) ויציאה
pub struct Fatal {
    pub code: &'static str,
    pub message: String,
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
    let exe = std::env::current_exe().map_err(|error| Fatal {
        code: "exe-path",
        message: format!("לא ניתן לאתר את קובץ התוכנה.\n\nפרטים: {error}"),
    })?;
    let appimage = std::env::var_os("APPIMAGE");
    let Some(home) = app_home(&exe, appimage.as_deref()) else { return Ok(None) };
    let data_dir = home.join(DATA_DIR_NAME);
    if !cfg!(any(windows, target_os = "linux")) || !data_dir.is_dir() {
        return Ok(None);
    }
    let portable = Portable { data_dir };
    ensure_writable(&portable.webview_dir()).map_err(|error| Fatal {
        code: "data-dir-not-writable",
        message: format!(
            "לא ניתן לשמור נתונים בתיקייה:\n{}\n\n\
             הגרסה הניידת שומרת את כל הנתונים בתיקייה הזו, ליד קובץ התוכנה. ייתכן שהכונן מוגן \
             מפני כתיבה (דיסק-און-קי נעול, תקליטור) או שאין הרשאת כתיבה לתיקייה.\n\n\
             העבירו את תיקיית התוכנה כולה למקום שאפשר לכתוב בו, או שחררו את הנעילה, ונסו שוב.\n\n\
             התוכנה לא תשמור את הנתונים במקום אחר, כדי שלא תחשבו בטעות שהם נמצאים עם התוכנה.\n\n\
             פרטים: {error}",
            portable.data_dir.display()
        ),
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

/// רכיב התצוגה המצורף (גרסה ניידת מלאה), אם יש — ליד קובץ התוכנה, גם בלי תיקיית נתונים.
/// מחזיר את התיקייה, אם קיימת. תיקייה פגומה (חילוץ חלקי) לא נופלת בשקט לרכיב המותקן:
/// `webview2_version` תדווח עליה.
#[cfg(windows)]
pub fn use_bundled_runtime() -> Option<PathBuf> {
    let dir = std::env::current_exe().ok()?.parent()?.join(RUNTIME_DIR_NAME);
    if !dir.is_dir() {
        return None;
    }
    // Windows 10 ו-Fixed Version 120 ומעלה: תהליך התצוגה רץ ב-App Container וצריך הרשאת קריאה
    // לתיקיית הרכיב (תיעוד WebView2 "Distribute your app": icacls ... /grant *S-1-15-2-2 ו-*S-1-15-2-1).
    // בכונן FAT32/exFAT אין הרשאות בכלל והפקודה נכשלת בלי נזק. ב-Windows 11 אין צורך, ולא מזיק.
    grant_app_container_access(&dir);
    // כמו webviewInstallMode=fixedRuntime של Tauri: המשתנה חייב להיות מוגדר לפני יצירת ה-runtime
    // SAFETY: עדיין לא רצים תהליכונים אחרים
    unsafe { std::env::set_var("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER", &dir) };
    Some(dir)
}

#[cfg(windows)]
fn grant_app_container_access(dir: &Path) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let icacls = std::env::var_os("SystemRoot")
        .map(|root| PathBuf::from(root).join("System32").join("icacls.exe"))
        .unwrap_or_else(|| PathBuf::from("icacls.exe"));
    let _ = std::process::Command::new(icacls)
        .arg(dir)
        .args(["/grant", "*S-1-15-2-2:(OI)(CI)(RX)", "/grant", "*S-1-15-2-1:(OI)(CI)(RX)", "/Q"])
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .status();
}

/// הגרסה של WebView2 שתשמש (המצורפת, אם יש, או המותקנת). בלי רכיב — שגיאה ברורה,
/// במקום קריסה שקטה ביצירת החלון.
#[cfg(windows)]
pub fn webview2_version(bundled: Option<&Path>) -> Result<String, Fatal> {
    use webview2_com::Microsoft::Web::WebView2::Win32::GetAvailableCoreWebView2BrowserVersionString;
    use windows_core::{PCWSTR, PWSTR};
    let mut version = PWSTR::null();
    let result = unsafe { GetAvailableCoreWebView2BrowserVersionString(PCWSTR::null(), &mut version) };
    let version = if version.is_null() { String::new() } else { webview2_com::take_pwstr(version) };
    let details = match result {
        Ok(()) if !version.is_empty() => return Ok(version),
        Ok(()) => "לא נמצאה גרסה".to_string(),
        Err(error) => error.to_string(),
    };
    let message = match bundled {
        Some(dir) => format!(
            "רכיב התצוגה שמצורף לתוכנה פגום או חסר:\n{}\n\n\
             חלצו מחדש את כל קובץ ה-zip של הגרסה הניידת המלאה (בלי לדלג על קבצים), והעבירו את התיקייה \
             OtzariaEditorData הקיימת אל התיקייה החדשה.\n\n\
             פרטים: {details}",
            dir.display()
        ),
        None => format!(
            "רכיב התצוגה Microsoft Edge WebView2 אינו מותקן במחשב הזה, והתוכנה צריכה אותו כדי לפעול.\n\n\
             אפשר:\n\
             • להשתמש בגרסה הניידת המלאה (הקובץ שמסתיים ב-portable-full.zip), שכוללת את הרכיב ואינה צריכה התקנה;\n\
             • או להתקין את \"WebView2 Runtime\" מאתר Microsoft.\n\n\
             פרטים: {details}"
        ),
    };
    Err(Fatal { code: "webview2-missing", message })
}

/// מונע פתיחה של נתונים ניידים ברכיב ישן מזה שכבר פתח אותם (ראו `is_downgrade`), ורושם את
/// הגרסה הנוכחית אם היא החדשה ביותר עד כה.
#[cfg(windows)]
pub fn guard_runtime_version(portable: &Portable, current: &str) -> Result<(), Fatal> {
    let file = portable.data_dir.join(RUNTIME_VERSION_FILE);
    let recorded = std::fs::read_to_string(&file).ok();
    let recorded = recorded.as_deref().map(str::trim).filter(|value| !value.is_empty());
    if is_downgrade(recorded, current) {
        return Err(Fatal {
            code: "webview2-downgrade",
            message: format!(
                "הנתונים בתיקייה הזו כבר נפתחו בגרסה חדשה יותר של רכיב התצוגה (WebView2) מזו שבמחשב הזה.\n\
                 הגרסה שפתחה אותם: {recorded}\n\
                 הגרסה במחשב הזה: {current}\n\n\
                 גרסה ישנה יותר עלולה למחוק את העותקים המקומיים ואת הטיוטות שלא סונכרנו, ולכן התוכנה \
                 לא תפתח אותם כאן.\n\n\
                 מה עושים: פותחים את התוכנה שוב במחשב שבו היא עבדה ומסנכרנים את הטיוטות. לעבודה במחשבים \
                 שונים מומלצת הגרסה הניידת המלאה (portable-full.zip), שכוללת רכיב תצוגה משלה ועובדת \
                 באותה גרסה בכל מחשב.",
                recorded = recorded.unwrap_or_default(),
            ),
        });
    }
    // רושמים רק גרסה ראשית חדשה יותר (או ראשונה) — שנמוך כבר נעצר למעלה
    if recorded.and_then(major_version) != major_version(current) {
        let _ = std::fs::write(&file, current.trim());
    }
    Ok(())
}

/// הודעת שגיאה מקומית (לפני שיש חלון). בבדיקה העצמית — לקובץ התוצאה, בלי חלון שחוסם את ה-CI.
pub fn report_fatal(fatal: &Fatal, self_test: Option<&Path>) -> ! {
    eprintln!("{}: {}", fatal.code, fatal.message);
    if let Some(path) = self_test {
        let result = serde_json::json!({ "kind": "fatal", "code": fatal.code, "message": fatal.message });
        let _ = std::fs::write(path, serde_json::to_vec_pretty(&result).unwrap_or_default());
    } else {
        show_error(&fatal.message);
    }
    std::process::exit(1);
}

#[cfg(windows)]
fn show_error(message: &str) {
    use windows::Win32::UI::WindowsAndMessaging::{
        MessageBoxW, MB_ICONERROR, MB_OK, MB_RIGHT, MB_RTLREADING, MB_SETFOREGROUND,
    };
    use windows_core::HSTRING;
    unsafe {
        MessageBoxW(
            None,
            &HSTRING::from(message),
            &HSTRING::from(DIALOG_TITLE),
            MB_OK | MB_ICONERROR | MB_RTLREADING | MB_RIGHT | MB_SETFOREGROUND,
        );
    }
}

#[cfg(target_os = "linux")]
fn show_error(message: &str) {
    use gtk::prelude::*;
    if gtk::init().is_err() {
        return;
    }
    let dialog = gtk::MessageDialog::new(
        None::<&gtk::Window>,
        gtk::DialogFlags::MODAL,
        gtk::MessageType::Error,
        gtk::ButtonsType::Close,
        message,
    );
    dialog.set_title(DIALOG_TITLE);
    dialog.run();
    dialog.close();
}

#[cfg(not(any(windows, target_os = "linux")))]
fn show_error(_message: &str) {}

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
    fn major_version_parses_webview2_versions() {
        assert_eq!(major_version("159.0.4402.78"), Some(159));
        assert_eq!(major_version("160.0.4450.0 beta"), Some(160));
        assert_eq!(major_version(" 98.0.1108.50\n"), Some(98));
        assert_eq!(major_version(""), None);
        assert_eq!(major_version("garbage"), None);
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
