//! יציאה מסודרת מהאפליקציה: התהליך יוצא רק אחרי שתהליכי ה-webview סיימו לכתוב ויצאו, ועד אז
//! המשתמש רואה חלון "עורך הספרים נסגר… נא להמתין".
//!
//! ב-Windows תהליכי WebView2 (msedgewebview2.exe) הם תהליכים נפרדים שמחזיקים את תיקיית
//! הנתונים פתוחה (LevelDB של localStorage ו-IndexedDB, ה-Service Worker, ה-cookies). כשהתהליך
//! שלנו יצא מיד, הם המשיכו לרוץ ולכתוב עוד שניות — ומי שסוגר את הגרסה הניידת ומנתק מיד את
//! הדיסק-און-קי עלול להשחית את הטיוטות שלו (וב-CI: "Device or resource busy" במחיקת התיקייה).
//! הדרך המתועדת של Microsoft: לסגור את כל ה-controllers ולחכות ל-BrowserProcessExited של
//! הסביבה (ICoreWebView2Environment5), שמגיע אחרי שכל תהליכי הדפדפן של תיקיית הנתונים יצאו
//! ("Recommended before deleting or moving the user data folder").
//!
//! למה חלון המתנה ולא פשוט להסתיר את החלונות: מי שרואה שהתוכנה נעלמה בטוח שהיא כבר נסגרה,
//! ועלול לנתק את הדיסק-און-קי בזמן ש-WebView2 עוד כותב. חלון העורך עצמו לא יכול להישאר עד הסוף
//! (תהליכי WebView2 יוצאים רק אחרי שה-controller שלו נסגר), ולכן מוצג חלון מערכת שאינו תלוי
//! ב-webview (win_dialog::Progress), עוד לפני שחלון העורך נעלם — בלי רגע של "כלום". החלון מוצג
//! בכל יציאה, גם בגרסה המותקנת: אותו מנגנון שומר גם על הבקשות שהדף שולח ב-pagehide (close.rs),
//! וההתנהגות אחידה. הבהוב קצר ביציאה מהירה עדיף על ניתוק דיסק-און-קי באמצע כתיבה.
//!
//! איך: כל בקשת יציאה (החלון האחרון נסגר, "יציאה" מהתפריט, הבדיקה העצמית) עוברת דרך
//! RunEvent::ExitRequested. בפעם הראשונה עוצרים אותה, מציגים את חלון ההמתנה (אם close.rs לא
//! הציג אותו כבר), הורסים את החלונות (wry סוגר את ה-controller), מחכים ל-BrowserProcessExited
//! עד BROWSER_EXIT_TIMEOUT, סוגרים את חלון ההמתנה ויוצאים. אם התהליכים לא יצאו בזמן — לא נעלמים
//! בשקט: הודעה שאי אפשר היה לוודא שהתוכנה נסגרה לגמרי, ובגרסה הניידת — להמתין עוד לפני הניתוק.
//!
//! ב-macOS וב-Linux אין אירוע מקביל ב-API הציבורי של WKWebView/WebKitGTK, ושם יוצאים מיד, כמו
//! קודם (הבדיקה העצמית הניידת ב-Linux בודקת שאף תהליך לא מחזיק את תיקיית הנתונים אחרי היציאה).

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{AppHandle, Manager, RunEvent};

use crate::AppState;

/// כמה מחכים לכל היותר שתהליכי WebView2 יצאו אחרי שכל החלונות נסגרו. נמדד: בדרך כלל 0.4–1.6
/// שניות (כולל אחרי מסך "אין חיבור"), ועד כ-3 שניות בהפעלה הראשונה של קובץ הפעלה חדש, כשהאנטי-
/// וירוס סורק אותו. עשר שניות נותנות מרווח גם לדיסק-און-קי איטי; אחרי זה משהו תקוע, ועדיף להודיע
/// ולצאת מאשר להיתקע.
#[cfg(windows)]
const BROWSER_EXIT_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(10);

/// הסגירה המסודרת הסתיימה — בקשת היציאה הבאה עוברת
static READY_TO_EXIT: AtomicBool = AtomicBool::new(false);
/// הסגירה המסודרת כבר רצה (בקשות יציאה נוספות בינתיים נעצרות ומחכות לה)
static SHUTTING_DOWN: AtomicBool = AtomicBool::new(false);

/// האפליקציה בתהליך יציאה: הפעלה נוספת לא פותחת בה חלון חדש (main.rs, מופע יחיד)
pub fn is_shutting_down() -> bool {
    SHUTTING_DOWN.load(Ordering::SeqCst) || indicator::is_shown()
}

