//! בדיקה עצמית ל-CI: `--self-test=<קובץ>` מריץ את האפליקציה האמיתית (אותו webview, אותן
//! הגדרות) ובודק שהיכולות שהעריכה בלי רשת נשענת עליהן עובדות בפועל — Service Worker,
//! Cache Storage, Web Locks, localStorage ועוד — או שמסך "אין חיבור" מופיע כשאין שרת.
//! התוצאה נכתבת לקובץ JSON, והאפליקציה נסגרת. אין כאן IPC: הדף מדווח בניווט לכתובת
//! "מלכודת" (urls::SELF_TEST_HOST) שהאפליקציה עוצרת וקוראת.
//!
//! `--self-test-close=<מצב>` בודק את סגירת החלון (close.rs) בלי להציג שאלה: הדף נרשם
//! ל-beforeunload לפי המצב, מסמן בכותרת שהוא מוכן, והאפליקציה סוגרת את החלון (או יוצאת)
//! באותו מסלול כמו לחיצה על X. ההחלטה נרשמת בקובץ התוצאה והסגירה ממשיכה, כך שגם הריסת
//! החלון והיציאה מהתהליך נבדקות.
//!
//! `--self-test-webview2-version=<גרסה>` (Windows) מדמה גרסת WebView2 אחרת מהמותקנת, כדי לבדוק
//! את בדיקת הגרסה בהפעלה (webview2.rs) בלי WebView2 ישן באמת. התוצאה היא `{"kind":"fatal"}`.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, Url, WebviewWindow};

use crate::close::{self, Decision, Probe};
use crate::AppState;

const TIMEOUT: Duration = Duration::from_secs(150);
static REPORTED: AtomicBool = AtomicBool::new(false);
/// בקשות ההרשאה שה-webview העלה בזמן הבדיקה (לידיעה בלבד, ראו watch_permissions)
static PERMISSION_REQUESTS: Mutex<Vec<serde_json::Value>> = Mutex::new(Vec::new());
/// הקבצים שירדו בזמן הבדיקה (macOS ו-Linux, ראו downloads.rs)
static DOWNLOADS: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

pub fn requested(args: &[String]) -> Option<PathBuf> {
    args.iter()
        .find_map(|arg| arg.strip_prefix("--self-test="))
        .filter(|path| !path.is_empty())
        .map(PathBuf::from)
}

/// הגרסה המדומה של WebView2. רק יחד עם `--self-test`, כך שהדגל לבדו לא משפיע על משתמשים.
#[cfg(any(windows, test))]
pub fn webview2_version_override(args: &[String]) -> Option<String> {
    requested(args)?;
    args.iter()
        .find_map(|arg| arg.strip_prefix("--self-test-webview2-version="))
        .filter(|version| !version.is_empty())
        .map(str::to_string)
}

fn report(app: &AppHandle, result: serde_json::Value) {
    let Some(path) = app.try_state::<AppState>().and_then(|state| state.self_test.clone()) else { return };
    if REPORTED.swap(true, Ordering::SeqCst) {
        return;
    }
    let _ = std::fs::write(&path, serde_json::to_vec_pretty(&result).unwrap_or_default());
    app.exit(0);
}

