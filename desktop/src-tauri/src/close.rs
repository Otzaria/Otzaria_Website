//! סגירת חלון ויציאה מהאפליקציה מכבדות את אזהרת "שינויים שלא נשמרו" של הדף.
//!
//! סגירת חלון ב-Tauri (X, ‏Alt+F4, ‏Cmd+W) הורסת את ה-webview בלי להריץ את beforeunload של
//! הדף, ולכן דף שמבקש להזהיר (למשל העורך המקומי כשהשמירה במכשיר נכשלה, או מסכי ניהול עם
//! שינויים שלא נשלחו לשרת) היה נסגר בשקט. כאן עוצרים את הסגירה, שואלים את הדף, ומחליטים:
//!
//! 1. מריצים בדף (רק באתר עצמו) סקריפט שמפעיל אירוע beforeunload מלאכותי וניתן לביטול, ומחזיר
//!    אם מטפל כלשהו ביטל אותו — אותו מבחן שהדפדפן עושה. התשובה חוזרת כערך ההחזרה של הסקריפט
//!    (`eval_with_callback`: ExecuteScript ב-WebView2, ‏evaluateJavaScript ב-WKWebView,
//!    ‏run_javascript ב-WebKitGTK), ולא דרך IPC — לאתר עדיין אין שום גישה ל-Tauri.
//! 2. הדף נקי (או שזה לא האתר: מסך "אין חיבור", התחברות Google) — נסגר מיד.
//! 3. הדף מבקש להזהיר — שואלים בחלון מערכת בעברית; "סגירה בכל זאת" סוגר, "ביטול" משאיר.
//! 4. הדף לא ענה בתוך PROBE_TIMEOUT (תקוע) — שואלים בנוסח אחר, כי אי אפשר לדעת אם יש בו
//!    שינויים. אם ה-webview בכלל לא יכול להריץ סקריפט (הדף הראשון עוד לא התחיל להיטען) —
//!    אין בו נתונים, ונסגר מיד.
//!
//! 5. סוגרים כמו לשונית בדפדפן: הדף עוזב (ניווט ל-about:blank), כך ש-pagehide האמיתי רץ —
//!    שם האתר שולח את מה שעוד לא הגיע לשרת (useAutoSave, ‏useDeferredActions), ובגלל זה הוא גם
//!    לא מזהיר ב-beforeunload כשיש שמירה בדרך. ה-beforeunload של העזיבה הזו מנוטרל (כבר שאלנו),
//!    ורק כשהדף התחלף החלון נהרס. בלי זה — destroy בלבד — pagehide לא רץ, והשמירה הזו אבדה בשקט.
//!
//! יציאה (תפריט "יציאה", ‏Cmd+Q) עוברת על כל החלונות: שאלה אחת אם יש באחד מהם שינויים,
//! וביטול משאיר את כולם פתוחים. בבדיקה העצמית (`--self-test`) לא מוצג חלון: ההחלטה נרשמת
//! בקובץ התוצאה והסגירה ממשיכה (ראו self_test.rs).
//!
//! למה לא ניווט אמיתי לדף "נסגר" כדי שהדפדפן ישאל בעצמו: WKWebView לא מציג שום שאלה
//! ב-beforeunload (ל-WKUIDelegate אין לכך API ציבורי), והנוסח ב-WebView2 תלוי בשפת המערכת.

use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Mutex};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, WebviewWindow, Window, WindowEvent};

use crate::urls::{self, UrlKind};
use crate::{self_test, AppState};

/// כמה מחכים לתשובת הדף. דף חי עונה בתוך אלפיות שנייה; זה רק לדף תקוע.
const PROBE_TIMEOUT: Duration = Duration::from_secs(2);
/// כמה מחכים שהדף יעזוב (pagehide ירוץ והמסמך יתחלף) לפני שהורסים את החלון בכל מקרה
const LEAVE_TIMEOUT: Duration = Duration::from_secs(3);

