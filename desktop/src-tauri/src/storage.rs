//! אחסון קבוע לאתר (navigator.storage.persist()).
//!
//! האתר מבקש אחסון קבוע אחרי הכנת עמודים (src/lib/offlineBooks/prepare.js), כדי שה-webview לא
//! יפנה את העמודים שהוכנו (Cache Storage) ואת ה-Service Worker כשהדיסק מתמלא. ב-Chromium
//! (WebView2) מאגר שלא סומן כקבוע מפונה כשהמקום הפנוי בדיסק יורד מתחת ל-2GB (או 10% מהדיסק,
//! הקטן מביניהם), והעמודים שהוכנו נעלמים בלי הודעה. localStorage (הטיוטות) לא מפונה בכל מקרה.
//!
//! WebView2 מעביר את הבקשה למארח כהרשאה מסוג COREWEBVIEW2_PERMISSION_KIND_PERSISTENT_STORAGE
//! (13). wry לא מכיר את הסוג הזה ומעביר אותו כ-Other, ולכן on_permission_request (window.rs)
//! דוחה אותו. במקום להסתמך על סדר המטפלים, קובעים את ההרשאה מראש בפרופיל, ורק לאתר עצמו:
//! תיקיית הנתונים של ה-webview שייכת לאפליקציה בלבד, וכך היה גם בגרסת Electron.
//!
//! ב-macOS וב-Linux (WebKit) אין ממשק ציבורי שמאשר persist(), והוא מחזיר false תמיד. שם WebKit
//! לא מפנה את נתוני האתר בגלל דיסק מלא: ב-WebKitGTK אין מכסה כוללת כברירת מחדל, וב-macOS
//! המכסה הכוללת היא 20% מנפח הדיסק (לא מהמקום הפנוי).

use tauri::WebviewWindow;

/// COREWEBVIEW2_PERMISSION_KIND_PERSISTENT_STORAGE — חדש מדי ל-webview2-com 0.39
#[cfg(windows)]
const PERMISSION_KIND_PERSISTENT_STORAGE: i32 = 13;

#[cfg(windows)]
pub fn allow_persistent(window: &WebviewWindow, origin: &str) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Profile4, ICoreWebView2_13, COREWEBVIEW2_PERMISSION_KIND, COREWEBVIEW2_PERMISSION_STATE_ALLOW,
    };
    use webview2_com::SetPermissionStateCompletedHandler;
    use windows_core::{Interface, HSTRING};

    let origin = HSTRING::from(origin);
    let _ = window.with_webview(move |platform| unsafe {
        // זמין מ-WebView2 Runtime 1.0.1661. בגרסה ישנה יותר, או כשהסוג לא מוכר לה, נשארים כמו קודם
        let Ok(profile) = platform
            .controller()
            .CoreWebView2()
            .and_then(|core| core.cast::<ICoreWebView2_13>())
            .and_then(|core| core.Profile())
            .and_then(|profile| profile.cast::<ICoreWebView2Profile4>())
        else {
            return;
        };
        let done = SetPermissionStateCompletedHandler::create(Box::new(|_| Ok(())));
        let _ = profile.SetPermissionState(
            COREWEBVIEW2_PERMISSION_KIND(PERMISSION_KIND_PERSISTENT_STORAGE),
            &origin,
            COREWEBVIEW2_PERMISSION_STATE_ALLOW,
            &done,
        );
    });
}

#[cfg(not(windows))]
pub fn allow_persistent(_window: &WebviewWindow, _origin: &str) {}
