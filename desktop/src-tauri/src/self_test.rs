//! בדיקה עצמית ל-CI: `--self-test=<קובץ>` מריץ את האפליקציה האמיתית (אותו webview, אותן
//! הגדרות) ובודק שהיכולות שהעריכה בלי רשת נשענת עליהן עובדות בפועל — Service Worker,
//! Cache Storage, Web Locks, localStorage ועוד — או שמסך "אין חיבור" מופיע כשאין שרת.
//! התוצאה נכתבת לקובץ JSON, והאפליקציה נסגרת. אין כאן IPC: הדף מדווח בניווט לכתובת
//! "מלכודת" (urls::SELF_TEST_HOST) שהאפליקציה עוצרת וקוראת.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use tauri::{AppHandle, Manager, Url};

use crate::AppState;

const TIMEOUT: Duration = Duration::from_secs(150);
static REPORTED: AtomicBool = AtomicBool::new(false);

pub fn requested(args: &[String]) -> Option<PathBuf> {
    args.iter()
        .find_map(|arg| arg.strip_prefix("--self-test="))
        .filter(|path| !path.is_empty())
        .map(PathBuf::from)
}

fn report(app: &AppHandle, result: serde_json::Value) {
    let Some(path) = app.try_state::<AppState>().and_then(|state| state.self_test.clone()) else { return };
    if REPORTED.swap(true, Ordering::SeqCst) {
        return;
    }
    let _ = std::fs::write(&path, serde_json::to_vec_pretty(&result).unwrap_or_default());
    app.exit(0);
}

pub fn start_watchdog(app: AppHandle, path: PathBuf) {
    std::thread::spawn(move || {
        std::thread::sleep(TIMEOUT);
        if !REPORTED.swap(true, Ordering::SeqCst) {
            let _ = std::fs::write(&path, br#"{"kind":"timeout"}"#);
            app.exit(2);
            std::thread::sleep(Duration::from_secs(5));
            std::process::exit(2);
        }
    });
}

/// הדף ניווט ל-https://otzaria-self-test.invalid/?r=<json>
pub fn report_probe(app: &AppHandle, url: &Url) {
    let raw = url.query_pairs().find(|(key, _)| key == "r").map(|(_, value)| value.into_owned());
    let result = raw
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
        .unwrap_or(serde_json::Value::Null);
    report(app, serde_json::json!({ "kind": "probe", "result": result }));
}

/// מסך "אין חיבור" (web/offline.html) הופיע
pub fn observe_title(app: &AppHandle, title: &str) {
    if title.starts_with("אין חיבור") {
        report(app, serde_json::json!({ "kind": "offline" }));
    }
}

/// רץ בכל דף של האתר. בודק את מה ש-src/lib/offlineBooks צריך (offlineSupported ועוד),
/// רושם את ה-Service Worker האמיתי ומחכה שיופעל.
pub fn probe_script(origin: &str) -> String {
    let origin = serde_json::Value::from(origin);
    format!(
        r#"(() => {{
  if (location.origin !== {origin} || window.__otzariaSelfTest) return
  window.__otzariaSelfTest = true
  const attempt = async (r, key, fn) => {{ try {{ r[key] = await fn() }} catch (error) {{ r[key] = false; r[key + 'Error'] = String(error) }} }}
  addEventListener('load', async () => {{
    const r = {{
      url: location.href, userAgent: navigator.userAgent, secureContext: isSecureContext,
      serviceWorker: 'serviceWorker' in navigator, caches: 'caches' in window, locks: Boolean(navigator.locks),
      randomUUID: Boolean(crypto.randomUUID), indexedDB: 'indexedDB' in window, desktopMarker: Boolean(window.otzariaDesktop),
    }}
    await attempt(r, 'localStorage', () => {{ localStorage.setItem('__self_test', '1'); const ok = localStorage.getItem('__self_test') === '1'; localStorage.removeItem('__self_test'); return ok }})
    await attempt(r, 'cacheRoundTrip', async () => {{
      const cache = await caches.open('otzaria-self-test')
      await cache.put('/__self-test', new Response('ok'))
      const ok = (await (await cache.match('/__self-test')).text()) === 'ok'
      await caches.delete('otzaria-self-test')
      return ok
    }})
    await attempt(r, 'locksWork', () => navigator.locks.request('otzaria-self-test', async () => true))
    await attempt(r, 'serviceWorkerActive', async () => {{
      const registration = await navigator.serviceWorker.register('/library/books/offline-worker.js', {{ scope: '/library/books/', updateViaCache: 'none' }})
      const worker = registration.installing || registration.waiting || registration.active
      if (worker.state !== 'activated') await new Promise((resolve, reject) => {{
        worker.addEventListener('statechange', () => {{
          if (worker.state === 'activated') resolve()
          if (worker.state === 'redundant') reject(new Error('redundant'))
        }})
        setTimeout(() => reject(new Error('timeout: ' + worker.state)), 30000)
      }})
      return true
    }})
    // לידיעה בלבד (לא תנאי): האתר מבקש אחסון קבוע אחרי הכנת עמוד (src/lib/offlineBooks/prepare.js)
    await attempt(r, 'storagePersist', () => navigator.storage.persist())
    await attempt(r, 'storagePersisted', () => navigator.storage.persisted())
    location.href = 'https://otzaria-self-test.invalid/?r=' + encodeURIComponent(JSON.stringify(r))
  }}, {{ once: true }})
}})()"#
    )
}