/// מה ענה הדף לשאלה "יש שינויים שלא נשמרו?"
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Probe {
    /// אף מטפל לא ביטל את beforeunload
    Clean,
    /// מטפל ביטל את beforeunload — הדף מבקש להזהיר
    Dirty,
    /// זה לא האתר (מסך "אין חיבור", התחברות Google) — אין בו נתונים של העורך
    Foreign,
    /// לא הגיעה תשובה, והסקריפט לא ירוץ (אין דף טעון, ה-webview נסגר, תשובה לא מובנת)
    NoAnswer,
    /// הסקריפט נשלח ולא חזר בזמן — הדף תקוע
    Timeout,
}

impl Probe {
    pub fn as_str(self) -> &'static str {
        match self {
            Probe::Clean => "clean",
            Probe::Dirty => "dirty",
            Probe::Foreign => "foreign",
            Probe::NoAnswer => "no-answer",
            Probe::Timeout => "timeout",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    Close,
    /// לשאול: יש שינויים שלא נשמרו
    AskUnsaved,
    /// לשאול: הדף לא מגיב, ואי אפשר לדעת
    AskUnresponsive,
}

impl Decision {
    pub fn as_str(self) -> &'static str {
        match self {
            Decision::Close => "close",
            Decision::AskUnsaved => "ask-unsaved",
            Decision::AskUnresponsive => "ask-unresponsive",
        }
    }
}

pub fn decide(probe: Probe) -> Decision {
    match probe {
        Probe::Dirty => Decision::AskUnsaved,
        Probe::Timeout => Decision::AskUnresponsive,
        Probe::Clean | Probe::Foreign | Probe::NoAnswer => Decision::Close,
    }
}

/// הסקריפט שרץ בדף. סינכרוני ומחזיר מחרוזת בלבד: WKWebView לא יודע להחזיר Promise, ו-wry
/// ממיר את הערך ל-JSON. דף שאינו האתר מחזיר 'foreign' בלי להפעיל אצלו דבר.
///
/// BeforeUnloadEvent (דרך createEvent — אין לו constructor) ולא Event רגיל, כדי שגם
/// `returnValue = 'טקסט'` ו-`onbeforeunload = () => 'טקסט'` ייחשבו בקשה להזהיר, כמו בדפדפן.
/// המטפלים באתר רק מבטלים את האירוע (preventDefault) — אין להם תופעות לוואי. useAutoSave
/// שולח את השמירה האחרונה ב-pagehide, לא ב-beforeunload.
pub fn probe_script(origin: &str) -> String {
    let origin = serde_json::Value::from(origin);
    format!(
        r#"(() => {{
  try {{
    if (location.origin !== {origin}) return 'foreign'
    let event
    try {{ event = document.createEvent('BeforeUnloadEvent'); event.initEvent('beforeunload', false, true) }}
    catch {{ event = new Event('beforeunload', {{ cancelable: true }}) }}
    window.dispatchEvent(event)
    const value = event.returnValue
    const warn = event.defaultPrevented || (typeof value === 'string' ? value !== '' : value === false)
    return warn ? 'dirty' : 'clean'
  }} catch (error) {{ return 'error' }}
}})()"#
    )
}

/// רץ בכל דף לפני הסקריפטים שלו (initialization_script, ראו window.rs): כשהדגל של LEAVE_SCRIPT
/// דלוק, עוצר את beforeunload לפני המאזינים של הדף. בלי זה WebView2 ו-WebKitGTK היו מציגים שאלה
/// משלהם על אותם שינויים, והעזיבה הייתה נתקעת עד LEAVE_TIMEOUT. pagehide לא נעצר.
///
/// חייב להירשם ראשון, ולא ברגע העזיבה: את beforeunload של הדפדפן Chromium שולח ישירות ל-window
/// (LocalDOMWindow::DispatchEvent), ושם המאזינים רצים לפי סדר ההרשמה גם אם ביקשו capture.
pub const LEAVE_GUARD_SCRIPT: &str =
    "addEventListener('beforeunload', event => { if (window[Symbol.for('otzaria.leaving')]) event.stopImmediatePropagation() }, { capture: true })";

/// עזיבת הדף אחרי שהוחלט לסגור: מדליק את הדגל של LEAVE_GUARD_SCRIPT ומנווט החוצה
pub const LEAVE_SCRIPT: &str = "window[Symbol.for('otzaria.leaving')] = true; location.replace('about:blank')";

