//! חלונות הודעה של Windows מימין לשמאל, משותפים לשאלת הסגירה (close.rs) ולהודעות השגיאה
//! בהפעלה (fatal.rs).
//!
//! TaskDialog עם פריסה מימין לשמאל (TDF_RTL_LAYOUT) וכפתורים בעברית. הפונקציה נטענת דינמית:
//! היא קיימת רק ב-comctl32 גרסה 6 (שה-manifest של Tauri מבקש). בלעדיה — `None`, והקורא מציג
//! MessageBox מימין לשמאל (`message_box`) עם הכפתורים הרגילים של המערכת.

use windows::core::{s, w, BOOL, HRESULT, PCWSTR};
use windows::Win32::Foundation::HWND;
use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
use windows::Win32::UI::Controls::{
    TASKDIALOGCONFIG, TASKDIALOGCONFIG_0, TASKDIALOG_BUTTON, TASKDIALOG_FLAGS, TDF_ALLOW_DIALOG_CANCELLATION,
    TDF_POSITION_RELATIVE_TO_WINDOW, TDF_RTL_LAYOUT,
};
pub use windows::Win32::UI::Controls::{TD_ERROR_ICON, TD_WARNING_ICON};
use windows::Win32::UI::WindowsAndMessaging::{
    MessageBoxW, MB_RIGHT, MB_RTLREADING, MB_SETFOREGROUND, MESSAGEBOX_RESULT, MESSAGEBOX_STYLE,
};

type TaskDialogIndirect = unsafe extern "system" fn(*const TASKDIALOGCONFIG, *mut i32, *mut i32, *mut BOOL) -> HRESULT;

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

pub struct Button<'a> {
    pub id: i32,
    pub text: &'a str,
}

pub struct TaskDialog<'a> {
    /// החלון שהשאלה שייכת לו (מושבת עד שעונים). None — לפני שיש חלון
    pub owner: Option<HWND>,
    /// TD_WARNING_ICON או TD_ERROR_ICON
    pub icon: PCWSTR,
    /// השורה המודגשת בראש החלון
    pub instruction: Option<&'a str>,
    pub content: &'a str,
    pub buttons: &'a [Button<'a>],
    /// הכפתור שנלחץ ב-Enter
    pub default_button: i32,
}

/// מציג את החלון ומחזיר את מזהה הכפתור שנלחץ (Esc וכפתור הסגירה של החלון מחזירים IDCANCEL).
/// `None` — TaskDialog אינו זמין או נכשל, והקורא מציג `message_box` במקומו.
pub fn task_dialog(dialog: &TaskDialog) -> Option<i32> {
    let owner = dialog.owner.filter(|owner| !owner.is_invalid());
    let app_title = wide(crate::window::TITLE);
    let instruction = dialog.instruction.map(wide);
    let content = wide(dialog.content);
    let labels: Vec<Vec<u16>> = dialog.buttons.iter().map(|button| wide(button.text)).collect();
    let buttons: Vec<TASKDIALOG_BUTTON> = dialog
        .buttons
        .iter()
        .zip(&labels)
        .map(|(button, label)| TASKDIALOG_BUTTON { nButtonID: button.id, pszButtonText: PCWSTR(label.as_ptr()) })
        .collect();
    let mut flags: TASKDIALOG_FLAGS = TDF_RTL_LAYOUT | TDF_ALLOW_DIALOG_CANCELLATION;
    if owner.is_some() {
        flags |= TDF_POSITION_RELATIVE_TO_WINDOW;
    }
    unsafe {
        let task_dialog = LoadLibraryW(w!("comctl32.dll"))
            .ok()
            .and_then(|module| GetProcAddress(module, s!("TaskDialogIndirect")))
            .map(|address| std::mem::transmute::<_, TaskDialogIndirect>(address))?;
        let config = TASKDIALOGCONFIG {
            cbSize: std::mem::size_of::<TASKDIALOGCONFIG>() as u32,
            hwndParent: owner.unwrap_or_default(),
            dwFlags: flags,
            pszWindowTitle: PCWSTR(app_title.as_ptr()),
            Anonymous1: TASKDIALOGCONFIG_0 { pszMainIcon: dialog.icon },
            pszMainInstruction: instruction.as_ref().map_or(PCWSTR::null(), |text| PCWSTR(text.as_ptr())),
            pszContent: PCWSTR(content.as_ptr()),
            cButtons: buttons.len() as u32,
            pButtons: buttons.as_ptr(),
            nDefaultButton: dialog.default_button,
            ..Default::default()
        };
        let mut pressed = 0;
        task_dialog(&config, &mut pressed, std::ptr::null_mut(), std::ptr::null_mut()).ok().ok()?;
        Some(pressed)
    }
}

/// גיבוי בלי comctl32 גרסה 6: MessageBox מימין לשמאל, עם הכפתורים של המערכת לפי `style`
pub fn message_box(owner: Option<HWND>, text: &str, style: MESSAGEBOX_STYLE) -> MESSAGEBOX_RESULT {
    let owner = owner.filter(|owner| !owner.is_invalid());
    let text = wide(text);
    let app_title = wide(crate::window::TITLE);
    unsafe {
        MessageBoxW(
            owner,
            PCWSTR(text.as_ptr()),
            PCWSTR(app_title.as_ptr()),
            style | MB_RTLREADING | MB_RIGHT | MB_SETFOREGROUND,
        )
    }
}

