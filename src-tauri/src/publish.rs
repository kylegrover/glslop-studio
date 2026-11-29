//! The publish confirmation window.
//!
//! `glslop_publish` (called from the main window) stores the exact request here, keyed by the label of
//! a new window it opens just for this decision. That window loads the bundled `publish.html` (no mods,
//! no bridge, nothing else of the app), asks Rust what it should show (`publish_view`), and reports the
//! human's choice (`publish_decide`). Both commands only answer the webview whose label owns the
//! pending request, using Tauri's own record of which webview invoked them.
//!
//! What this protects against: an agent or a mod calling the publish tool, or the main window calling
//! the decide command, cannot approve on the human's behalf; the human sees every field that will be
//! sent, and what is sent is exactly what was shown (the payload never leaves Rust after this point).
//! What it doesn't: code that already runs natively on this machine (and a hostile mod has ways to get
//! there through the app's broad file access). Mods are trusted code; see docs/MODDING.md.

use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

const DECIDE_TIMEOUT: Duration = Duration::from_secs(600);

pub struct Pending {
    pub view: Value,
    decide: Option<std::sync::mpsc::Sender<bool>>,
}

#[derive(Default)]
pub struct PublishState {
    pending: Mutex<HashMap<String, Pending>>,
}

fn random_label() -> String {
    let mut b = [0u8; 12];
    getrandom::fill(&mut b).expect("os rng");
    format!("publish-{}", b.iter().map(|x| format!("{x:02x}")).collect::<String>())
}

/// Open the confirmation window for `view` and wait for the human. Returns true only on approve.
/// One at a time: a second request while one is open is refused, not stacked.
pub async fn ask(app: &tauri::AppHandle, view: Value) -> Result<bool, String> {
    let state = app.state::<PublishState>();
    let label = random_label();
    let (tx, rx) = std::sync::mpsc::channel::<bool>();
    {
        let mut p = state.pending.lock().unwrap();
        if !p.is_empty() {
            return Err("a publish confirmation is already open".into());
        }
        p.insert(label.clone(), Pending { view, decide: Some(tx) });
    }

    let main = app.get_webview_window("main");
    let mut b = WebviewWindowBuilder::new(app, &label, WebviewUrl::App("publish.html".into()))
        .title("Publish to glslop")
        .inner_size(780.0, 860.0)
        .min_inner_size(560.0, 520.0)
        .center()
        .focused(true)
        .minimizable(false)
        .maximizable(false)
        // A hidden test run keeps this window hidden too; the test clicks it through a debug port.
        .visible(std::env::var_os("GLSLOP_STUDIO_HIDDEN").is_none())
        // Only the bundled page; never navigate anywhere else or open new windows.
        .on_navigation(|url| matches!(url.scheme(), "tauri" | "http" | "https") && url.host_str().is_some_and(|h| h == "tauri.localhost" || h == "localhost"))
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny);
    if let Some(m) = &main {
        b = match b.parent(m) {
            Ok(b) => b,
            Err(e) => {
                // Every early return has to free the slot, or publishing is refused until restart.
                state.pending.lock().unwrap().remove(&label);
                return Err(e.to_string());
            }
        };
    }
    #[cfg(windows)]
    {
        // Its own profile: nothing the main window stored (storage, caches, service workers) is shared.
        b = b.data_directory(crate::config_dir().join("webview").join("publish"));
        // Tests only: a debug port on this window so a test can click approve/cancel. Honoured only
        // by an isolated copy (its own GLSLOP_STUDIO_HOME), never by the real app.
        if std::env::var_os("GLSLOP_STUDIO_HOME").is_some() {
            if let Some(port) = std::env::var("GLSLOP_STUDIO_PUBLISH_DEBUG_PORT").ok().and_then(|p| p.parse::<u16>().ok()) {
                b = b.additional_browser_args(&format!("--remote-debugging-port={port}"));
            }
        }
    }
    let win = match b.build() {
        Ok(w) => w,
        Err(e) => {
            state.pending.lock().unwrap().remove(&label);
            return Err(e.to_string());
        }
    };
    let _ = win.set_focus();

    // Closing the window = cancel. (A native event, not something a page can fake.)
    {
        let app2 = app.clone();
        let label2 = label.clone();
        win.on_window_event(move |e| {
            if matches!(e, tauri::WindowEvent::Destroyed | tauri::WindowEvent::CloseRequested { .. }) {
                finish(&app2, &label2, false);
            }
        });
    }

    let approved = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(DECIDE_TIMEOUT).unwrap_or(false))
        .await
        .unwrap_or(false);
    // Whatever happened, the request is over: drop it and close the window.
    state.pending.lock().unwrap().remove(&label);
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.destroy();
    }
    if let Some(m) = &main {
        let _ = m.set_focus();
    }
    Ok(approved)
}

/// First decision wins; later ones (a late click, the close event after approve) do nothing.
fn finish(app: &tauri::AppHandle, label: &str, approve: bool) -> bool {
    let state = app.state::<PublishState>();
    let mut p = state.pending.lock().unwrap();
    match p.get_mut(label).and_then(|e| e.decide.take()) {
        Some(tx) => tx.send(approve).is_ok(),
        None => false,
    }
}

