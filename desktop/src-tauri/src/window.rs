//! יצירת חלון עורך: גבולות ניווט, חלונות חדשים, הרשאות, הורדות ומסך "אין חיבור".

#[cfg(not(windows))]
use std::collections::HashMap;
#[cfg(not(windows))]
use std::path::PathBuf;
use std::sync::atomic::Ordering;
#[cfg(not(windows))]
use std::sync::Mutex;

#[cfg(not(windows))]
use tauri::webview::DownloadEvent;
use tauri::webview::{NewWindowResponse, PermissionKind, PermissionResponse};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

use crate::urls::{self, UrlKind};
use crate::{close, offline, self_test, storage, AppState};

pub const TITLE: &str = "עורך הספרים של אוצריא";

/// WKWebView לא מזדהה כ-Safari, ו-Google חוסמת התחברות מדפדפנים מוטמעים מזוהים.
#[cfg(target_os = "macos")]
const MAC_USER_AGENT: &str =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15";

/// בסיס הכתובת של הנכסים המקומיים (web/): http://tauri.localhost ב-Windows, tauri://localhost בשאר
pub fn local_url(page_and_query: &str) -> Url {
    let base = if cfg!(windows) { "http://tauri.localhost/" } else { "tauri://localhost/" };
    Url::parse(base).and_then(|base| base.join(page_and_query)).expect("כתובת מקומית תקינה")
}

/// מסמן לאתר שהוא רץ בתוך אפליקציית שולחן העבודה (רק באתר עצמו). בלי IPC — האתר רץ כרגיל.
fn desktop_marker(origin: &str, version: &str) -> String {
    let platform = match std::env::consts::OS {
        "windows" => "win32",
        "macos" => "darwin",
        other => other,
    };
    let info = serde_json::json!({ "isDesktop": true, "platform": platform, "version": version, "shell": "tauri" });
    format!(
        "(() => {{ if (location.origin !== {origin}) return; Object.defineProperty(window, 'otzariaDesktop', {{ value: Object.freeze({info}) }}) }})()",
        origin = serde_json::Value::from(origin),
    )
}

pub fn open_external(app: &AppHandle, url: &str) {
    if let Some(origin) = app.try_state::<AppState>().map(|state| state.origin.clone()) {
        if urls::classify_url(url, &origin) == UrlKind::External {
            let _ = app.opener().open_url(url, None::<&str>);
        }
    }
}

