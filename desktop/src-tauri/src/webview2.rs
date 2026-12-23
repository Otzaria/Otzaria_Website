//! רכיב התצוגה של Windows (Microsoft Edge WebView2): הגרסה שמותקנת במחשב, הגרסה המינימלית
//! שהתוכנה צריכה, וההודעות שמסבירות איך מתקינים או מעדכנים אותו — גם במחשב שאינו מחובר
//! לרשת, שהוא המצב הנפוץ אצל משתמשי הגרסה הניידת. נבדק בהפעלה, לפני שנוצר חלון, גם בגרסה
//! המותקנת וגם בניידת.

use crate::fatal::Fatal;

/// הגרסה הראשית המינימלית של WebView2 (= גרסת Chromium/Edge שעליה הוא בנוי). הגבוהה מבין:
///
/// - **מה שהאתר דורש: 111.** Next.js 16 (בריפו 16.4.5) מהדר את קוד הדפדפן ליעדי ברירת המחדל
///   `chrome 111, edge 111, firefox 111, safari 16.4` (`node_modules/next/dist/shared/lib/
///   modern-browserslist-target.js`, ובתיעוד `node_modules/next/dist/docs/03-architecture/
///   supported-browsers.md`), ובריפו אין הגדרת `browserslist` שמשנה אותם. בגרסה ישנה יותר
///   התחביר והממשקים שהאתר נשען עליהם לא מובטחים.
/// - **מה שהעריכה בלי רשת צריכה: 92.** Service Worker ‏(40), ‏Cache Storage ‏(43),
///   ‏`navigator.storage.persist()` ‏(55), ‏Web Locks ‏(69), ‏`crypto.randomUUID()` ‏(92) — ראו
///   הרשימה ב-test/self-test.mjs ו-src/lib/offlineBooks. כולם נמוכים מ-111.
/// - **מה שהאפליקציה עצמה קוראת ב-WebView2: 111.** אישור האחסון הקבוע (storage.rs) משתמש
///   ב-`ICoreWebView2Profile4::SetPermissionState`, שנוסף ב-SDK 1.0.1661.34, ש"requires WebView2
///   Runtime 111.0.1661.34 or later" (הערות השחרור של Microsoft). wry 0.58 דורש ללא חלופה את
///   `ICoreWebView2_4` למטפל ההורדות (Runtime 92), והפרופיל (`ICoreWebView2_13`) — Runtime 102.
///
/// הערה: סוג ההרשאה לאחסון קבוע עצמו (`COREWEBVIEW2_PERMISSION_KIND_PERSISTENT_STORAGE`) מתועד
/// רק מ-Runtime 147. בגרסה נמוכה ממנה הכל עובד, ורק `persist()` מחזיר false (כמו בלי האישור):
/// ה-webview עלול לפנות את העמודים שהוכנו כשהמקום בדיסק כמעט נגמר. זו לא סיבה לחסום את התוכנה.
pub const MIN_MAJOR: u32 = 111;

/// דף ההורדות הרשמי של WebView2 (Evergreen Bootstrapper ו-Evergreen Standalone Installer). בלי
/// לוכסן בסוף: בשורה מימין לשמאל לוכסן אחרון מוצג בתחילת הכתובת
pub const DOWNLOAD_PAGE: &str = "https://developer.microsoft.com/microsoft-edge/webview2";

/// הגרסה הראשית של רכיב התצוגה ("159.0.4402.78" או "159.0.4402.78 beta" ← 159)
pub fn major_version(version: &str) -> Option<u32> {
    version.trim().split(['.', ' ']).next()?.parse().ok()
}

/// האם הגרסה ישנה מהמינימום. גרסה שאי אפשר לפענח לא נחסמת (לא חוסמים על פורמט לא צפוי).
pub fn is_too_old(version: &str) -> bool {
    major_version(version).is_some_and(|major| major < MIN_MAJOR)
}

/// הארכיטקטורה שבדף ההורדה, לפי קובץ התוכנה שרץ
fn installer_arch() -> &'static str {
    match std::env::consts::ARCH {
        "aarch64" => "ARM64",
        "x86" => "x86",
        _ => "x64",
    }
}

