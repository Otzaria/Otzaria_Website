//! לוגיקה טהורה של כתובות באפליקציה (בלי Tauri) — נבדקת ב-`cargo test`.

use url::Url;

pub const DEFAULT_ORIGIN: &str = "https://otzaria.org";
pub const WORKSPACE_PATH: &str = "/library/books/offline-workspace";

/// מארחים של התחברות עם Google: ההתחברות חייבת לקרות בתוך חלון האפליקציה, כדי שה-cookie
/// יישמר באחסון של האפליקציה (ולא בדפדפן החיצוני). מלבד accounts.youtube.com, כל המארחים הם
/// accounts.google.<דומיין> — ראו GOOGLE_DOMAINS.
const YOUTUBE_AUTH_HOST: &str = "accounts.youtube.com";

/// הדומיינים של Google (google.<כאן>), מהרשימה הרשמית https://www.google.com/supported_domains
/// (נלקחה ב-2026-12-22). אחרי הסיסמה Google עוברת ב-/accounts/SetSID גם בדומיין של המדינה
/// (בישראל accounts.google.co.il), כדי לחבר את המשתמש גם שם. כשהמארח הזה לא היה ברשימה, הניווט
/// נפתח בדפדפן החיצוני (שם הוא הסתיים ב-400, כי ההתחברות לא התחילה שם) והחלון נשאר תקוע בדף
/// הסיסמה. רשימה סגורה ולא "accounts.google.*", כי accounts.google.evil.com אינו של Google.
const GOOGLE_DOMAINS: &[&str] = &[
    "com", "ad", "ae", "com.af", "com.ag", "al", "am", "co.ao", "com.ar", "as", "at", "com.au", "az", "ba",
    "com.bd", "be", "bf", "bg", "com.bh", "bi", "bj", "com.bn", "com.bo", "com.br", "bs", "bt", "co.bw", "by",
    "com.bz", "ca", "cd", "cf", "cg", "ch", "ci", "co.ck", "cl", "cm", "cn", "com.co", "co.cr", "com.cu", "cv",
    "com.cy", "cz", "de", "dj", "dk", "dm", "com.do", "dz", "com.ec", "ee", "com.eg", "es", "com.et", "fi",
    "com.fj", "fm", "fr", "ga", "ge", "gg", "com.gh", "com.gi", "gl", "gm", "gr", "com.gt", "gy", "com.hk", "hn",
    "hr", "ht", "hu", "co.id", "ie", "co.il", "im", "co.in", "iq", "is", "it", "je", "com.jm", "jo", "co.jp",
    "co.ke", "com.kh", "ki", "kg", "co.kr", "com.kw", "kz", "la", "com.lb", "li", "lk", "co.ls", "lt", "lu",
    "lv", "com.ly", "co.ma", "md", "me", "mg", "mk", "ml", "com.mm", "mn", "com.mt", "mu", "mv", "mw", "com.mx",
    "com.my", "co.mz", "com.na", "com.ng", "com.ni", "ne", "nl", "no", "com.np", "nr", "nu", "co.nz", "com.om",
    "com.pa", "com.pe", "com.pg", "com.ph", "com.pk", "pl", "pn", "com.pr", "ps", "pt", "com.py", "com.qa", "ro",
    "ru", "rw", "com.sa", "com.sb", "sc", "se", "com.sg", "sh", "si", "sk", "com.sl", "sn", "so", "sm", "sr",
    "st", "com.sv", "td", "tg", "co.th", "com.tj", "tl", "tm", "tn", "to", "com.tr", "tt", "com.tw", "co.tz",
    "com.ua", "co.ug", "co.uk", "com.uy", "co.uz", "com.vc", "co.ve", "co.vi", "com.vn", "vu", "ws", "rs",
    "co.za", "co.zm", "co.zw", "cat",
];

/// מארח של זרימת ההתחברות של Google (ראו GOOGLE_DOMAINS)
fn is_google_auth_host(host: &str) -> bool {
    host == YOUTUBE_AUTH_HOST || host.strip_prefix("accounts.google.").is_some_and(|domain| GOOGLE_DOMAINS.contains(&domain))
}