/// אם האפליקציה עדיין רצה אחרי TIMEOUT — נכשלים. גם כשכבר דווחה תוצאה: בבדיקת הסגירה
/// הדיווח קודם להריסת החלון, ואפליקציה שלא נסגרה אחריו היא כישלון.
pub fn start_watchdog(app: AppHandle, path: PathBuf) {
    std::thread::spawn(move || {
        std::thread::sleep(TIMEOUT);
        if !REPORTED.swap(true, Ordering::SeqCst) {
            let _ = std::fs::write(&path, br#"{"kind":"timeout"}"#);
        }
        app.exit(2);
        // היציאה המסודרת מחכה לתהליכי ה-webview עד 10 שניות (shutdown.rs)
        std::thread::sleep(Duration::from_secs(15));
        std::process::exit(2);
    });
}

/// הדף ניווט ל-https://otzaria-self-test.invalid/?r=<json>
pub fn report_probe(app: &AppHandle, url: &Url) {
    let raw = url.query_pairs().find(|(key, _)| key == "r").map(|(_, value)| value.into_owned());
    let result = raw
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
        .unwrap_or(serde_json::Value::Null);
    let permissions = PERMISSION_REQUESTS.lock().map(|list| list.clone()).unwrap_or_default();
    let downloads = DOWNLOADS.lock().map(|list| list.clone()).unwrap_or_default();
    // תיקיית הנתונים שהאפליקציה העבירה ל-webview (בגרסה הניידת), לבדיקה ב-test/self-test.mjs
    let data_dir = app.try_state::<AppState>().and_then(|state| state.webview_data_dir.clone());
    report(app, serde_json::json!({ "kind": "probe", "result": result, "permissionRequests": permissions, "downloads": downloads, "webviewDataDir": data_dir }));
}

/// הורדה הסתיימה (במקום לפתוח את התיקייה)
#[cfg(not(windows))]
pub fn record_download(path: PathBuf) {
    if let Ok(mut list) = DOWNLOADS.lock() {
        list.push(path);
    }
}

/// לידיעה בלבד: רושם כל בקשת הרשאה ש-WebView2 מעלה, עם הסוג הגולמי (wry ממפה סוגים לא
/// מוכרים ל-Other), כדי לראות בדוח אם navigator.storage.persist() עובר בכלל דרך המארח.
/// לא מכריע בבקשה — ההחלטה נשארת של on_permission_request (window.rs).
#[cfg(windows)]
pub fn watch_permissions(window: &WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_PERMISSION_KIND;
    use webview2_com::PermissionRequestedEventHandler;
    use windows_core::{BOOL, PWSTR};

    let _ = window.with_webview(|platform| unsafe {
        let Ok(core) = platform.controller().CoreWebView2() else { return };
        let handler = PermissionRequestedEventHandler::create(Box::new(|_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
            args.PermissionKind(&mut kind)?;
            let mut uri = PWSTR::null();
            args.Uri(&mut uri)?;
            let mut user_initiated = BOOL::default();
            args.IsUserInitiated(&mut user_initiated)?;
            let entry = serde_json::json!({
                "kind": kind.0,
                "uri": webview2_com::take_pwstr(uri),
                "userInitiated": user_initiated.as_bool(),
            });
            if let Ok(mut list) = PERMISSION_REQUESTS.lock() {
                list.push(entry);
            }
            Ok(())
        }));
        let mut token = 0i64;
        let _ = core.add_PermissionRequested(&handler, &mut token);
    });
}

#[cfg(not(windows))]
pub fn watch_permissions(_window: &WebviewWindow) {}

/// מסך "אין חיבור" (web/offline.html) הופיע, או שדף בדיקת הסגירה מוכן
pub fn observe_title(app: &AppHandle, title: &str) {
    if title.starts_with("אין חיבור") {
        report(app, serde_json::json!({ "kind": "offline" }));
    }
    if title == CLOSE_READY_TITLE && app.try_state::<AppState>().is_some_and(|state| state.self_test.is_some()) {
        if let Some(mode) = close_mode() {
            let app = app.clone();
            // לא מתוך המטפל של ה-webview: הסגירה נשלחת ללולאת האירועים כמו לחיצה על X
            tauri::async_runtime::spawn(async move {
                if mode == CloseMode::QuitDirty {
                    close::quit(&app);
                } else if let Some(window) = app.webview_windows().into_values().next() {
                    let _ = window.close();
                }
            });
        }
    }
}

