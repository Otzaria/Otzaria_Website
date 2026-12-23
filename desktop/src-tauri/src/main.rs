// אפליקציית שולחן העבודה של עורך הספרים: חלון שמריץ את העורך של האתר עצמו (אותו ממשק
// ואותן יכולות), עם אחסון קבוע משלו כך שהעותקים המקומיים, ה-Service Worker והטיוטות
// שורדים בין הפעלות. מסך הבית — מרכז העבודה המקומי (/library/books/offline-workspace).
//
// במקום Electron (שאורז Chromium שלם) האפליקציה משתמשת ב-webview של מערכת ההפעלה:
// WebView2 ב-Windows, WKWebView ב-macOS ו-WebKitGTK ב-Linux.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod close;
#[cfg(not(windows))]
mod downloads;
mod fatal;
mod menu;
mod offline;
mod portable;
mod self_test;
mod shutdown;
mod storage;
mod urls;
#[cfg(any(windows, test))]
mod webview2;
#[cfg(windows)]
mod win_dialog;
mod window;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::AtomicUsize;
use std::sync::Mutex;

pub struct AppState {
    pub origin: String,
    /// מונה לתוויות ייחודיות של חלונות
    pub next_window: AtomicUsize,
    /// רמת הזום של כל חלון (תווית ← פקטור)
    pub zoom: Mutex<HashMap<String, f64>>,
    /// --self-test=<קובץ>: בדיקה עצמית ב-CI (ראו self_test.rs)
    pub self_test: Option<PathBuf>,
    /// גרסה ניידת: תיקיית הנתונים של ה-webview ליד קובץ התוכנה (ראו portable.rs).
    /// None — הגרסה המותקנת, בתיקיית ברירת המחדל של Tauri.
    pub webview_data_dir: Option<PathBuf>,
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let env_origin = std::env::var("OTZARIA_EDITOR_ORIGIN").ok();
    let origin = match urls::resolve_origin(&args, env_origin.as_deref()) {
        Ok(origin) => origin,
        Err(message) => {
            eprintln!("{message}");
            std::process::exit(1);
        }
    };
    let self_test = self_test::requested(&args);

    let portable = portable::prepare().unwrap_or_else(|fatal| fatal::report_fatal(&fatal, self_test.as_deref()));
    #[cfg(windows)]
    {
        // WebView2 חסר או ישן מדי — הודעה שמסבירה איך לעדכן אותו, לפני שנוצר חלון (webview2.rs)
        let version = webview2::check(self_test::webview2_version_override(&args)).unwrap_or_else(|fatal| fatal::report_fatal(&fatal, self_test.as_deref()));
        if let Some(portable) = &portable {
            if let Err(fatal) = portable::guard_runtime_version(portable, &version) {
                fatal::report_fatal(&fatal, self_test.as_deref());
            }
        }
    }
    let mut context = tauri::generate_context!();
    if let Some(portable) = &portable {
        // המזהה קובע את נעילת המופע היחיד (ואת תיקיית ברירת המחדל, שלא בשימוש כאן): עותק נייד
        // רץ לצד העותק המותקן ולצד עותקים ניידים אחרים, אבל לא פעמיים על אותה תיקיית נתונים.
        let identifier = format!("{}.{}", context.config().identifier, portable::instance_suffix(&portable.data_dir));
        context.config_mut().identifier = identifier;
    }

    let mut builder = tauri::Builder::default();
    // מופע יחיד: עותק שני מעביר את המיקוד לחלון הקיים, כך ששתי הפעלות לא נלחמות על אותו
    // אחסון. בבדיקה העצמית מדלגים — היא רצה לבד ממילא.
    if self_test.is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            // בזמן היציאה לא פותחים חלון חדש בתהליך שעומד להסתיים (חלון ההמתנה מוצג)
            if shutdown::is_shutting_down() {
                return;
            }
            window::focus_or_create(app);
        }));
    }
    builder
        .plugin(tauri_plugin_opener::init())
        .manage(AppState {
            origin,
            next_window: AtomicUsize::new(0),
            zoom: Mutex::new(HashMap::new()),
            self_test: self_test.clone(),
            webview_data_dir: portable.as_ref().map(portable::Portable::webview_dir),
        })
        .menu(menu::build)
        .on_menu_event(menu::handle)
        // סגירת חלון: קודם שואלים את הדף אם יש בו שינויים שלא נשמרו (close.rs)
        .on_window_event(close::on_window_event)
        .setup(move |app| {
            if let Some(path) = &self_test {
                self_test::start_watchdog(app.handle().clone(), path.clone());
            }
            // בלי חלון אין אפליקציה: הודעה ברורה במקום קריסה שקטה (panic=abort בלי מסוף)
            if let Err(error) = window::create(app.handle(), None) {
                let fatal = fatal::Fatal::new("window", format!("פתיחת חלון העורך נכשלה.\n\nפרטים: {error}"));
                fatal::report_fatal(&fatal, self_test.as_deref());
            }
            Ok(())
        })
        .build(context)
        .expect("הפעלת עורך הספרים נכשלה")
        // יציאה מסודרת: סוגרים את החלונות ומחכים לתהליכי ה-webview לפני שהתהליך יוצא (shutdown.rs)
        .run(|app, event| shutdown::on_run_event(app, &event));
}