/// כתובת "מלכודת" לבדיקה העצמית ב-CI: הדף מנווט אליה עם התוצאה, והאפליקציה עוצרת את הניווט.
pub const SELF_TEST_HOST: &str = "otzaria-self-test.invalid";

/// origin בצורה קנונית (scheme://host[:port], בלי / בסוף) — כמו `URL.origin` בדפדפן.
pub fn origin_of(url: &Url) -> String {
    url.origin().ascii_serialization()
}

pub fn normalize_origin(value: &str) -> Result<String, String> {
    let invalid = || format!("כתובת האתר חייבת להיות https (או http://localhost לפיתוח): {value}");
    let url = Url::parse(value).map_err(|_| invalid())?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1"));
    if url.scheme() != "https" && !(local && url.scheme() == "http") {
        return Err(invalid());
    }
    Ok(origin_of(&url))
}

/// `--origin=<url>` בשורת הפקודה, אחריו OTZARIA_EDITOR_ORIGIN, ואחריו האתר הרשמי
pub fn resolve_origin(args: &[String], env_origin: Option<&str>) -> Result<String, String> {
    let flag = args.iter().find_map(|arg| arg.strip_prefix("--origin="));
    let value = flag
        .or(env_origin.filter(|value| !value.is_empty()))
        .unwrap_or(DEFAULT_ORIGIN);
    normalize_origin(value)
}

