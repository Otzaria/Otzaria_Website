//! הורדות ב-macOS וב-Linux (גיבוי טיוטה, תמונת עמוד): נשמרות בתיקיית ההורדות, והתיקייה נפתחת
//! בסיום. בלי מטפל wry מבטל אותן. ב-Windows ל-WebView2 יש ממשק הורדות משלו.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::webview::DownloadEvent;
use tauri::{AppHandle, Manager, Url};
use tauri_plugin_opener::OpenerExt;

use crate::{self_test, AppState};

/// שם פנוי בתיקייה: "שם.json", ואם תפוס — "שם (1).json" (WebKitGTK לא דורס קובץ קיים)
fn free_path(dir: &Path, name: &Path) -> PathBuf {
    let stem = name.file_stem().unwrap_or_default().to_string_lossy();
    let extension = name.extension().map(|ext| format!(".{}", ext.to_string_lossy())).unwrap_or_default();
    std::iter::once(dir.join(name))
        .chain((1..).map(|counter| dir.join(format!("{stem} ({counter}){extension}"))))
        .find(|path| !path.exists())
        .expect("רצף אינסופי")
}

/// כשלא מוגדרת תיקיית הורדות (Linux בלי ~/.config/user-dirs.dirs) wry שומר בתיקייה הנוכחית.
/// ב-AppImage היא בתוך מערכת קבצים לקריאה בלבד, וההורדה נכשלת בשקט. במקומה: ~/Downloads.
fn fallback_destination(app: &AppHandle, destination: &Path) -> Option<PathBuf> {
    if app.path().download_dir().is_ok() {
        return None;
    }
    let dir = app.path().home_dir().ok()?.join("Downloads");
    std::fs::create_dir_all(&dir).ok()?;
    Some(free_path(&dir, Path::new(destination.file_name()?)))
}

/// המטפל של WebviewWindowBuilder::on_download
pub fn handler(app: AppHandle) -> impl Fn(DownloadEvent<'_>) -> bool + Send + Sync + 'static {
    // ב-macOS אירוע הסיום מגיע תמיד בלי נתיב (מגבלה של wry), ולכן זוכרים אותו מתחילת ההורדה
    let destinations = Mutex::new(HashMap::<Url, PathBuf>::new());
    move |event| {
        let mut destinations = destinations.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        match event {
            DownloadEvent::Requested { url, destination } => {
                if let Some(fallback) = fallback_destination(&app, destination) {
                    *destination = fallback;
                }
                destinations.insert(url, destination.clone());
            }
            DownloadEvent::Finished { url, path, success } => {
                let started = destinations.remove(&url);
                if let (true, Some(path)) = (success, path.or(started)) {
                    if app.state::<AppState>().self_test.is_some() {
                        self_test::record_download(path);
                    } else {
                        let _ = app.opener().reveal_item_in_dir(path);
                    }
                }
            }
            _ => {}
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn free_path_never_points_at_an_existing_file() {
        let dir = std::env::temp_dir().join(format!("otzaria-downloads-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = Path::new("אוצריא-ספר-3-גיבוי.json");
        assert_eq!(free_path(&dir, name), dir.join(name));
        std::fs::write(dir.join(name), "x").unwrap();
        assert_eq!(free_path(&dir, name), dir.join("אוצריא-ספר-3-גיבוי (1).json"));
        std::fs::write(dir.join("אוצריא-ספר-3-גיבוי (1).json"), "x").unwrap();
        assert_eq!(free_path(&dir, name), dir.join("אוצריא-ספר-3-גיבוי (2).json"));
        assert_eq!(free_path(&dir, Path::new("בלי-סיומת")), dir.join("בלי-סיומת"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