/// האם אפשר לבקש מהדף לעזוב: רק כשהוא ענה (כלומר הוא האתר, טעון, ולא תקוע)
pub fn can_leave(probe: Probe) -> bool {
    matches!(probe, Probe::Clean | Probe::Dirty)
}

/// תשובת הסקריפט כפי ש-wry מחזיר אותה: מחרוזת JSON (‏"dirty"), או ריקה אם נזרקה שגיאה
pub fn parse_probe(raw: &str) -> Probe {
    match serde_json::from_str::<String>(raw.trim()).as_deref() {
        Ok("dirty") => Probe::Dirty,
        Ok("clean") => Probe::Clean,
        Ok("foreign") => Probe::Foreign,
        _ => Probe::NoAnswer,
    }
}

/// סגירת חלון אחד, או יציאה מהאפליקציה (כל החלונות)
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scope {
    Window,
    Quit { windows: usize },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Message {
    pub title: &'static str,
    pub body: String,
    pub confirm: &'static str,
    pub cancel: &'static str,
}

pub fn message(decision: Decision, scope: Scope) -> Message {
    let (confirm, consequence) = match scope {
        Scope::Window => ("סגירה בכל זאת", "סגירת החלון עכשיו עלולה לאבד אותם."),
        Scope::Quit { .. } => ("יציאה בכל זאת", "יציאה עכשיו עלולה לאבד אותם."),
    };
    let (title, situation) = if decision == Decision::AskUnresponsive {
        let situation = match scope {
            Scope::Window => "העמוד לא ענה, ולכן אי אפשר לדעת אם יש בו שינויים שעדיין לא נשמרו.".to_string(),
            Scope::Quit { windows } if windows > 1 => {
                format!("העמודים ב-{windows} חלונות לא ענו, ולכן אי אפשר לדעת אם יש בהם שינויים שעדיין לא נשמרו.")
            }
            Scope::Quit { .. } => "העמוד באחד החלונות לא ענה, ולכן אי אפשר לדעת אם יש בו שינויים שעדיין לא נשמרו.".to_string(),
        };
        ("העמוד לא מגיב", situation)
    } else {
        let place = match scope {
            Scope::Window => "בעמוד הזה".to_string(),
            Scope::Quit { windows } if windows > 1 => format!("ב-{windows} חלונות"),
            Scope::Quit { .. } => "באחד החלונות".to_string(),
        };
        ("יש שינויים שלא נשמרו", format!("{place} יש שינויים שעדיין לא נשמרו."))
    };
    Message { title, body: format!("{situation} {consequence}"), confirm, cancel: "ביטול" }
}

/// ביציאה: על מה שואלים (אם בכלל) — החלון הראשון שצריך לשאול עליו, וההחלטה שקובעת את הנוסח.
/// "שינויים שלא נשמרו" גובר על "לא מגיב", והמספר כולל את כל החלונות שצריך לשאול עליהם.
pub fn quit_question(decisions: &[Decision]) -> Option<(usize, Decision, usize)> {
    let count = decisions.iter().filter(|decision| **decision != Decision::Close).count();
    let kind = if decisions.contains(&Decision::AskUnsaved) {
        Decision::AskUnsaved
    } else if decisions.contains(&Decision::AskUnresponsive) {
        Decision::AskUnresponsive
    } else {
        return None;
    };
    let first = decisions.iter().position(|decision| *decision == kind)?;
    Some((first, kind, count))
}

// ---------------------------------------------------------------------------------------
// החיבור ל-Tauri

/// חלונות שבדיקת הסגירה שלהם כבר רצה (לחיצה כפולה על X לא פותחת שאלה שנייה)
static CLOSING: Mutex<Option<HashSet<String>>> = Mutex::new(None);
static QUITTING: AtomicBool = AtomicBool::new(false);

fn begin_closing(label: &str) -> bool {
    let mut closing = CLOSING.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    closing.get_or_insert_with(HashSet::new).insert(label.to_string())
}

fn end_closing(label: &str) {
    let mut closing = CLOSING.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some(closing) = closing.as_mut() {
        closing.remove(label);
    }
}

/// מחובר ב-main.rs ל-Builder::on_window_event. ה-webview נהרס רק אחרי ההחלטה (destroy, שלא
/// שולח CloseRequested שוב).
pub fn on_window_event(window: &Window, event: &WindowEvent) {
    let WindowEvent::CloseRequested { api, .. } = event else { return };
    api.prevent_close();
    let label = window.label().to_string();
    if !begin_closing(&label) {
        return;
    }
    let app = window.app_handle().clone();
    std::thread::spawn(move || {
        if let Some(window) = app.get_webview_window(&label) {
            let started = Instant::now();
            let probe = ask_pages(&app, std::slice::from_ref(&window))[0];
            let decision = decide(probe);
            if confirm(&app, &window, decision, Scope::Window, probe, started) {
                let left = leave(std::slice::from_ref(&window), &[probe]);
                self_test::record_leave(&app, left);
                let _ = window.destroy();
            }
        }
        end_closing(&label);
    });
}

/// תפריט "יציאה" (וב-macOS ‏Cmd+Q): כל החלונות, ושאלה אחת לכולם
pub fn quit(app: &AppHandle) {
    if QUITTING.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let started = Instant::now();
        let mut windows: Vec<WebviewWindow> = app.webview_windows().into_values().collect();
        windows.sort_by(|a, b| a.label().cmp(b.label()));
        let probes = ask_pages(&app, &windows);
        let decisions: Vec<Decision> = probes.iter().map(|probe| decide(*probe)).collect();
        let proceed = match quit_question(&decisions) {
            None => {
                self_test::record_close(&app, "quit", Decision::Close, probes.first().copied().unwrap_or(Probe::NoAnswer), started);
                true
            }
            Some((index, decision, count)) => {
                let window = &windows[index];
                let _ = window.unminimize();
                let _ = window.set_focus();
                confirm(&app, window, decision, Scope::Quit { windows: count }, probes[index], started)
            }
        };
        if proceed {
            let left = leave(&windows, &probes);
            self_test::record_leave(&app, left);
            app.exit(0);
        }
        QUITTING.store(false, Ordering::SeqCst);
    });
}

