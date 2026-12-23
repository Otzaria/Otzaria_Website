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

/// איזה ניווט הציג דף שגיאה. ב-WebView2 כשל אמיתי (אין רשת, השרת לא עונה, ה-Service Worker
/// נכשל) מציג את דף השגיאה של ה-webview: ContentLoading עם IsErrorPage לאותו NavigationId,
/// ורק אחר כך NavigationCompleted. ניווט שבוטל כי התחיל ניווט חדש (למשל שתי הפניות רצופות
/// לאותו יעד, כמו אחרי ההתחברות באתר) מסתיים גם הוא ב-IsSuccess=false, ולעיתים עם סטטוס
/// של כשל רשת (CONNECTION_ABORTED ולא OPERATION_CANCELED) — אבל לא מציג דף שגיאה, והעמוד
/// הקודם עדיין מוצג. רק כשל שהציג דף שגיאה מחליפים במסך "אין חיבור".
#[cfg(any(windows, test))]
#[derive(Debug, Default)]
struct ErrorPages {
    /// הניווט האחרון שהציג דף שגיאה, והכתובת שנכשלה
    last: Option<(u64, String)>,
}

#[cfg(any(windows, test))]
impl ErrorPages {
    /// ContentLoading: תוכן חדש התחיל להיטען בחלון (עמוד רגיל או דף שגיאה)
    fn content_loading(&mut self, navigation_id: u64, is_error_page: bool, url: String) {
        self.last = is_error_page.then_some((navigation_id, url));
    }

    /// NavigationCompleted שנכשל: הכתובת שנכשלה, אם הניווט הזה הוא שהציג את דף השגיאה
    fn failed_url(&mut self, navigation_id: u64) -> Option<String> {
        match self.last.take() {
            Some((id, url)) if id == navigation_id => Some(url),
            other => {
                self.last = other;
                None
            }
        }
    }
}

#[cfg(windows)]
pub fn install(window: &WebviewWindow, origin: String) {
    use std::cell::RefCell;
    use std::rc::Rc;

    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2NavigationCompletedEventArgs2, COREWEBVIEW2_WEB_ERROR_STATUS,
    };
    use webview2_com::{ContentLoadingEventHandler, NavigationCompletedEventHandler};
    use windows_core::{Interface, BOOL, PWSTR};

    let target = window.clone();
    let _ = window.with_webview(move |platform| unsafe {
        let Ok(core) = platform.controller().CoreWebView2() else { return };
        // שני המטפלים רצים על אותו thread של ה-webview
        let error_pages = Rc::new(RefCell::new(ErrorPages::default()));

        let loading_pages = error_pages.clone();
        let loading = ContentLoadingEventHandler::create(Box::new(move |sender, args| {
            let (Some(sender), Some(args)) = (sender, args) else { return Ok(()) };
            let mut navigation_id = 0u64;
            args.NavigationId(&mut navigation_id)?;
            let mut is_error_page = BOOL::default();
            args.IsErrorPage(&mut is_error_page)?;
            // דף השגיאה כבר הוצג, ולכן Source היא הכתובת שנכשלה
            let mut source = PWSTR::null();
            sender.Source(&mut source)?;
            loading_pages
                .borrow_mut()
                .content_loading(navigation_id, is_error_page.as_bool(), webview2_com::take_pwstr(source));
            Ok(())
        }));

        let completed = NavigationCompletedEventHandler::create(Box::new(move |_sender, args| {
            let Some(args) = args else { return Ok(()) };
            let mut success = BOOL::default();
            args.IsSuccess(&mut success)?;
            if success.as_bool() {
                return Ok(());
            }
            let mut navigation_id = 0u64;
            args.NavigationId(&mut navigation_id)?;
            // ניווט שבוטל לטובת ניווט חדש: העמוד הקודם עדיין מוצג, והניווט החדש בדרך
            let Some(failed_url) = error_pages.borrow_mut().failed_url(navigation_id) else { return Ok(()) };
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
            if crate::urls::is_same_origin(&failed_url, &origin)
                && crate::urls::is_network_failure_webview2(status.0, http_status)
            {
                show(&target, &failed_url, &origin);
            }
            Ok(())
        }));

        let mut token = 0i64;
        let _ = core.add_ContentLoading(&loading, &mut token);
        let _ = core.add_NavigationCompleted(&completed, &mut token);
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

#[cfg(test)]
mod tests {
    use super::ErrorPages;

    const PAGE: &str = "https://otzaria.org/library/books/offline-workspace";

    #[test]
    fn a_failure_that_showed_an_error_page_counts() {
        let mut pages = ErrorPages::default();
        pages.content_loading(2, true, PAGE.into());
        assert_eq!(pages.failed_url(2).as_deref(), Some(PAGE));
    }

    #[test]
    fn a_superseded_navigation_does_not_count() {
        // הפניה כפולה אחרי ההתחברות: ניווט 3 בוטל לטובת ניווט 4, בלי דף שגיאה
        let mut pages = ErrorPages::default();
        pages.content_loading(2, false, "https://otzaria.org/auth/login".into());
        assert_eq!(pages.failed_url(3), None);
    }

    #[test]
    fn an_error_page_of_another_navigation_does_not_count() {
        let mut pages = ErrorPages::default();
        pages.content_loading(5, true, PAGE.into());
        assert_eq!(pages.failed_url(6), None);
        // ונשמר לניווט שהציג אותו
        assert_eq!(pages.failed_url(5).as_deref(), Some(PAGE));
    }

    #[test]
    fn a_later_page_clears_the_error_page() {
        let mut pages = ErrorPages::default();
        pages.content_loading(2, true, PAGE.into());
        pages.content_loading(3, false, "https://otzaria.org/library/books".into());
        assert_eq!(pages.failed_url(2), None);
        assert_eq!(pages.failed_url(3), None);
    }

    #[test]
    fn each_error_page_is_reported_once() {
        let mut pages = ErrorPages::default();
        pages.content_loading(2, true, PAGE.into());
        assert!(pages.failed_url(2).is_some());
        assert_eq!(pages.failed_url(2), None);
    }
}