pub fn focus_or_create(app: &AppHandle) {
    match app.webview_windows().into_values().next() {
        Some(window) => {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
        None => {
            let _ = create(app, None);
        }
    }
}

/// החלון שבמיקוד (או הראשון, אם אף אחד לא במיקוד — למשל כשתפריט macOS פתוח)
pub fn focused(app: &AppHandle) -> Option<WebviewWindow> {
    let windows = app.webview_windows();
    windows
        .values()
        .find(|window| window.is_focused().unwrap_or(false))
        .or_else(|| windows.values().next())
        .cloned()
}

pub fn create(app: &AppHandle, target: Option<String>) -> tauri::Result<WebviewWindow> {
    let state = app.state::<AppState>();
    let origin = state.origin.clone();
    let self_testing = state.self_test.is_some();
    let target = target.unwrap_or_else(|| urls::workspace_url(&origin));
    let label = format!("editor-{}", state.next_window.fetch_add(1, Ordering::SeqCst));

    // ב-macOS נפתחים דרך דף טעינה מקומי, שמציג "אין חיבור" אם הניווט נכשל (ראו offline.html)
    let start = if cfg!(target_os = "macos") {
        let query = urls::offline_page_query(&target, &origin);
        WebviewUrl::CustomProtocol(local_url(&format!("offline.html?loading=1&{query}")))
    } else {
        WebviewUrl::External(Url::parse(&target).map_err(|error| tauri::Error::InvalidUrl(error))?)
    };

    let nav_app = app.clone();
    let nav_origin = origin.clone();
    let popup_app = app.clone();
    let popup_origin = origin.clone();
    let permission_origin = origin.clone();
    let title_app = app.clone();

    let mut builder = WebviewWindowBuilder::new(app, &label, start)
        .title(TITLE)
        .inner_size(1400.0, 900.0)
        .min_inner_size(720.0, 480.0)
        .background_color(tauri::window::Color(255, 255, 255, 255))
        .initialization_script(desktop_marker(&origin, &app.package_info().version.to_string()))
        // לפני הסקריפטים של הדף, כדי שיהיה המאזין הראשון ל-beforeunload (close.rs)
        .initialization_script(close::LEAVE_GUARD_SCRIPT)
        .on_navigation(move |url| {
            if url.host_str() == Some(urls::SELF_TEST_HOST) {
                self_test::report_probe(&nav_app, url);
                return false;
            }
            // about:blank / about:srcdoc של מסגרות פנימיות (ב-macOS ו-Linux המטפל נקרא גם למסגרות)
            if url.scheme() == "about" {
                return true;
            }
            match urls::classify_url(url.as_str(), &nav_origin) {
                UrlKind::App | UrlKind::Local => true,
                UrlKind::External => {
                    open_external(&nav_app, url.as_str());
                    false
                }
                UrlKind::Blocked => false,
            }
        })
        .on_new_window(move |url, _features| {
            // עמודי האתר שנפתחים בלשונית חדשה (למשל עמוד מהרשימה) — בחלון נוסף של האפליקציה
            match urls::classify_url(url.as_str(), &popup_origin) {
                UrlKind::App => {
                    let app = popup_app.clone();
                    let target = url.to_string();
                    tauri::async_runtime::spawn(async move {
                        let _ = create(&app, Some(target));
                    });
                }
                UrlKind::External => open_external(&popup_app, url.as_str()),
                UrlKind::Local | UrlKind::Blocked => {}
            }
            NewWindowResponse::Deny
        })
        // הרשאות מינימליות: לוח (העתקה בעורך) והתראות, ורק לאתר עצמו
        .on_permission_request(move |webview, kind| {
            let ours = webview.url().is_ok_and(|url| urls::is_same_origin(url.as_str(), &permission_origin));
            match kind {
                PermissionKind::Notifications | PermissionKind::ClipboardRead if ours => PermissionResponse::Allow,
                _ => PermissionResponse::Deny,
            }
        })
        .on_document_title_changed(move |window, title| {
            let _ = window.set_title(if title.trim().is_empty() { TITLE } else { &title });
            self_test::observe_title(&title_app, &title);
        });

    // ב-Windows ל-WebView2 יש ממשק הורדות משלו. ב-macOS וב-Linux בלי מטפל ההורדות מבוטלות:
    // שומרים לתיקיית ההורדות (wry בוחר שם פנוי) ופותחים את התיקייה בסיום.
    #[cfg(not(windows))]
    {
        let download_app = app.clone();
        // ב-macOS אירוע הסיום מגיע תמיד בלי נתיב (מגבלה של wry), ולכן זוכרים אותו מתחילת ההורדה
        let destinations = Mutex::new(HashMap::<Url, PathBuf>::new());
        builder = builder.on_download(move |_webview, event| {
            let mut destinations = destinations.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            match event {
                DownloadEvent::Requested { url, destination } => {
                    destinations.insert(url, destination.clone());
                }
                DownloadEvent::Finished { url, path, success } => {
                    let started = destinations.remove(&url);
                    if let (true, Some(path)) = (success, path.or(started)) {
                        if self_testing {
                            self_test::record_download(path);
                            return true;
                        }
                        let _ = download_app.opener().reveal_item_in_dir(path);
                    }
                }
                _ => {}
            }
            true
        });
    }
    #[cfg(target_os = "macos")]
    {
        builder = builder.user_agent(MAC_USER_AGENT);
    }
    if self_testing {
        builder = builder.initialization_script(self_test::probe_script(&origin));
    }
    // גרסה ניידת: כל נתוני ה-webview בתיקייה שליד קובץ התוכנה (ראו portable.rs)
    if let Some(dir) = &state.webview_data_dir {
        builder = builder.data_directory(dir.clone());
    }

    let window = builder.build()?;
    storage::allow_persistent(&window, &origin);
    if self_testing {
        self_test::watch_permissions(&window);
    }
    offline::install(&window, origin);
    Ok(window)
}