/// איך מתקינים או מעדכנים את WebView2, במחשב מחובר ובמחשב שאינו מחובר לרשת
pub fn update_instructions() -> String {
    format!(
        "איך מעדכנים או מתקינים את WebView2:\n\
         • במחשב שאינו מחובר לרשת: במחשב מחובר נכנסים לדף ההורדה של Microsoft (הכתובת למטה) \
         ומורידים את \"Evergreen Standalone Installer\" בגרסת {arch}. מעתיקים את הקובץ לדיסק-און-קי \
         ומפעילים אותו במחשב הזה. ההתקנה לא צריכה רשת.\n\
         • במחשב שמחובר לרשת: WebView2 בדרך כלל מתעדכן מעצמו. אם לא — מורידים מאותו דף את \
         \"Evergreen Bootstrapper\" ומפעילים אותו.\n\n\
         דף ההורדה:\n{DOWNLOAD_PAGE}",
        arch = installer_arch(),
    )
}

/// WebView2 לא מותקן (או שאי אפשר לקרוא את הגרסה שלו)
pub fn missing(details: &str) -> Fatal {
    Fatal::webview2(
        "webview2-missing",
        format!(
            "רכיב התצוגה Microsoft Edge WebView2 אינו מותקן במחשב הזה, והתוכנה צריכה אותו כדי לפעול.\n\n\
             {instructions}\n\n\
             פרטים: {details}",
            instructions = update_instructions(),
        ),
    )
}

/// WebView2 מותקן, אבל ישן מהמינימום
pub fn too_old(current: &str) -> Fatal {
    Fatal::webview2(
        "webview2-too-old",
        format!(
            "רכיב התצוגה Microsoft Edge WebView2 שמותקן במחשב הזה ישן מדי לתוכנה.\n\
             הגרסה במחשב הזה: {current}\n\
             הגרסה הנדרשת: {MIN_MAJOR} ומעלה\n\n\
             יש לעדכן את WebView2 לפני השימוש בתוכנה. התוכנה לא נגעה בנתונים שלכם.\n\n\
             {instructions}",
            current = current.trim(),
            instructions = update_instructions(),
        ),
    )
}

/// נתונים ניידים שכבר נפתחו ב-WebView2 חדש יותר (portable::guard_runtime_version). פתיחה בגרסה
/// ראשית ישנה יותר עלולה למחוק אותם, ולכן גם כאן הפתרון הוא לעדכן את WebView2 במחשב הזה.
pub fn downgrade(recorded: &str, current: &str) -> Fatal {
    let required = major_version(recorded).map_or_else(|| recorded.trim().to_string(), |major| major.to_string());
    Fatal::webview2(
        "webview2-downgrade",
        format!(
            "רכיב התצוגה Microsoft Edge WebView2 במחשב הזה ישן יותר מזה שכבר פתח את הנתונים שבתיקייה הזו.\n\
             הגרסה שפתחה אותם: {recorded}\n\
             הגרסה במחשב הזה: {current}\n\n\
             גרסה ישנה יותר עלולה למחוק את העמודים שהוכנו ואת הטיוטות שלא סונכרנו, ולכן התוכנה לא תפתח \
             אותם כאן. יש לעדכן את WebView2 במחשב הזה (לגרסה {required} ומעלה) לפני השימוש בתוכנה. \
             אפשר גם לחזור למחשב שבו התוכנה עבדה ולסנכרן שם את הטיוטות.\n\n\
             {instructions}",
            recorded = recorded.trim(),
            current = current.trim(),
            instructions = update_instructions(),
        ),
    )
}

/// הגרסה של WebView2 שמותקנת במחשב. בלי רכיב — שגיאה ברורה, במקום קריסה שקטה ביצירת החלון.
#[cfg(windows)]
pub fn installed_version() -> Result<String, Fatal> {
    use webview2_com::Microsoft::Web::WebView2::Win32::GetAvailableCoreWebView2BrowserVersionString;
    use windows_core::{PCWSTR, PWSTR};
    let mut version = PWSTR::null();
    let result = unsafe { GetAvailableCoreWebView2BrowserVersionString(PCWSTR::null(), &mut version) };
    let version = if version.is_null() { String::new() } else { webview2_com::take_pwstr(version) };
    match result {
        Ok(()) if !version.is_empty() => Ok(version),
        Ok(()) => Err(missing("לא נמצאה גרסה")),
        Err(error) => Err(missing(&error.to_string())),
    }
}

