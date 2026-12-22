//! שגיאה שעוצרת את ההפעלה לפני שיש חלון (למשל תיקיית נתונים ניידת שאי אפשר לכתוב בה, או
//! WebView2 חסר): הודעה מקומית למשתמש, או קובץ תוצאה בבדיקה העצמית, ויציאה.

use std::path::Path;

/// שגיאה שעוצרת את ההפעלה: הודעה למשתמש (או לבדיקה העצמית) ויציאה
pub struct Fatal {
    pub code: &'static str,
    pub message: String,
}

/// הודעת שגיאה מקומית (לפני שיש חלון). בבדיקה העצמית — לקובץ התוצאה, בלי חלון שחוסם את ה-CI.
pub fn report_fatal(fatal: &Fatal, self_test: Option<&Path>) -> ! {
    eprintln!("{}: {}", fatal.code, fatal.message);
    if let Some(path) = self_test {
        let result = serde_json::json!({ "kind": "fatal", "code": fatal.code, "message": fatal.message });
        let _ = std::fs::write(path, serde_json::to_vec_pretty(&result).unwrap_or_default());
    } else {
        show_error(&fatal.message);
    }
    std::process::exit(1);
}

#[cfg(windows)]
fn show_error(message: &str) {
    use windows::Win32::UI::WindowsAndMessaging::{MB_ICONERROR, MB_OK};
    crate::win_dialog::message_box(None, message, MB_OK | MB_ICONERROR);
}

#[cfg(target_os = "linux")]
fn show_error(message: &str) {
    use gtk::prelude::*;
    if gtk::init().is_err() {
        return;
    }
    let dialog = gtk::MessageDialog::new(
        None::<&gtk::Window>,
        gtk::DialogFlags::MODAL,
        gtk::MessageType::Error,
        gtk::ButtonsType::Close,
        message,
    );
    dialog.set_title(crate::window::TITLE);
    dialog.run();
    dialog.close();
}

#[cfg(not(any(windows, target_os = "linux")))]
fn show_error(_message: &str) {}