/// שואל את כל הדפים במקביל, ומחכה לכולם עד PROBE_TIMEOUT לכל היותר
fn ask_pages(app: &AppHandle, windows: &[WebviewWindow]) -> Vec<Probe> {
    let origin = app.state::<AppState>().origin.clone();
    let script = probe_script(&origin);
    let pending: Vec<Result<mpsc::Receiver<String>, Probe>> = windows
        .iter()
        .map(|window| {
            let ours = window
                .url()
                .is_ok_and(|url| urls::classify_url(url.as_str(), &origin) == UrlKind::App && urls::is_same_origin(url.as_str(), &origin));
            if !ours {
                return Err(Probe::Foreign);
            }
            // הערוץ נסגר בלי תשובה אם ה-callback נזרק בלי לרוץ (wry זורק אותו כשאין עדיין דף
            // טעון, או כשה-webview נסגר) — מבחינים כך בין "אין דף" לבין "דף תקוע"
            let (tx, rx) = mpsc::channel();
            match window.eval_with_callback(script.clone(), move |raw| {
                let _ = tx.send(raw);
            }) {
                Ok(()) => Ok(rx),
                Err(_) => Err(Probe::NoAnswer),
            }
        })
        .collect();
    let deadline = Instant::now() + PROBE_TIMEOUT;
    pending
        .into_iter()
        .map(|pending| match pending {
            Err(probe) => probe,
            Ok(rx) => match rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
                Ok(raw) => parse_probe(&raw),
                Err(mpsc::RecvTimeoutError::Timeout) => Probe::Timeout,
                Err(mpsc::RecvTimeoutError::Disconnected) => Probe::NoAnswer,
            },
        })
        .collect()
}