/// הטקסט של חלון ההמתנה: הכותרת והתוכן. בגרסה הניידת — גם לא לנתק את הדיסק-און-קי.
pub fn indicator_text(portable: bool) -> (String, String) {
    let mut content = "נא להמתין: התוכנה מסיימת לשמור את הנתונים וסוגרת את רכיב התצוגה.".to_string();
    if portable {
        content.push_str("\n\nאל תנתקו את הדיסק-און-קי עד שחלון זה ייסגר.");
    }
    ("עורך הספרים נסגר…".to_string(), content)
}

/// ההודעה כשתהליכי ה-webview לא יצאו בזמן
pub fn timeout_text(portable: bool) -> String {
    let mut text = "התוכנה לא הצליחה לוודא שרכיב התצוגה (WebView2) סיים לשמור את הנתונים ונסגר לגמרי.".to_string();
    if portable {
        text.push_str(
            "\n\nלפני שמנתקים את הדיסק-און-קי: המתינו עוד כחצי דקה, או השתמשו ב\"הוצאת חומרה בבטחה\" \
             של Windows (הסמל של הדיסק-און-קי ליד השעון) וחכו לאישור שאפשר להוציא אותו.",
        );
    } else {
        text.push_str("\n\nאם התוכנה לא נפתחת מחדש מיד, המתינו כמה שניות ונסו שוב.");
    }
    text
}

fn is_portable(app: &AppHandle) -> bool {
    app.try_state::<AppState>().is_some_and(|state| state.webview_data_dir.is_some())
}

/// מציג את חלון ההמתנה (פעם אחת). נקרא מ-close.rs לפני שהחלון האחרון נעלם, ומהיציאה עצמה.
/// מחזיר אם החלון מוצג.
pub fn show_indicator(app: &AppHandle) -> bool {
    let (title, content) = indicator_text(is_portable(app));
    indicator::show(title, content)
}

/// מחובר ב-main.rs ל-App::run
pub fn on_run_event(app: &AppHandle, event: &RunEvent) {
    let RunEvent::ExitRequested { code, api, .. } = event else { return };
    if READY_TO_EXIT.load(Ordering::SeqCst) {
        return;
    }
    api.prevent_exit();
    if SHUTTING_DOWN.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    let code = code.unwrap_or(0);
    // לא בחוט הראשי: הוא צריך להמשיך לעבד הודעות, כולל האירוע של WebView2 שמחכים לו
    std::thread::spawn(move || {
        show_indicator(&app);
        for window in app.webview_windows().into_values() {
            let _ = window.destroy();
        }
        let exited = browser::wait_for_exit();
        let shown = indicator::close();
        crate::self_test::record_shutdown(&app, shown, exited);
        let self_testing = app.try_state::<AppState>().is_some_and(|state| state.self_test.is_some());
        if exited == Some(false) && !self_testing {
            indicator::warn(&timeout_text(is_portable(&app)));
        }
        READY_TO_EXIT.store(true, Ordering::SeqCst);
        app.exit(code);
    });
}

#[cfg(windows)]
mod indicator {
    use std::sync::Mutex;

    use crate::win_dialog::{self, Progress};

    static PROGRESS: Mutex<Option<Progress>> = Mutex::new(None);

    fn lock() -> std::sync::MutexGuard<'static, Option<Progress>> {
        PROGRESS.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn show(title: String, content: String) -> bool {
        let mut progress = lock();
        if progress.is_none() {
            *progress = Some(Progress::show(title, content));
        }
        progress.as_ref().is_some_and(Progress::was_shown)
    }

    pub fn is_shown() -> bool {
        lock().is_some()
    }

    /// סוגר את חלון ההמתנה. מחזיר אם הוא הוצג.
    pub fn close() -> bool {
        let Some(progress) = lock().take() else { return false };
        let shown = progress.was_shown();
        progress.close();
        shown
    }

    pub fn warn(text: &str) {
        use windows::Win32::UI::WindowsAndMessaging::{MB_ICONWARNING, MB_OK};
        let button = [win_dialog::Button { id: 1000, text: "הבנתי" }];
        let dialog = win_dialog::TaskDialog {
            owner: None,
            icon: win_dialog::TD_WARNING_ICON,
            instruction: Some("לא ניתן לוודא שהתוכנה נסגרה לגמרי"),
            content: text,
            buttons: &button,
            default_button: 1000,
        };
        if win_dialog::task_dialog(&dialog).is_none() {
            win_dialog::message_box(None, text, MB_OK | MB_ICONWARNING);
        }
    }
}