const CLOSE_READY_TITLE: &str = "otzaria-self-test:close-ready";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CloseMode {
    /// beforeunload מבוטל (כמו באתר כשיש שינויים) — מצפים לשאלה
    Dirty,
    /// יש מטפל beforeunload שלא מבטל — מצפים לסגירה מיידית
    Clean,
    /// מטפל beforeunload שנתקע — מצפים לשאלת "לא מגיב" אחרי הזמן הקצוב
    Hung,
    /// כמו Dirty, אבל דרך "יציאה" מהתפריט
    QuitDirty,
}

impl CloseMode {
    fn as_str(self) -> &'static str {
        match self {
            CloseMode::Dirty => "dirty",
            CloseMode::Clean => "clean",
            CloseMode::Hung => "hung",
            CloseMode::QuitDirty => "quit-dirty",
        }
    }
}

pub fn close_mode_from(args: &[String]) -> Option<CloseMode> {
    match args.iter().find_map(|arg| arg.strip_prefix("--self-test-close="))? {
        "dirty" => Some(CloseMode::Dirty),
        "clean" => Some(CloseMode::Clean),
        "hung" => Some(CloseMode::Hung),
        "quit-dirty" => Some(CloseMode::QuitDirty),
        _ => None,
    }
}

fn close_mode() -> Option<CloseMode> {
    close_mode_from(&std::env::args().collect::<Vec<_>>())
}

/// נקרא מ-close.rs לפני שמוצגת שאלה. בבדיקה העצמית: רושם את ההחלטה ומחזיר true (להמשיך
/// בסגירה בלי לשאול). בלי בדיקה עצמית: false, ולא עושה דבר. האפליקציה נסגרת בעצמה אחר כך
/// (הריסת החלון האחרון / יציאה) — זה חלק ממה שנבדק.
pub fn record_close(app: &AppHandle, scope: &str, decision: Decision, probe: Probe, started: Instant) -> bool {
    let Some(path) = app.try_state::<AppState>().and_then(|state| state.self_test.clone()) else { return false };
    if !REPORTED.swap(true, Ordering::SeqCst) {
        let result = serde_json::json!({
            "kind": "close",
            "mode": close_mode().map(CloseMode::as_str),
            "scope": scope,
            "probe": probe.as_str(),
            "decision": decision.as_str(),
            "elapsedMs": started.elapsed().as_millis() as u64,
        });
        let _ = std::fs::write(&path, serde_json::to_vec_pretty(&result).unwrap_or_default());
    }
    true
}

/// נקרא מ-close.rs אחרי שהדפים התבקשו לעזוב: מוסיף לתוצאה אם עזבו בזמן. דף שנתקע (למשל כי
/// ה-webview הציג שאלה משלו) נהרס בלי pagehide, והשמירה האחרונה של האתר אובדת.
pub fn record_leave(app: &AppHandle, left: bool) {
    let Some(path) = app.try_state::<AppState>().and_then(|state| state.self_test.clone()) else { return };
    let Some(mut result) = std::fs::read(&path).ok().and_then(|raw| serde_json::from_slice::<serde_json::Value>(&raw).ok()) else { return };
    result["left"] = left.into();
    let _ = std::fs::write(&path, serde_json::to_vec_pretty(&result).unwrap_or_default());
}

/// נקרא מ-shutdown.rs לפני היציאה: האם חלון ההמתנה הוצג, והאם תהליכי ה-webview יצאו לפני
/// התהליך שלנו (null — אין לכך סימן בפלטפורמה הזו, או שלא נוצר webview). נוסף לדוח שכבר נכתב.
pub fn record_shutdown(app: &AppHandle, indicator: bool, browser_exited: Option<bool>) {
    let Some(path) = app.try_state::<AppState>().and_then(|state| state.self_test.clone()) else { return };
    let Some(mut report) = std::fs::read(&path).ok().and_then(|raw| serde_json::from_slice::<serde_json::Value>(&raw).ok()) else { return };
    report["shutdown"] = serde_json::json!({ "indicator": indicator, "browserExited": browser_exited });
    let _ = std::fs::write(&path, serde_json::to_vec_pretty(&report).unwrap_or_default());
}