/// מבקש מכל דף שענה לעזוב, ומחכה (עד LEAVE_TIMEOUT) שכולם התחלפו ב-about:blank — אז pagehide
/// כבר רץ בכולם. רץ בחוט של הסגירה, לא בחוט הראשי (url() ממתין לחוט הראשי). מחזיר אם כל הדפים
/// שהתבקשו לעזוב אכן עזבו בזמן.
fn leave(windows: &[WebviewWindow], probes: &[Probe]) -> bool {
    let leaving: Vec<&WebviewWindow> = windows
        .iter()
        .zip(probes)
        .filter(|(window, probe)| can_leave(**probe) && window.eval(LEAVE_SCRIPT).is_ok())
        .map(|(window, _)| window)
        .collect();
    let deadline = Instant::now() + LEAVE_TIMEOUT;
    leaving.into_iter().all(|window| loop {
        if window.url().is_ok_and(|url| url.scheme() == "about") {
            break true;
        }
        if Instant::now() >= deadline {
            break false;
        }
        std::thread::sleep(Duration::from_millis(20));
    })
}

/// true = להמשיך בסגירה. בבדיקה העצמית לא שואלים: רושמים את ההחלטה וממשיכים.
fn confirm(app: &AppHandle, window: &WebviewWindow, decision: Decision, scope: Scope, probe: Probe, started: Instant) -> bool {
    let what = match scope {
        Scope::Window => "window",
        Scope::Quit { .. } => "quit",
    };
    if self_test::record_close(app, what, decision, probe, started) || decision == Decision::Close {
        return true;
    }
    dialog::ask(app, window, &message(decision, scope))
}

#[cfg(windows)]
mod dialog {
    //! TaskDialog עם פריסה מימין לשמאל (TDF_RTL_LAYOUT) וכפתורים בעברית. נטען דינמית: הפונקציה
    //! קיימת רק ב-comctl32 גרסה 6 (שה-manifest של Tauri מבקש); בלעדיה — MessageBox מימין לשמאל.
    use tauri::{AppHandle, WebviewWindow};
    use windows::core::{s, w, BOOL, HRESULT, PCWSTR};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
    use windows::Win32::UI::Controls::{
        TASKDIALOGCONFIG, TASKDIALOGCONFIG_0, TASKDIALOG_BUTTON, TDF_ALLOW_DIALOG_CANCELLATION, TDF_POSITION_RELATIVE_TO_WINDOW,
        TDF_RTL_LAYOUT, TD_WARNING_ICON,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        MessageBoxW, IDOK, MB_DEFBUTTON2, MB_ICONWARNING, MB_OKCANCEL, MB_RIGHT, MB_RTLREADING,
    };

    use super::Message;

    const CONFIRM_ID: i32 = 1000;
    const CANCEL_ID: i32 = 1001;

    type TaskDialogIndirect = unsafe extern "system" fn(*const TASKDIALOGCONFIG, *mut i32, *mut i32, *mut BOOL) -> HRESULT;

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// רץ בחוט של בדיקת הסגירה (לא בחוט הראשי, שממשיך לצייר את החלון). החלון של האפליקציה
    /// הוא הבעלים של השאלה, ולכן הוא מושבת עד שעונים.
    pub fn ask(_app: &AppHandle, window: &WebviewWindow, message: &Message) -> bool {
        let owner = window.hwnd().unwrap_or_default();
        let app_title = wide(crate::window::TITLE);
        let title = wide(message.title);
        let body = wide(&message.body);
        let confirm = wide(message.confirm);
        let cancel = wide(message.cancel);
        unsafe {
            let task_dialog = LoadLibraryW(w!("comctl32.dll"))
                .ok()
                .and_then(|module| GetProcAddress(module, s!("TaskDialogIndirect")))
                .map(|address| std::mem::transmute::<_, TaskDialogIndirect>(address));
            let Some(task_dialog) = task_dialog else { return message_box(owner, &app_title, message) };
            let buttons = [
                TASKDIALOG_BUTTON { nButtonID: CONFIRM_ID, pszButtonText: PCWSTR(confirm.as_ptr()) },
                TASKDIALOG_BUTTON { nButtonID: CANCEL_ID, pszButtonText: PCWSTR(cancel.as_ptr()) },
            ];
            let config = TASKDIALOGCONFIG {
                cbSize: std::mem::size_of::<TASKDIALOGCONFIG>() as u32,
                hwndParent: owner,
                dwFlags: TDF_RTL_LAYOUT | TDF_ALLOW_DIALOG_CANCELLATION | TDF_POSITION_RELATIVE_TO_WINDOW,
                pszWindowTitle: PCWSTR(app_title.as_ptr()),
                Anonymous1: TASKDIALOGCONFIG_0 { pszMainIcon: TD_WARNING_ICON },
                pszMainInstruction: PCWSTR(title.as_ptr()),
                pszContent: PCWSTR(body.as_ptr()),
                cButtons: buttons.len() as u32,
                pButtons: buttons.as_ptr(),
                // ברירת המחדל (Enter) — ביטול, כמו בכל שאלה שעלולה לאבד נתונים
                nDefaultButton: CANCEL_ID,
                ..Default::default()
            };
            let mut pressed = 0;
            let result = task_dialog(&config, &mut pressed, std::ptr::null_mut(), std::ptr::null_mut());
            if result.is_err() {
                return message_box(owner, &app_title, message);
            }
            // Esc וכפתור הסגירה של השאלה מחזירים IDCANCEL — כמו "ביטול"
            pressed == CONFIRM_ID
        }
    }

