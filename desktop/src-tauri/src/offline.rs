//! מסך "אין חיבור" המקומי: כשניווט לאתר נכשל ברשת (וגם ה-Service Worker לא עזר — העמוד
//! לא הוכן, או שזו ההפעלה הראשונה בלי רשת), מציגים את web/offline.html במקום דף השגיאה
//! של ה-webview. ל-wry אין אירוע כישלון טעינה, ולכן נרשמים ישירות ל-webview של המערכת.
//! ב-macOS אין דרך כזו בלי להחליף את ה-delegate של wry, ולכן שם החלון נפתח דרך דף טעינה
//! מקומי שמציג את ההודעה בעצמו (ראו window.rs ו-offline.html).

use tauri::WebviewWindow;

#[cfg(any(windows, target_os = "linux"))]
fn show(window: &WebviewWindow, failed_url: &str, origin: &str) {
    let window = window.clone();
    let url = crate::window::local_url(&format!("offline.html?{}", crate::urls::offline_page_query(failed_url, origin)));
    // מחוץ למטפל האירוע של ה-webview: הניווט נשלח ללולאת האירועים ולא מבוצע מתוך המטפל
    tauri::async_runtime::spawn(async move {
        let _ = window.navigate(url);
    });
}

#[cfg(windows)]
pub fn install(window: &WebviewWindow, origin: String) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2NavigationCompletedEventArgs2, COREWEBVIEW2_WEB_ERROR_STATUS,
    };
    use webview2_com::NavigationCompletedEventHandler;
    use windows_core::{Interface, BOOL, PWSTR};

    let target = window.clone();
    let _ = window.with_webview(move |platform| unsafe {
        let Ok(core) = platform.controller().CoreWebView2() else { return };
        let handler = NavigationCompletedEventHandler::create(Box::new(move |sender, args| {
            let (Some(sender), Some(args)) = (sender, args) else { return Ok(()) };
            let mut success = BOOL::default();
            args.IsSuccess(&mut success)?;
            if success.as_bool() {
                return Ok(());
            }
            let mut status = COREWEBVIEW2_WEB_ERROR_STATUS::default();
            args.WebErrorStatus(&mut status)?;
            let http_status = args
                .cast::<ICoreWebView2NavigationCompletedEventArgs2>()
                .ok()
                .map(|args| {
                    let mut code = 0;
                    let _ = args.HttpStatusCode(&mut code);
                    code
                })
                .unwrap_or(0);
            let mut source = PWSTR::null();
            sender.Source(&mut source)?;
            let failed_url = webview2_com::take_pwstr(source);
            if crate::urls::is_same_origin(&failed_url, &origin)
                && crate::urls::is_network_failure_webview2(status.0, http_status)
            {
                show(&target, &failed_url, &origin);
            }
            Ok(())
        }));
        let mut token = 0i64;
        let _ = core.add_NavigationCompleted(&handler, &mut token);
    });
}

#[cfg(target_os = "linux")]
pub fn install(window: &WebviewWindow, origin: String) {
    use webkit2gtk::{NetworkError, PluginError, PolicyError, WebViewExt};

    let target = window.clone();
    let _ = window.with_webview(move |platform| {
        platform.inner().connect_load_failed(move |_webview, _event, failed_url, error| {
            // ניווט שנחסם (on_navigation) או הפך להורדה, וניווט שבוטל כי עברו לעמוד אחר — לא כשל רשת
            let not_network = error.kind::<PolicyError>().is_some()
                || error.kind::<PluginError>().is_some()
                || matches!(error.kind::<NetworkError>(), Some(NetworkError::Cancelled));
            if not_network || !crate::urls::is_same_origin(failed_url, &origin) {
                return false;
            }
            show(&target, failed_url, &origin);
            true
        });
    });
}

#[cfg(not(any(windows, target_os = "linux")))]
pub fn install(_window: &WebviewWindow, _origin: String) {}