pub fn workspace_url(origin: &str) -> String {
    format!("{origin}{WORKSPACE_PATH}")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UrlKind {
    /// נשאר בחלון האפליקציה (האתר עצמו, וזרימת ההתחברות של Google)
    App,
    /// הדפים המקומיים של האפליקציה (מסך "אין חיבור")
    Local,
    /// נפתח בדפדפן ברירת המחדל (http/https/mailto בלבד)
    External,
    /// כל scheme אחר (file:, javascript:, data: וכו')
    Blocked,
}

/// כתובת הנכסים המקומיים של Tauri: tauri://localhost ב-macOS/Linux, http(s)://tauri.localhost ב-Windows
pub fn is_local_app_url(url: &Url) -> bool {
    match url.scheme() {
        "tauri" => url.host_str() == Some("localhost"),
        "http" | "https" => url.host_str() == Some("tauri.localhost") && url.port().is_none(),
        _ => false,
    }
}

pub fn classify_url(raw: &str, origin: &str) -> UrlKind {
    let Ok(url) = Url::parse(raw) else { return UrlKind::Blocked };
    let web = matches!(url.scheme(), "https" | "http");
    // blob: שהאתר עצמו יצר (גיבוי טיוטה, תמונת עמוד) — ה-origin שלו הוא של האתר. ב-WebKitGTK גם
    // הורדה דרך <a download> עוברת במטפל הניווט, וחסימה שלה מבטלת את ההורדה בשקט.
    if (web || url.scheme() == "blob") && origin_of(&url) == origin {
        return UrlKind::App;
    }
    if is_local_app_url(&url) {
        return UrlKind::Local;
    }
    if url.scheme() == "https" && url.port().is_none() && url.host_str().is_some_and(is_google_auth_host) {
        return UrlKind::App;
    }
    if web || url.scheme() == "mailto" {
        return UrlKind::External;
    }
    UrlKind::Blocked
}

/// האם הכתובת שייכת לאתר (משווים origin ולא מחרוזות — כתובת עשויה להגיע עם / בסוף)
pub fn is_same_origin(value: &str, origin: &str) -> bool {
    Url::parse(value).is_ok_and(|url| origin_of(&url) == origin)
}

/// סטטוסים של WebView2 (COREWEBVIEW2_WEB_ERROR_STATUS) שבהם מציגים את מסך "אין חיבור" המקומי
/// (אם גם ה-Service Worker לא עזר). UNKNOWN נחשב כשל רשת רק כשלא התקבלה תשובת HTTP בכלל —
/// כך נראים כשל של Service Worker (net::ERR_FAILED) ושרת שדוחה את החיבור (נבדק ב-WebView2 159),
/// ולא דף 404 של האתר. ניווט שבוטל לטובת ניווט חדש מגיע לפעמים כ-CONNECTION_ABORTED; אותו
/// מסננים ב-offline.rs לפי דף השגיאה, ולא כאן.
pub fn is_network_failure_webview2(status: i32, http_status: i32) -> bool {
    const SERVER_UNREACHABLE: i32 = 6;
    const TIMEOUT: i32 = 7;
    const CONNECTION_ABORTED: i32 = 9;
    const CONNECTION_RESET: i32 = 10;
    const DISCONNECTED: i32 = 11;
    const CANNOT_CONNECT: i32 = 12;
    const HOST_NAME_NOT_RESOLVED: i32 = 13;
    const UNKNOWN: i32 = 0;
    matches!(
        status,
        SERVER_UNREACHABLE | TIMEOUT | CONNECTION_ABORTED | CONNECTION_RESET | DISCONNECTED | CANNOT_CONNECT | HOST_NAME_NOT_RESOLVED
    ) || (status == UNKNOWN && http_status == 0)
}

/// הדף המקומי "אין חיבור", עם הכתובת שנכשלה ומרכז העבודה כפרמטרים
pub fn offline_page_query(target: &str, origin: &str) -> String {
    let mut query = url::form_urlencoded::Serializer::new(String::new());
    query.append_pair("target", target);
    query.append_pair("home", &workspace_url(origin));
    query.finish()
}

#[cfg(test)]
mod tests {
    use super::*;

    const ORIGIN: &str = "https://otzaria.org";

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn resolve_origin_prefers_flag_then_env_then_default() {
        assert_eq!(resolve_origin(&args(&["app", "--origin=http://localhost:3000/x"]), Some("https://a.org")).unwrap(), "http://localhost:3000");
        assert_eq!(resolve_origin(&args(&["app"]), Some("https://staging.otzaria.org/")).unwrap(), "https://staging.otzaria.org");
        assert_eq!(resolve_origin(&args(&["app"]), Some("")).unwrap(), ORIGIN);
        assert_eq!(resolve_origin(&args(&["app"]), None).unwrap(), ORIGIN);
    }

    #[test]
    fn normalize_origin_rejects_insecure_and_garbage() {
        assert!(normalize_origin("http://otzaria.org").is_err());
        assert!(normalize_origin("ftp://localhost").is_err());
        assert!(normalize_origin("not a url").is_err());
        assert_eq!(normalize_origin("http://127.0.0.1:8080/a?b").unwrap(), "http://127.0.0.1:8080");
        assert_eq!(normalize_origin("https://OTZARIA.org:443/").unwrap(), ORIGIN);
    }

    #[test]
    fn workspace_url_is_the_home_screen() {
        assert_eq!(workspace_url(ORIGIN), "https://otzaria.org/library/books/offline-workspace");
    }

    #[test]
    fn classify_keeps_the_site_and_google_login_in_the_app() {
        assert_eq!(classify_url("https://otzaria.org/library/books/x/3", ORIGIN), UrlKind::App);
        assert_eq!(classify_url("https://accounts.google.com/o/oauth2/v2/auth?x=1", ORIGIN), UrlKind::App);
        assert_eq!(classify_url("https://accounts.youtube.com/accounts/SetSID", ORIGIN), UrlKind::App);
    }

    #[test]
    fn classify_keeps_google_login_in_every_country_domain_in_the_app() {
        // השלב שבו ההתחברות עם Google נפתחה בדפדפן ונתקעה
        assert_eq!(classify_url("https://accounts.google.co.il/accounts/SetSID?ssdc=1&sidt=x", ORIGIN), UrlKind::App);
        for domain in GOOGLE_DOMAINS {
            let url = format!("https://accounts.google.{domain}/accounts/SetSID");
            assert_eq!(classify_url(&url, ORIGIN), UrlKind::App, "{url}");
        }
        assert!(GOOGLE_DOMAINS.len() > 150 && GOOGLE_DOMAINS.contains(&"com") && GOOGLE_DOMAINS.contains(&"co.il"));
    }

    #[test]
    fn classify_does_not_trust_lookalike_google_hosts() {
        assert_eq!(classify_url("https://accounts.google.evil/", ORIGIN), UrlKind::External);
        assert_eq!(classify_url("https://accounts.google.co.il.evil.com/", ORIGIN), UrlKind::External);
        assert_eq!(classify_url("https://accounts.google.com.evil.com/", ORIGIN), UrlKind::External);
        assert_eq!(classify_url("https://evilaccounts.google.com/", ORIGIN), UrlKind::External);
        assert_eq!(classify_url("https://www.google.co.il/", ORIGIN), UrlKind::External);
        assert_eq!(classify_url("http://accounts.google.co.il/", ORIGIN), UrlKind::External);
        assert_eq!(classify_url("https://accounts.google.co.il:8443/", ORIGIN), UrlKind::External);
    }

    #[test]
    fn classify_sends_other_sites_out_and_blocks_other_schemes() {
        assert_eq!(classify_url("https://github.com/Otzaria", ORIGIN), UrlKind::External);
        assert_eq!(classify_url("http://otzaria.org/", ORIGIN), UrlKind::External);
        assert_eq!(classify_url("https://otzaria.org.evil.com/", ORIGIN), UrlKind::External);
        assert_eq!(classify_url("https://accounts.google.com:8443/", ORIGIN), UrlKind::External);
        assert_eq!(classify_url("http://accounts.google.com/", ORIGIN), UrlKind::External);
        assert_eq!(classify_url("mailto:a@b.c", ORIGIN), UrlKind::External);
        assert_eq!(classify_url("file:///C:/Windows", ORIGIN), UrlKind::Blocked);
        assert_eq!(classify_url("javascript:alert(1)", ORIGIN), UrlKind::Blocked);
        assert_eq!(classify_url("data:text/html,x", ORIGIN), UrlKind::Blocked);
        assert_eq!(classify_url("::", ORIGIN), UrlKind::Blocked);
    }

    #[test]
    fn classify_allows_only_blobs_of_the_site() {
        assert_eq!(classify_url("blob:https://otzaria.org/3f2a-11", ORIGIN), UrlKind::App);
        assert_eq!(classify_url("blob:https://otzaria.org.evil.com/3f2a-11", ORIGIN), UrlKind::Blocked);
        assert_eq!(classify_url("blob:null/3f2a-11", ORIGIN), UrlKind::Blocked);
    }

    #[test]
    fn classify_recognizes_the_local_pages_on_every_platform() {
        assert_eq!(classify_url("tauri://localhost/offline.html?x=1", ORIGIN), UrlKind::Local);
        assert_eq!(classify_url("http://tauri.localhost/offline.html", ORIGIN), UrlKind::Local);
        assert_eq!(classify_url("https://tauri.localhost/offline.html", ORIGIN), UrlKind::Local);
        assert_eq!(classify_url("http://tauri.localhost:8080/", ORIGIN), UrlKind::External);
        assert_eq!(classify_url("tauri://evil/", ORIGIN), UrlKind::Blocked);
    }

    #[test]
    fn same_origin_ignores_trailing_slash_and_path() {
        assert!(is_same_origin("https://otzaria.org/", ORIGIN));
        assert!(is_same_origin("https://otzaria.org/library", ORIGIN));
        assert!(!is_same_origin("https://otzaria.org.evil.com/", ORIGIN));
        assert!(!is_same_origin("garbage", ORIGIN));
    }

    #[test]
    fn webview2_network_failures() {
        assert!(is_network_failure_webview2(12, 0)); // CANNOT_CONNECT
        assert!(is_network_failure_webview2(13, 0)); // HOST_NAME_NOT_RESOLVED
        assert!(is_network_failure_webview2(11, 0)); // DISCONNECTED
        assert!(is_network_failure_webview2(0, 0)); // Service Worker נכשל / החיבור נדחה, אין תשובה
        assert!(!is_network_failure_webview2(0, 404)); // דף שגיאה של האתר
        assert!(!is_network_failure_webview2(14, 0)); // OPERATION_CANCELED (ניווט שנחסם/הורדה)
        assert!(!is_network_failure_webview2(2, 0)); // תעודה פגה — לא מסתירים
    }

    #[test]
    fn offline_query_encodes_both_urls() {
        let query = offline_page_query("https://otzaria.org/library/books/a b/1?x=1&y=2", ORIGIN);
        let pairs: Vec<(String, String)> = url::form_urlencoded::parse(query.as_bytes()).into_owned().collect();
        assert_eq!(pairs[0], ("target".into(), "https://otzaria.org/library/books/a b/1?x=1&y=2".into()));
        assert_eq!(pairs[1], ("home".into(), workspace_url(ORIGIN)));
    }
}