    /// גיבוי בלי comctl32 גרסה 6: הכפתורים הם "אישור"/"ביטול" בשפת המערכת
    unsafe fn message_box(owner: HWND, app_title: &[u16], message: &Message) -> bool {
        let text = wide(&format!("{}\n\n{}\n\n\"אישור\" = {}", message.title, message.body, message.confirm));
        let owner = (!owner.is_invalid()).then_some(owner);
        unsafe {
            MessageBoxW(owner, PCWSTR(text.as_ptr()), PCWSTR(app_title.as_ptr()), MB_OKCANCEL | MB_ICONWARNING | MB_DEFBUTTON2 | MB_RTLREADING | MB_RIGHT)
                == IDOK
        }
    }
}

#[cfg(not(windows))]
mod dialog {
    //! NSAlert (כגיליון על החלון) ב-macOS, ‏GtkMessageDialog ב-Linux — דרך rfd, כמו
    //! tauri-plugin-dialog (שלא משתמשים בו: הוא מחליף את window.alert ו-window.confirm בכל דף
    //! בגרסה שקוראת ל-IPC, וכך היה שובר את confirm() באתר, שאין לו הרשאות).
    use tauri::{AppHandle, WebviewWindow};

    use super::Message;

    pub fn ask(app: &AppHandle, window: &WebviewWindow, message: &Message) -> bool {
        let (tx, rx) = std::sync::mpsc::channel();
        let parent = window.clone();
        let (title, body, confirm, cancel) = (message.title.to_string(), message.body.clone(), message.confirm.to_string(), message.cancel.to_string());
        let confirm_text = confirm.clone();
        // rfd יוצר את חלון השאלה בחוט הראשי (חובה ב-AppKit), ומחכים לתשובה כאן
        let started = app.run_on_main_thread(move || {
            let answer = rfd::AsyncMessageDialog::new()
                .set_level(rfd::MessageLevel::Warning)
                .set_title(title)
                .set_description(body)
                .set_buttons(rfd::MessageButtons::OkCancelCustom(confirm, cancel))
                .set_parent(&parent)
                .show();
            let _ = tx.send(answer);
        });
        if started.is_err() {
            return false;
        }
        let Ok(answer) = rx.recv() else { return false };
        // ב-Linux rfd מחזיר Ok/Cancel גם לכפתורים בהתאמה אישית; ב-macOS — Custom(הטקסט)
        match tauri::async_runtime::block_on(answer) {
            rfd::MessageDialogResult::Ok => true,
            rfd::MessageDialogResult::Custom(text) => text == confirm_text,
            _ => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decide_asks_only_when_the_page_warns_or_hangs() {
        assert_eq!(decide(Probe::Dirty), Decision::AskUnsaved);
        assert_eq!(decide(Probe::Timeout), Decision::AskUnresponsive);
        assert_eq!(decide(Probe::Clean), Decision::Close);
        assert_eq!(decide(Probe::Foreign), Decision::Close);
        assert_eq!(decide(Probe::NoAnswer), Decision::Close);
    }

    #[test]
    fn parse_probe_reads_the_json_string_wry_returns() {
        assert_eq!(parse_probe("\"dirty\""), Probe::Dirty);
        assert_eq!(parse_probe(" \"clean\"\n"), Probe::Clean);
        assert_eq!(parse_probe("\"foreign\""), Probe::Foreign);
        // שגיאה בסקריפט: WebView2 מחזיר מחרוזת ריקה, WebKitGTK ‏"" — אין תשובה
        assert_eq!(parse_probe(""), Probe::NoAnswer);
        assert_eq!(parse_probe("\"error\""), Probe::NoAnswer);
        assert_eq!(parse_probe("null"), Probe::NoAnswer);
        assert_eq!(parse_probe("dirty"), Probe::NoAnswer);
        assert_eq!(parse_probe("true"), Probe::NoAnswer);
    }

    #[test]
    fn probe_script_checks_the_origin_and_never_returns_a_promise() {
        let script = probe_script("https://otzaria.org");
        assert!(script.contains(r#"location.origin !== "https://otzaria.org""#));
        assert!(script.contains("createEvent('BeforeUnloadEvent')"));
        assert!(script.contains("defaultPrevented"));
        assert!(!script.contains("async") && !script.contains("await"));
        // origin עם גרש לא שובר את הסקריפט (מקודד כמחרוזת JSON)
        assert!(probe_script("https://a'b.org").contains(r#""https://a'b.org""#));
    }

    #[test]
    fn only_a_page_that_answered_is_asked_to_leave() {
        assert!(can_leave(Probe::Clean));
        assert!(can_leave(Probe::Dirty));
        assert!(!can_leave(Probe::Foreign));
        assert!(!can_leave(Probe::NoAnswer));
        assert!(!can_leave(Probe::Timeout));
        // המשתיק נרשם מראש ופועל רק אחרי שהעזיבה הדליקה את הדגל
        let flag = "window[Symbol.for('otzaria.leaving')]";
        assert!(LEAVE_GUARD_SCRIPT.contains(&format!("if ({flag}) event.stopImmediatePropagation()")));
        assert!(LEAVE_SCRIPT.starts_with(&format!("{flag} = true;")));
        assert!(LEAVE_SCRIPT.ends_with("location.replace('about:blank')"));
    }

    #[test]
    fn quit_question_prefers_unsaved_and_counts_every_window_to_ask_about() {
        assert_eq!(quit_question(&[]), None);
        assert_eq!(quit_question(&[Decision::Close, Decision::Close]), None);
        assert_eq!(quit_question(&[Decision::Close, Decision::AskUnsaved]), Some((1, Decision::AskUnsaved, 1)));
        assert_eq!(
            quit_question(&[Decision::AskUnresponsive, Decision::Close, Decision::AskUnsaved, Decision::AskUnsaved]),
            Some((2, Decision::AskUnsaved, 3))
        );
        assert_eq!(quit_question(&[Decision::Close, Decision::AskUnresponsive]), Some((1, Decision::AskUnresponsive, 1)));
    }

    #[test]
    fn messages_are_in_hebrew_and_match_the_action() {
        let window = message(Decision::AskUnsaved, Scope::Window);
        assert_eq!(window.title, "יש שינויים שלא נשמרו");
        assert_eq!(window.confirm, "סגירה בכל זאת");
        assert_eq!(window.cancel, "ביטול");
        assert!(window.body.starts_with("בעמוד הזה יש שינויים"));
        assert!(window.body.contains("סגירת החלון"));

        let quit_many = message(Decision::AskUnsaved, Scope::Quit { windows: 3 });
        assert_eq!(quit_many.confirm, "יציאה בכל זאת");
        assert!(quit_many.body.starts_with("ב-3 חלונות יש שינויים"));
        assert!(message(Decision::AskUnsaved, Scope::Quit { windows: 1 }).body.starts_with("באחד החלונות"));

        let hung = message(Decision::AskUnresponsive, Scope::Window);
        assert_eq!(hung.title, "העמוד לא מגיב");
        assert!(hung.body.starts_with("העמוד לא ענה"));
        assert!(hung.body.ends_with("סגירת החלון עכשיו עלולה לאבד אותם."));
        assert!(message(Decision::AskUnresponsive, Scope::Quit { windows: 2 }).body.starts_with("העמודים ב-2 חלונות לא ענו"));
        assert!(message(Decision::AskUnresponsive, Scope::Quit { windows: 1 }).body.starts_with("העמוד באחד החלונות לא ענה"));
    }
}
