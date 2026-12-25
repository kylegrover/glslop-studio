//! Why the studio last stopped, and getting the page back when its process dies.
//!
//! `last-run.json` is written at start and gets an `end` on the way out. If the next start finds no
//! `end`, the last run crashed, was killed, or the computer went down. `viewer.state` reports it, so an
//! agent whose call was cut off can tell an update from a crash.

use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Manager;

/// When the page process died, to stop a page that keeps dying from reloading forever.
#[derive(Default)]
pub struct Crashes(Mutex<Vec<u64>>);

pub fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn file() -> PathBuf {
    crate::config_dir().join("last-run.json")
}

fn read(f: &Path) -> Option<Value> {
    serde_json::from_str(&fs::read_to_string(f).ok()?).ok()
}

/// Starts this run's record and returns the previous run: { version, startedAt, endedAt, end }.
pub fn begin(version: &str) -> Option<Value> {
    begin_in(&file(), version, std::process::id())
}

fn begin_in(f: &Path, version: &str, pid: u32) -> Option<Value> {
    let last = read(f).map(|v| {
        let end = v["end"].as_str().unwrap_or("unexpected");
        json!({ "version": v["version"], "startedAt": v["startedAt"], "endedAt": v["endedAt"], "end": end })
    });
    let _ = fs::write(f, json!({ "pid": pid, "version": version, "startedAt": now() }).to_string());
    last
}

/// Notes why this run is ending. The first reason stays, so an update's restart is still an update.
pub fn ending(why: &str) {
    ending_in(&file(), Some(why), std::process::id());
}

fn ending_in(f: &Path, why: Option<&str>, pid: u32) {
    let Some(mut v) = read(f).filter(|v| v["pid"] == pid) else { return };
    if why.is_some() && v["end"].is_string() {
        return;
    }
    v["end"] = json!(why);
    v["endedAt"] = json!(why.map(|_| now()));
    let _ = fs::write(f, v.to_string());
}

/// Call right before starting the next studio. Windows hands a new process every handle marked
/// inheritable, and the bridge's open connections are: the new studio would keep them open without ever
/// reading them, and an agent reusing one would wait forever instead of reconnecting.
pub fn keep_connections_out_of_the_next_run() {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::Foundation::{SetHandleInformation, HANDLE_FLAG_INHERIT};
        // Handles are small multiples of 4. Numbers that aren't one only return an error.
        for h in (4..0x10000usize).step_by(4) {
            SetHandleInformation(h as _, HANDLE_FLAG_INHERIT, 0);
        }
    }
}

/// The page calls this right before installing an update (on Windows the installer ends the process
/// without any exit event), and with false if installing failed.
#[tauri::command]
pub fn update_starting(starting: bool) {
    ending_in(&file(), starting.then_some("update"), std::process::id());
}

/// The main page's process died: answer the calls that were waiting for it. True if the page should be
/// loaded again, false if it keeps dying.
fn page_died(app: &tauri::AppHandle) -> bool {
    app.state::<Arc<crate::BridgeReady>>().set(false);
    app.state::<Arc<crate::Pending>>().fail_all("the studio's page crashed before it answered, and is being reloaded. Check viewer.state before trying again");
    let at = now();
    app.state::<Arc<Mutex<crate::BootInfo>>>().lock().unwrap().page_crashed_at = Some(at);
    let crashes = app.state::<Crashes>();
    let mut crashes = crashes.0.lock().unwrap();
    crashes.retain(|t| at.saturating_sub(*t) < 60_000);
    crashes.push(at);
    crashes.len() <= 3
}

#[cfg(target_os = "macos")]
pub fn on_terminate(w: &tauri::Webview) {
    if w.label() != "main" || page_died(w.app_handle()) {
        let _ = w.reload();
    }
}

#[cfg(windows)]
pub fn watch(w: &tauri::WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_PROCESS_FAILED_KIND, COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED, COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
    };
    let app = w.app_handle().clone();
    let _ = w.with_webview(move |pw| unsafe {
        let Ok(core) = pw.controller().CoreWebView2() else { return };
        let handler = webview2_com::ProcessFailedEventHandler::create(Box::new(move |sender, args| {
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            if let Some(a) = args {
                a.ProcessFailedKind(&mut kind)?;
            }
            // Everything else recovers by itself (the GPU process), or is only busy (a long compile).
            if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED {
                if page_died(&app) {
                    if let Some(s) = sender {
                        s.Reload()?;
                    }
                }
            } else if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED {
                // This webview can't be used again. A fresh start gets a new one, unless it died right
                // after starting: then it would only happen again.
                let started = app.state::<Arc<Mutex<crate::BootInfo>>>().lock().unwrap().started_at;
                page_died(&app);
                if now().saturating_sub(started) > 20_000 {
                    ending("page-crash");
                    app.request_restart();
                }
            }
            Ok(())
        }));
        let mut token = 0;
        let _ = core.add_ProcessFailed(&handler, &mut token);
    });
}

#[cfg(target_os = "linux")]
pub fn watch(w: &tauri::WebviewWindow) {
    use webkit2gtk::WebViewExt;
    let app = w.app_handle().clone();
    let _ = w.with_webview(move |pw| {
        pw.inner().connect_web_process_terminated(move |view, _| {
            if page_died(&app) {
                view.reload();
            }
        });
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_next_run_learns_how_the_last_one_ended() {
        let f = std::env::temp_dir().join(format!("glslop-last-run-{}.json", std::process::id()));
        let _ = fs::remove_file(&f);
        let end = |v: Option<Value>| v.unwrap()["end"].as_str().unwrap().to_string();
        assert!(begin_in(&f, "1", 1).is_none());
        ending_in(&f, Some("update"), 1);
        ending_in(&f, Some("relaunch"), 1);
        assert_eq!(end(begin_in(&f, "2", 2)), "update");
        ending_in(&f, Some("quit"), 1); // another process's record
        assert_eq!(end(begin_in(&f, "2", 3)), "unexpected");
        ending_in(&f, Some("update"), 3);
        ending_in(&f, None, 3); // installing failed
        ending_in(&f, Some("quit"), 3);
        assert_eq!(end(begin_in(&f, "2", 4)), "quit");
        let _ = fs::remove_file(&f);
    }
}
