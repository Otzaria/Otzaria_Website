// אפליקציית שולחן העבודה של עורך הספרים: חלון שמריץ את העורך של האתר עצמו (אותו ממשק
// ואותן יכולות), עם אחסון קבוע משלו כך שהעותקים המקומיים, ה-Service Worker והטיוטות
// שורדים בין הפעלות. מסך הבית — מרכז העבודה המקומי (/library/books/offline-workspace).
//
// במקום Electron (שאורז Chromium שלם) האפליקציה משתמשת ב-webview של מערכת ההפעלה:
// WebView2 ב-Windows, WKWebView ב-macOS ו-WebKitGTK ב-Linux.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod close;
mod menu;
mod offline;
mod self_test;
mod storage;
mod urls;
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

    let mut builder = tauri::Builder::default();
    // מופע יחיד: עותק שני מעביר את המיקוד לחלון הקיים, כך ששתי הפעלות לא נלחמות על אותו
    // אחסון. בבדיקה העצמית מדלגים — היא רצה לבד ממילא.
    if self_test.is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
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
        })
        .menu(menu::build)
        .on_menu_event(menu::handle)
        // סגירת חלון: קודם שואלים את הדף אם יש בו שינויים שלא נשמרו (close.rs)
        .on_window_event(close::on_window_event)
        .setup(move |app| {
            if let Some(path) = &self_test {
                self_test::start_watchdog(app.handle().clone(), path.clone());
            }
            window::create(app.handle(), None)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("הפעלת עורך הספרים נכשלה");
}