#[cfg(not(windows))]
mod indicator {
    pub fn show(_title: String, _content: String) -> bool {
        false
    }
    pub fn is_shown() -> bool {
        false
    }
    pub fn close() -> bool {
        false
    }
    pub fn warn(_text: &str) {}
}

#[cfg(windows)]
mod browser {
    //! BrowserProcessExited: נרשמים פעם אחת, על הסביבה של החלון הראשון. כל החלונות משתמשים
    //! באותה תיקיית נתונים, ולכן באותו תהליך דפדפן. האירוע מגיע בחוט של ה-webview (החוט הראשי).
    use std::cell::RefCell;
    use std::sync::{Condvar, Mutex};
    use std::time::Instant;

    use tauri::WebviewWindow;
    use webview2_com::BrowserProcessExitedEventHandler;
    use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Environment5, ICoreWebView2_2};
    use windows_core::Interface;

    use super::BROWSER_EXIT_TIMEOUT;

    #[derive(Default)]
    struct State {
        /// נרשמנו לאירוע (נוצר לפחות חלון אחד)
        watching: bool,
        exited: bool,
    }

    static STATE: Mutex<State> = Mutex::new(State { watching: false, exited: false });
    static CHANGED: Condvar = Condvar::new();

    thread_local! {
        /// מחזיקים את הסביבה כדי שהאירוע יגיע גם אחרי שכל החלונות (ו-wry) שחררו אותה
        static ENVIRONMENT: RefCell<Option<ICoreWebView2Environment5>> = const { RefCell::new(None) };
    }

    fn lock() -> std::sync::MutexGuard<'static, State> {
        STATE.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// נקרא מ-window.rs לכל חלון חדש; נרשם רק בפעם הראשונה
    pub fn watch(window: &WebviewWindow) {
        if lock().watching {
            return;
        }
        let _ = window.with_webview(|platform| unsafe {
            let Ok(environment) = platform
                .controller()
                .CoreWebView2()
                .and_then(|core| core.cast::<ICoreWebView2_2>())
                .and_then(|core| core.Environment())
                .and_then(|environment| environment.cast::<ICoreWebView2Environment5>())
            else {
                return;
            };
            let handler = BrowserProcessExitedEventHandler::create(Box::new(|_, _| {
                lock().exited = true;
                CHANGED.notify_all();
                Ok(())
            }));
            let mut token = 0i64;
            if environment.add_BrowserProcessExited(&handler, &mut token).is_ok() {
                lock().watching = true;
                ENVIRONMENT.with(|slot| *slot.borrow_mut() = Some(environment));
            }
        });
    }

    /// אחרי שכל החלונות נהרסו: מחכה שתהליכי הדפדפן יצאו, עד BROWSER_EXIT_TIMEOUT. None — לא
    /// נוצר אף webview (אין למה לחכות).
    pub fn wait_for_exit() -> Option<bool> {
        let started = Instant::now();
        let deadline = started + BROWSER_EXIT_TIMEOUT;
        let mut state = lock();
        if !state.watching {
            return None;
        }
        while !state.exited {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                break;
            }
            state = CHANGED.wait_timeout(state, left).unwrap_or_else(|poisoned| poisoned.into_inner()).0;
        }
        // לאבחון (בבדיקה העצמית ב-CI): האם התהליכים יצאו, ואחרי כמה זמן
        eprintln!("webview2 browser processes exited: {} ({} ms)", state.exited, started.elapsed().as_millis());
        Some(state.exited)
    }
}

#[cfg(not(windows))]
mod browser {
    use tauri::WebviewWindow;

    pub fn watch(_window: &WebviewWindow) {}
    pub fn wait_for_exit() -> Option<bool> {
        None
    }
}

pub use browser::watch;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_indicator_asks_to_wait_and_in_portable_mode_not_to_unplug() {
        let (title, content) = indicator_text(false);
        assert_eq!(title, "עורך הספרים נסגר…");
        assert!(content.starts_with("נא להמתין"));
        assert!(!content.contains("דיסק-און-קי"));
        let (_, portable) = indicator_text(true);
        assert!(portable.starts_with(&content));
        assert!(portable.ends_with("אל תנתקו את הדיסק-און-קי עד שחלון זה ייסגר."));
    }

    #[test]
    fn the_timeout_message_says_it_could_not_confirm_and_how_to_unplug_safely() {
        let installed = timeout_text(false);
        let portable = timeout_text(true);
        for text in [&installed, &portable] {
            assert!(text.starts_with("התוכנה לא הצליחה לוודא"));
        }
        assert!(portable.contains("הוצאת חומרה בבטחה") && portable.contains("דיסק-און-קי"));
        assert!(!installed.contains("דיסק-און-קי"));
    }
}
