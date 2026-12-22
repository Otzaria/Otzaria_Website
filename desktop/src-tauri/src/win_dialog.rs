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
