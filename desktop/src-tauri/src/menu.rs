//! תפריט האפליקציה (אותם פריטים כמו בגרסת Electron).

use tauri::menu::{Menu, MenuEvent, MenuItemBuilder, SubmenuBuilder};
use tauri::{AppHandle, Manager, Runtime, Url};
use tauri_plugin_opener::OpenerExt;

use crate::urls::{self, UrlKind};
use crate::{close, window, AppState};

const ZOOM_STEP: f64 = 0.1;
const ZOOM_MIN: f64 = 0.3;
const ZOOM_MAX: f64 = 3.0;

pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let item = |id: &str, text: &str, accelerator: Option<&str>| {
        let builder = MenuItemBuilder::with_id(id, text);
        match accelerator {
            Some(accelerator) => builder.accelerator(accelerator).build(app),
            None => builder.build(app),
        }
    };
    let version = format!("גרסה {}", app.package_info().version);

    let menu = Menu::new(app)?;
    #[cfg(target_os = "macos")]
    {
        let app_menu = SubmenuBuilder::new(app, app.package_info().name.clone())
            .about(None)
            .separator()
            .services()
            .separator()
            .hide()
            .hide_others()
            .show_all()
            .separator()
            // לא .quit() המובנה: הוא סוגר מיד, בלי לשאול על שינויים שלא נשמרו (close.rs)
            .item(&item("quit", "יציאה", Some("Cmd+Q"))?)
            .build()?;
        menu.append(&app_menu)?;
    }

    let mut file = SubmenuBuilder::new(app, "קובץ")
        .item(&item("home", "מרכז העבודה", Some("CmdOrCtrl+Shift+H"))?)
        .item(&item("new-window", "חלון חדש", Some("CmdOrCtrl+N"))?)
        .item(&item("open-in-browser", "פתיחת העמוד בדפדפן", None)?)
        .separator();
    // "סגירת חלון" המובנה של macOS שולח CloseRequested, ולכן עובר דרך close.rs. "יציאה" המובנה
    // סוגר מיד בלי אירוע, ולכן הוא פריט שלנו.
    file = if cfg!(target_os = "macos") { file.close_window_with_text("סגירת חלון") } else { file.item(&item("quit", "יציאה", None)?) };

    let edit = SubmenuBuilder::new(app, "עריכה")
        .undo_with_text("ביטול")
        .redo_with_text("חזרה")
        .separator()
        .cut_with_text("גזירה")
        .copy_with_text("העתקה")
        .paste_with_text("הדבקה")
        .select_all_with_text("בחירת הכל")
        .build()?;

    let view = SubmenuBuilder::new(app, "תצוגה")
        .item(&item("back", "אחורה", Some("Alt+Left"))?)
        .item(&item("forward", "קדימה", Some("Alt+Right"))?)
        .item(&item("reload", "רענון", Some("CmdOrCtrl+R"))?)
        .separator()
        .item(&item("zoom-reset", "גודל רגיל", Some("CmdOrCtrl+0"))?)
        .item(&item("zoom-in", "הגדלה", Some("CmdOrCtrl+="))?)
        .item(&item("zoom-out", "הקטנה", Some("CmdOrCtrl+-"))?)
        .separator()
        .item(&item("fullscreen", "מסך מלא", Some(if cfg!(target_os = "macos") { "Ctrl+Cmd+F" } else { "F11" }))?)
        .item(&item("devtools", "כלי מפתחים", Some(if cfg!(target_os = "macos") { "Alt+Cmd+I" } else { "Ctrl+Shift+I" }))?)
        .build()?;

    let help = SubmenuBuilder::new(app, "עזרה")
        .item(&item("faq", "על עריכה בלי רשת", None)?)
        .item(&MenuItemBuilder::new(version).enabled(false).build(app)?)
        .build()?;

    // כפתור בולט בשורת התפריט עצמה, מחוץ לתפריט "קובץ", כדי שיהיה קל למצוא את דרך החזרה למרכז העבודה.
    // ב-Windows (WM_COMMAND) וב-Linux (GTK activate) muda שולחת אירוע לחיצה גם לפריט רגיל שמחובר ישירות
    // לשורת התפריט. ב-macOS שורת התפריט הראשית מציגה רק תפריטי-משנה, ולכן שם זה תפריט-משנה עם פריט אחד.
    // הפריט "home" שבתפריט "קובץ" (Ctrl+Shift+H) נשאר. ל-muda כל מזהה חייב להיות ייחודי, ולכן לכפתור
    // מזהה משלו ("home-bar"), ו-`handle` מטפל בו כמו ב-"home".
    #[cfg(target_os = "macos")]
    menu.append(
        &SubmenuBuilder::new(app, "מרכז העבודה המקומי")
            .item(&item("home-bar", "מעבר למרכז העבודה", None)?)
            .build()?,
    )?;
    #[cfg(not(target_os = "macos"))]
    menu.append(&item("home-bar", "מרכז העבודה המקומי", None)?)?;
    menu.append(&file.build()?)?;
    menu.append(&edit)?;
    menu.append(&view)?;
    menu.append(&help)?;
    Ok(menu)
}

pub fn handle(app: &AppHandle, event: MenuEvent) {
    let origin = app.state::<AppState>().origin.clone();
    // הכפתור שבשורת התפריט ("home-bar") והפריט שבתפריט "קובץ" ("home") עושים אותו דבר
    let id = match event.id().as_ref() {
        "home-bar" => "home",
        other => other,
    };
    match id {
        "new-window" => {
            let _ = window::create(app, None);
            return;
        }
        "faq" => {
            let _ = app.opener().open_url(format!("{origin}/faq"), None::<&str>);
            return;
        }
        "quit" => {
            close::quit(app);
            return;
        }
        _ => {}
    }
    let Some(win) = window::focused(app) else {
        if id == "home" {
            let _ = window::create(app, None);
        }
        return;
    };
    match id {
        "home" => {
            if let Ok(url) = Url::parse(&urls::workspace_url(&origin)) {
                let _ = win.navigate(url);
            }
        }
        "open-in-browser" => {
            if let Ok(url) = win.url() {
                if urls::classify_url(url.as_str(), &origin) == UrlKind::App && urls::is_same_origin(url.as_str(), &origin) {
                    let _ = app.opener().open_url(url.as_str(), None::<&str>);
                }
            }
        }
        "back" => {
            let _ = win.eval("history.back()");
        }
        "forward" => {
            let _ = win.eval("history.forward()");
        }
        "reload" => {
            let _ = win.reload();
        }
        "zoom-reset" | "zoom-in" | "zoom-out" => {
            let state = app.state::<AppState>();
            let mut zoom = state.zoom.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            let current = zoom.get(win.label()).copied().unwrap_or(1.0);
            let next = match id {
                "zoom-in" => (current + ZOOM_STEP).min(ZOOM_MAX),
                "zoom-out" => (current - ZOOM_STEP).max(ZOOM_MIN),
                _ => 1.0,
            };
            if win.set_zoom(next).is_ok() {
                zoom.insert(win.label().to_string(), next);
            }
        }
        "fullscreen" => {
            let _ = win.set_fullscreen(!win.is_fullscreen().unwrap_or(false));
        }
        "devtools" => {
            if win.is_devtools_open() {
                win.close_devtools();
            } else {
                win.open_devtools();
            }
        }
        _ => {}
    }
}