/// בדיקת הסגירה: נרשם ל-beforeunload לפי המצב, ול-pagehide (לידיעה: האם הדף שומע על
/// הסגירה — שם useAutoSave שולח את השמירה האחרונה), ומסמן בכותרת שהוא מוכן.
fn close_probe_script(origin: &serde_json::Value, mode: CloseMode) -> String {
    let mode = serde_json::Value::from(mode.as_str());
    format!(
        r#"(() => {{
  // about:blank של העזיבה (close.rs) יורש את ה-origin של הדף — לא מתחילים בו סגירה נוספת
  if (location.origin !== {origin} || location.protocol === 'about:' || window.__otzariaSelfTest) return
  window.__otzariaSelfTest = true
  const mode = {mode}
  addEventListener('pagehide', () => navigator.sendBeacon('/__self-test-pagehide', 'pagehide'))
  if (mode === 'dirty' || mode === 'quit-dirty') addEventListener('beforeunload', event => {{ event.preventDefault(); event.returnValue = '' }})
  if (mode === 'clean') addEventListener('beforeunload', () => {{}})
  if (mode === 'hung') addEventListener('beforeunload', () => {{ const end = Date.now() + 20000; while (Date.now() < end) {{}} }})
  addEventListener('load', () => {{ document.title = {ready} }}, {{ once: true }})
}})()"#,
        ready = serde_json::Value::from(CLOSE_READY_TITLE),
    )
}