/// הגרסה שתשמש בהפעלה הזו, אחרי בדיקת המינימום: המותקנת, או (רק בבדיקה העצמית,
/// self_test::webview2_version_override) גרסה מדומה. נקרא בהפעלה, לפני שנוצר חלון.
#[cfg(windows)]
pub fn check(version_override: Option<String>) -> Result<String, Fatal> {
    let version = match version_override {
        Some(version) => version,
        None => installed_version()?,
    };
    if is_too_old(&version) {
        return Err(too_old(&version));
    }
    Ok(version)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn major_version_parses_webview2_versions() {
        assert_eq!(major_version("159.0.4402.78"), Some(159));
        assert_eq!(major_version("160.0.4450.0 beta"), Some(160));
        assert_eq!(major_version(" 98.0.1108.50\n"), Some(98));
        assert_eq!(major_version(""), None);
        assert_eq!(major_version("garbage"), None);
    }

    #[test]
    fn too_old_is_a_major_version_below_the_minimum() {
        assert!(is_too_old("110.0.1587.69"));
        assert!(is_too_old("86.0.616.0"));
        assert!(!is_too_old(&format!("{MIN_MAJOR}.0.1661.34")));
        assert!(!is_too_old("159.0.4402.78"));
        assert!(!is_too_old("160.0.4450.0 beta"));
        // פורמט לא צפוי — לא חוסמים
        assert!(!is_too_old("garbage"));
        assert!(!is_too_old(""));
    }

    #[test]
    fn too_old_message_shows_both_versions_and_how_to_update_offline() {
        let fatal = too_old("110.0.1587.69\n");
        assert_eq!(fatal.code, "webview2-too-old");
        assert!(fatal.webview2_help);
        assert!(fatal.message.contains("הגרסה במחשב הזה: 110.0.1587.69\n"));
        assert!(fatal.message.contains(&format!("הגרסה הנדרשת: {MIN_MAJOR} ומעלה")));
        assert!(fatal.message.contains("יש לעדכן את WebView2 לפני השימוש בתוכנה"));
        assert!(fatal.message.contains("Evergreen Standalone Installer"));
        assert!(fatal.message.contains("דיסק-און-קי"));
        assert!(fatal.message.ends_with(DOWNLOAD_PAGE));
    }

    #[test]
    fn missing_message_explains_how_to_install_and_keeps_the_details() {
        let fatal = missing("0x80070002");
        assert_eq!(fatal.code, "webview2-missing");
        assert!(fatal.webview2_help);
        assert!(fatal.message.contains("אינו מותקן"));
        assert!(fatal.message.contains(&update_instructions()));
        assert!(fatal.message.ends_with("פרטים: 0x80070002"));
    }

    #[test]
    fn downgrade_message_asks_to_update_to_the_version_that_opened_the_data() {
        let fatal = downgrade("160.0.4450.12", "159.0.4402.78");
        assert_eq!(fatal.code, "webview2-downgrade");
        assert!(fatal.webview2_help);
        assert!(fatal.message.contains("הגרסה שפתחה אותם: 160.0.4450.12\n"));
        assert!(fatal.message.contains("הגרסה במחשב הזה: 159.0.4402.78\n"));
        assert!(fatal.message.contains("יש לעדכן את WebView2 במחשב הזה (לגרסה 160 ומעלה) לפני השימוש בתוכנה"));
        assert!(fatal.message.contains(&update_instructions()));
    }

    #[test]
    fn instructions_name_the_installer_for_this_architecture() {
        let instructions = update_instructions();
        let arch = if cfg!(target_arch = "aarch64") { "ARM64" } else if cfg!(target_arch = "x86") { "x86" } else { "x64" };
        assert!(instructions.contains(&format!("\"Evergreen Standalone Installer\" בגרסת {arch}.")));
        assert!(instructions.contains("Evergreen Bootstrapper"));
    }
}
