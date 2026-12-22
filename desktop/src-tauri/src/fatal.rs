//! שגיאה שעוצרת את ההפעלה לפני שיש חלון (למשל תיקיית נתונים ניידת שאי אפשר לכתוב בה, או
//! WebView2 חסר): הודעה מקומית למשתמש, או קובץ תוצאה בבדיקה העצמית, ויציאה.

use std::path::Path;

/// שגיאה שעוצרת את ההפעלה: הודעה למשתמש (או לבדיקה העצמית) ויציאה
pub struct Fatal {
    pub code: &'static str,
    pub message: String,
    /// הבעיה היא WebView2 (חסר או ישן): ההודעה מציעה גם לפתוח את דף ההורדה שלו בדפדפן.
    /// WebView2 קיים רק ב-Windows
    #[cfg_attr(not(windows), allow(dead_code))]
    pub webview2_help: bool,
}

impl Fatal {
    pub fn new(code: &'static str, message: String) -> Self {
        Fatal { code, message, webview2_help: false }
    }

    /// שגיאה שהפתרון שלה הוא להתקין או לעדכן את WebView2 (webview2.rs)
    #[cfg_attr(not(windows), allow(dead_code))]
    pub fn webview2(code: &'static str, message: String) -> Self {
        Fatal { code, message, webview2_help: true }
    }
}

/// הודעת שגיאה מקומית (לפני שיש חלון). בבדיקה העצמית — לקובץ התוצאה, בלי חלון שחוסם את ה-CI.
pub fn report_fatal(fatal: &Fatal, self_test: Option<&Path>) -> ! {
    eprintln!("{}: {}", fatal.code, fatal.message);
    if let Some(path) = self_test {
        let result = serde_json::json!({ "kind": "fatal", "code": fatal.code, "message": fatal.message });
        let _ = std::fs::write(path, serde_json::to_vec_pretty(&result).unwrap_or_default());
    } else {
        show_error(fatal);
    }
    std::process::exit(1);
}

/// Windows: TaskDialog מימין לשמאל. כשהבעיה היא WebView2 — גם כפתור שפותח את דף ההורדה
/// בדפדפן (שימושי כשיש רשת; בלי רשת ההודעה עצמה מסבירה מה לעשות).
#[cfg(windows)]
fn show_error(fatal: &Fatal) {
    use windows::Win32::UI::WindowsAndMessaging::{IDYES, MB_ICONERROR, MB_OK, MB_YESNO};

    use crate::win_dialog::{self, Button, TaskDialog, TD_ERROR_ICON};

    const OPEN_ID: i32 = 1000;
    const CLOSE_ID: i32 = 1001;
    let open = [Button { id: OPEN_ID, text: "פתיחת דף ההורדה" }, Button { id: CLOSE_ID, text: "סגירה" }];
    let close = [Button { id: CLOSE_ID, text: "סגירה" }];
    let buttons: &[Button] = if fatal.webview2_help { &open } else { &close };
    let dialog = TaskDialog {
        owner: None,
        icon: TD_ERROR_ICON,
        instruction: None,
        content: &fatal.message,
        buttons,
        default_button: buttons[0].id,
    };
    let open_page = match win_dialog::task_dialog(&dialog) {
        Some(pressed) => pressed == OPEN_ID,
        None if fatal.webview2_help => {
            let text = format!("{}\n\nלפתוח עכשיו את דף ההורדה בדפדפן?", fatal.message);
            win_dialog::message_box(None, &text, MB_YESNO | MB_ICONERROR) == IDYES
        }
        None => {
            win_dialog::message_box(None, &fatal.message, MB_OK | MB_ICONERROR);
            false
        }
    };
    if open_page {
        let _ = tauri_plugin_opener::open_url(crate::webview2::DOWNLOAD_PAGE, None::<&str>);
    }
}

#[cfg(target_os = "linux")]
fn show_error(fatal: &Fatal) {
    use gtk::prelude::*;
    if gtk::init().is_err() {
        return;
    }
    let dialog = gtk::MessageDialog::new(
        None::<&gtk::Window>,
        gtk::DialogFlags::MODAL,
        gtk::MessageType::Error,
        gtk::ButtonsType::Close,
        &fatal.message,
    );
    dialog.set_title(crate::window::TITLE);
    dialog.run();
    dialog.close();
}

#[cfg(not(any(windows, target_os = "linux")))]
fn show_error(_fatal: &Fatal) {}