/// רץ בכל דף של האתר. בודק את מה ש-src/lib/offlineBooks צריך (offlineSupported ועוד),
/// רושם את ה-Service Worker האמיתי ומחכה שיופעל.
pub fn probe_script(origin: &str) -> String {
    let origin = serde_json::Value::from(origin);
    if let Some(mode) = close_mode() {
        return close_probe_script(&origin, mode);
    }
    format!(
        r#"(() => {{
  if (location.origin !== {origin} || window.__otzariaSelfTest) return
  window.__otzariaSelfTest = true
  const attempt = async (r, key, fn) => {{ try {{ r[key] = await fn() }} catch (error) {{ r[key] = false; r[key + 'Error'] = String(error) }} }}
  addEventListener('load', async () => {{
    const r = {{
      url: location.href, userAgent: navigator.userAgent, secureContext: isSecureContext,
      serviceWorker: 'serviceWorker' in navigator, caches: 'caches' in window, locks: Boolean(navigator.locks),
      randomUUID: Boolean(crypto.randomUUID), indexedDB: 'indexedDB' in window, desktopMarker: Boolean(window.otzariaDesktop),
    }}
    await attempt(r, 'localStorage', () => {{ localStorage.setItem('__self_test', '1'); const ok = localStorage.getItem('__self_test') === '1'; localStorage.removeItem('__self_test'); return ok }})
    await attempt(r, 'cacheRoundTrip', async () => {{
      const cache = await caches.open('otzaria-self-test')
      await cache.put('/__self-test', new Response('ok'))
      const ok = (await (await cache.match('/__self-test')).text()) === 'ok'
      await caches.delete('otzaria-self-test')
      return ok
    }})
    await attempt(r, 'locksWork', () => navigator.locks.request('otzaria-self-test', async () => true))
    await attempt(r, 'serviceWorkerActive', async () => {{
      const registration = await navigator.serviceWorker.register('/library/books/offline-worker.js', {{ scope: '/library/books/', updateViaCache: 'none' }})
      const worker = registration.installing || registration.waiting || registration.active
      if (worker.state !== 'activated') await new Promise((resolve, reject) => {{
        worker.addEventListener('statechange', () => {{
          if (worker.state === 'activated') resolve()
          if (worker.state === 'redundant') reject(new Error('redundant'))
        }})
        setTimeout(() => reject(new Error('timeout: ' + worker.state)), 30000)
      }})
      return true
    }})
    // לידיעה בלבד (לא תנאי): האתר מבקש אחסון קבוע אחרי הכנת עמוד (src/lib/offlineBooks/prepare.js)
    await attempt(r, 'storagePersist', () => navigator.storage.persist())
    await attempt(r, 'storagePersisted', () => navigator.storage.persisted())
    // לידיעה בלבד: מכסה, מצב ההרשאה, והאם הרשאת התראות (שהאפליקציה מאשרת לאתר) משנה את persist().
    // עם מגבלת זמן, כדי שבקשה שלא נענית לא תכשיל את הבדיקה
    const briefly = promise => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 10000))])
    await attempt(r, 'storageEstimate', async () => {{ const {{ quota, usage }} = await briefly(navigator.storage.estimate()); return {{ quota, usage }} }})
    await attempt(r, 'persistentStoragePermission', async () => (await briefly(navigator.permissions.query({{ name: 'persistent-storage' }}))).state)
    await attempt(r, 'notificationPermission', () => typeof Notification === 'undefined' ? 'unsupported' : briefly(Notification.requestPermission()))
    await attempt(r, 'storagePersistAfterNotification', () => briefly(navigator.storage.persist()))
    await attempt(r, 'persistentStoragePermissionAfterNotification', async () => (await briefly(navigator.permissions.query({{ name: 'persistent-storage' }}))).state)
    // הורדה של blob, כמו גיבוי טיוטה ותמונת עמוד באתר. הקובץ נרשם באפליקציה (record_download)
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob(['self-test'], {{ type: 'application/json' }}))
    link.download = 'otzaria-self-test.json'
    document.body.append(link)
    link.click()
    await new Promise(resolve => setTimeout(resolve, 2500))
    location.href = 'https://otzaria-self-test.invalid/?r=' + encodeURIComponent(JSON.stringify(r))
  }}, {{ once: true }})
}})()"#
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn close_mode_is_read_from_the_command_line() {
        assert_eq!(close_mode_from(&args(&["app", "--self-test=x", "--self-test-close=dirty"])), Some(CloseMode::Dirty));
        assert_eq!(close_mode_from(&args(&["app", "--self-test-close=clean"])), Some(CloseMode::Clean));
        assert_eq!(close_mode_from(&args(&["app", "--self-test-close=hung"])), Some(CloseMode::Hung));
        assert_eq!(close_mode_from(&args(&["app", "--self-test-close=quit-dirty"])), Some(CloseMode::QuitDirty));
        assert_eq!(close_mode_from(&args(&["app", "--self-test-close=other"])), None);
        assert_eq!(close_mode_from(&args(&["app", "--self-test=x"])), None);
    }

    #[test]
    fn webview2_version_override_needs_self_test() {
        assert_eq!(
            webview2_version_override(&args(&["app", "--self-test=x", "--self-test-webview2-version=110.0.1587.69"])),
            Some("110.0.1587.69".to_string())
        );
        assert_eq!(webview2_version_override(&args(&["app", "--self-test-webview2-version=110.0.1587.69"])), None);
        assert_eq!(webview2_version_override(&args(&["app", "--self-test=", "--self-test-webview2-version=110.0.1587.69"])), None);
        assert_eq!(webview2_version_override(&args(&["app", "--self-test=x", "--self-test-webview2-version="])), None);
        assert_eq!(webview2_version_override(&args(&["app", "--self-test=x"])), None);
    }

    #[test]
    fn close_probe_script_registers_the_mode_and_signals_ready() {
        let script = close_probe_script(&serde_json::Value::from("http://localhost:1"), CloseMode::QuitDirty);
        assert!(script.contains(r#"const mode = "quit-dirty""#));
        assert!(script.contains(r#"document.title = "otzaria-self-test:close-ready""#));
        assert!(script.contains(r#"location.origin !== "http://localhost:1""#));
        assert!(script.contains("location.protocol === 'about:'"));
    }
}