/// What the confirmation window shows. Answers only the window that owns the pending request.
#[tauri::command]
pub fn publish_view(webview: tauri::Webview, state: tauri::State<'_, PublishState>) -> Result<Value, String> {
    let p = state.pending.lock().unwrap();
    p.get(webview.label()).map(|e| e.view.clone()).ok_or_else(|| "no publish request for this window".into())
}

/// The human's choice. Answers only the window that owns the pending request.
#[tauri::command]
pub fn publish_decide(webview: tauri::Webview, app: tauri::AppHandle, approve: bool) -> Result<bool, String> {
    if !webview.label().starts_with("publish-") {
        return Err("not a publish window".into());
    }
    Ok(finish(&app, webview.label(), approve))
}

/// A poster the window can show: a PNG data URL of the size the app makes.
fn showable_poster(p: &str) -> bool {
    p.starts_with("data:image/png;base64,") && p.len() < 4_000_000
}

/// Refuse a request the window could not show in full. A poster it would display as "no poster"
/// must not be uploaded anyway: what is sent has to be what was shown.
pub fn check(payload: &Value) -> Result<(), String> {
    match &payload["poster"] {
        Value::Null => Ok(()),
        Value::String(p) if showable_poster(p) => Ok(()),
        _ => Err("payload.poster must be a PNG data URL under 4 MB (or left out)".into()),
    }
}

/// Fields the window has its own place for. Everything else is listed under "also sent".
const KNOWN: [&str; 8] = ["isf", "title", "tags", "parents", "supersedes", "made_with", "generator", "poster"];

/// The view model for one request: every field that will be sent, plus context from Rust.
pub fn view_model(payload: &Value, handle: &str, base: &str, note: Option<&str>, by_agent: bool) -> Value {
    let s = |k: &str| payload[k].as_str().map(str::to_string);
    let isf = payload["isf"].as_str().unwrap_or("");
    let poster = s("poster").filter(|p| showable_poster(p));
    // Anything else is listed with its value ("name: value"), shortened, so nothing rides along unseen.
    let other: Vec<String> = payload.as_object().into_iter().flatten()
        .filter(|(k, _)| !KNOWN.contains(&k.as_str()))
        .map(|(k, v)| {
            let text = v.as_str().map(str::to_string).unwrap_or_else(|| v.to_string());
            let short: String = text.chars().take(200).collect();
            format!("{k}: {short}{}", if text.chars().count() > 200 { "…" } else { "" })
        })
        .collect();
    json!({
        "title": s("title"),
        "handle": handle,
        "server": base,
        "license": "CC0 (public domain): anyone can use, change and repost it, forever",
        "tags": payload["tags"],
        "parents": payload["parents"],
        "supersedes": s("supersedes"),
        "made_with": s("made_with"),
        "generator": payload["generator"],
        "poster": poster,
        "source": isf,
        "source_bytes": isf.len(),
        "source_lines": isf.lines().count(),
        "note": note,
        "by_agent": by_agent,
        "other_fields": other,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn view_model_shows_every_field_and_names_the_ones_it_does_not_know() {
        let payload = json!({
            "isf": "/*{}*/
void main(){}
", "title": "t", "tags": ["a"], "compile_ok": true,
            "poster": "data:image/png;base64,AAAA", "sneaky": 1, "made_with_app": "x",
        });
        let v = view_model(&payload, "me", "https://glslop.com", Some("note"), true);
        assert_eq!(v["title"], "t");
        assert_eq!(v["handle"], "me");
        assert_eq!(v["server"], "https://glslop.com");
        assert_eq!(v["source_lines"], 2);
        assert_eq!(v["by_agent"], true);
        assert_eq!(v["poster"], "data:image/png;base64,AAAA");
        let mut other: Vec<String> = v["other_fields"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
        other.sort();
        assert_eq!(other, ["compile_ok: true", "made_with_app: x", "sneaky: 1"]);
    }

    #[test]
    fn a_poster_the_window_cannot_show_is_refused_instead_of_sent_unseen() {
        assert!(check(&json!({ "isf": "x" })).is_ok());
        assert!(check(&json!({ "isf": "x", "poster": null })).is_ok());
        assert!(check(&json!({ "isf": "x", "poster": "data:image/png;base64,AAAA" })).is_ok());
        for poster in [json!("https://evil.example/x.png"), json!("data:text/html;base64,AAAA"), json!(7)] {
            assert!(check(&json!({ "isf": "x", "poster": poster })).is_err(), "{poster}");
        }
    }

    #[test]
    fn view_model_never_shows_a_poster_that_is_not_a_png_data_url() {
        for poster in ["https://evil.example/x.png", "data:text/html;base64,AAAA", "javascript:alert(1)"] {
            let v = view_model(&json!({ "isf": "x", "poster": poster }), "me", "https://glslop.com", None, false);
            assert!(v["poster"].is_null(), "{poster}");
        }
    }
}