/// חלון "נא להמתין" בלי כפתור פעיל: TaskDialog עם פס התקדמות נע (marquee), שרץ בחוט משלו
/// ונסגר רק מהקוד (`Progress::close`). כפתור "סגירה" מוצג מושבת — המשתמש לא יכול לסגור אותו.
pub struct Progress {
    state: std::sync::Arc<ProgressState>,
    thread: Option<std::thread::JoinHandle<()>>,
}

#[derive(Default)]
struct ProgressState {
    /// הקוד ביקש לסגור
    done: std::sync::atomic::AtomicBool,
    /// החלון הופיע (TDN_CREATED)
    shown: std::sync::atomic::AtomicBool,
}

impl Progress {
    /// מציג את החלון ומחזיר מיד. אם TaskDialog אינו זמין — לא מוצג דבר (`was_shown` = false).
    pub fn show(instruction: String, content: String) -> Progress {
        let state = std::sync::Arc::new(ProgressState::default());
        let shared = state.clone();
        let thread = std::thread::spawn(move || run_progress(&shared, &instruction, &content));
        // מחכים קצת שהחלון יופיע, כדי שהקורא יוכל להעלים את החלון הקודם בלי רגע של "כלום"
        let started = std::time::Instant::now();
        while !state.shown.load(std::sync::atomic::Ordering::SeqCst)
            && !thread.is_finished()
            && started.elapsed() < std::time::Duration::from_secs(2)
        {
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        Progress { state, thread: Some(thread) }
    }

    pub fn was_shown(&self) -> bool {
        self.state.shown.load(std::sync::atomic::Ordering::SeqCst)
    }

    /// סוגר את החלון ומחכה שייעלם
    pub fn close(mut self) {
        self.state.done.store(true, std::sync::atomic::Ordering::SeqCst);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

fn run_progress(state: &ProgressState, instruction: &str, content: &str) {
    use windows::Win32::UI::Controls::{TDCBF_CLOSE_BUTTON, TDF_CALLBACK_TIMER, TDF_SHOW_MARQUEE_PROGRESS_BAR, TD_INFORMATION_ICON};
    let app_title = wide(crate::window::TITLE);
    let instruction = wide(instruction);
    let content = wide(content);
    unsafe {
        let Some(task_dialog) = LoadLibraryW(w!("comctl32.dll"))
            .ok()
            .and_then(|module| GetProcAddress(module, s!("TaskDialogIndirect")))
            .map(|address| std::mem::transmute::<_, TaskDialogIndirect>(address))
        else {
            return;
        };
        let config = TASKDIALOGCONFIG {
            cbSize: std::mem::size_of::<TASKDIALOGCONFIG>() as u32,
            dwFlags: TDF_RTL_LAYOUT | TDF_SHOW_MARQUEE_PROGRESS_BAR | TDF_CALLBACK_TIMER,
            dwCommonButtons: TDCBF_CLOSE_BUTTON,
            pszWindowTitle: PCWSTR(app_title.as_ptr()),
            Anonymous1: TASKDIALOGCONFIG_0 { pszMainIcon: TD_INFORMATION_ICON },
            pszMainInstruction: PCWSTR(instruction.as_ptr()),
            pszContent: PCWSTR(content.as_ptr()),
            pfCallback: Some(progress_callback),
            lpCallbackData: state as *const ProgressState as isize,
            ..Default::default()
        };
        let _ = task_dialog(&config, std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut());
    }
}

/// רץ בחוט של החלון. TDN_TIMER מגיע בערך כל 200 אלפיות שנייה: שם בודקים אם לסגור.
unsafe extern "system" fn progress_callback(
    hwnd: HWND,
    msg: windows::Win32::UI::Controls::TASKDIALOG_NOTIFICATIONS,
    _wparam: windows::Win32::Foundation::WPARAM,
    _lparam: windows::Win32::Foundation::LPARAM,
    data: isize,
) -> HRESULT {
    use std::sync::atomic::Ordering;
    use windows::Win32::Foundation::{LPARAM, S_FALSE, S_OK, WPARAM};
    use windows::Win32::UI::Controls::{
        TDM_CLICK_BUTTON, TDM_ENABLE_BUTTON, TDM_SET_PROGRESS_BAR_MARQUEE, TDN_BUTTON_CLICKED, TDN_CREATED, TDN_TIMER,
    };
    use windows::Win32::UI::WindowsAndMessaging::{SendMessageW, IDCLOSE};
    // SAFETY: lpCallbackData מצביע ל-ProgressState שחי (ב-Arc) עד שהחוט של החלון מסתיים
    let state = unsafe { &*(data as *const ProgressState) };
    let close_button = WPARAM(IDCLOSE.0 as usize);
    unsafe {
        match msg {
            TDN_CREATED => {
                SendMessageW(hwnd, TDM_ENABLE_BUTTON.0 as u32, Some(close_button), Some(LPARAM(0)));
                SendMessageW(hwnd, TDM_SET_PROGRESS_BAR_MARQUEE.0 as u32, Some(WPARAM(1)), Some(LPARAM(30)));
                state.shown.store(true, Ordering::SeqCst);
            }
            TDN_TIMER if state.done.load(Ordering::SeqCst) => {
                SendMessageW(hwnd, TDM_ENABLE_BUTTON.0 as u32, Some(close_button), Some(LPARAM(1)));
                SendMessageW(hwnd, TDM_CLICK_BUTTON.0 as u32, Some(close_button), Some(LPARAM(0)));
            }
            // הכפתור נסגר רק כשהקוד ביקש (ולא, למשל, ב-Enter)
            TDN_BUTTON_CLICKED => return if state.done.load(Ordering::SeqCst) { S_OK } else { S_FALSE },
            _ => {}
        }
    }
    S_OK
}
