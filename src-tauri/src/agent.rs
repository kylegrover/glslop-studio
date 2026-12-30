//! Runs the user's own, unmodified Claude Code or Codex for the agent panel (src/core/agent.svelte.ts).
//!
//! Codex gets a home folder of its own (CODEX_HOME), so it has its own sign-in and never reads or changes
//! the user's Codex setup. The rest of this comment is about Claude Code.
//!
//! The webview says what to send; this file decides how Claude Code is started. It always gets the
//! same limits: none of its own tools, none of the user's hooks, memory or MCP servers, and only the
//! studio's /mcp endpoint. The user's settings are loaded because an API key or cloud provider can be
//! set up there. Signing in happens in Claude Code itself; the studio never sees the login.

use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{Emitter, Manager};

struct Run {
    stdin: ChildStdin,
    child: Arc<Mutex<Child>>,
}

#[derive(Default)]
pub struct Agents(Mutex<HashMap<String, Run>>);

impl Agents {
    fn stop(&self, run: &str) {
        // Dropping stdin also ends it, if the kill only reaches a wrapper script.
        let gone = self.0.lock().unwrap().remove(run);
        if let Some(r) = gone {
            let _ = r.child.lock().unwrap().kill();
        }
    }
    pub fn stop_all(&self) {
        let runs: Vec<String> = self.0.lock().unwrap().keys().cloned().collect();
        runs.iter().for_each(|r| self.stop(r));
    }
}

fn home() -> PathBuf {
    std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(PathBuf::from).unwrap_or_default()
}

/// `name` (claude or codex) on PATH, or where its installers put it (an app started from the Dock has a
/// short PATH), or where the user's shell finds it. GLSLOP_STUDIO_CLAUDE and GLSLOP_STUDIO_CODEX override it, for tests.
fn find(name: &str) -> Option<PathBuf> {
    if let Some(p) = std::env::var_os(format!("GLSLOP_STUDIO_{}", name.to_uppercase())) {
        return Some(PathBuf::from(p)).filter(|p| p.is_file());
    }
    let names = if cfg!(windows) { vec![format!("{name}.exe"), format!("{name}.cmd")] } else { vec![name.to_string()] };
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
    dirs.extend([home().join(".local/bin"), home().join(".claude/local"), home().join(".codex/packages/standalone/current/bin")]);
    if cfg!(windows) {
        dirs.extend(std::env::var_os("APPDATA").map(|a| PathBuf::from(a).join("npm")));
    } else {
        dirs.extend(["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from));
    }
    let found = dirs.iter().flat_map(|d| names.iter().map(move |n| d.join(n))).find(|p| p.is_file());
    #[cfg(unix)]
    let found = found.or_else(|| {
        // Starting a shell can take a second, so remember a hit. Not a miss: it may be installed next.
        static SEEN: Mutex<Option<HashMap<String, PathBuf>>> = Mutex::new(None);
        let seen = SEEN.lock().unwrap().as_ref().and_then(|m| m.get(name).cloned()).filter(|p| p.is_file());
        seen.or_else(|| {
            let shell = std::env::var("SHELL").unwrap_or_else(|_| if cfg!(target_os = "macos") { "/bin/zsh" } else { "/bin/bash" }.into());
            let p = ask_shell(&shell, name)?;
            SEEN.lock().unwrap().get_or_insert_default().insert(name.into(), p.clone());
            Some(p)
        })
    });
    found
}

/// Where a new terminal would find `name`. Node version managers (fnm, nvm) put npm installs in folders
/// only the shell's startup files know, mostly the interactive ones, so this is an interactive login shell.
/// It's asked for its PATH, because `command -v` answers with an alias if there is one.
#[cfg(unix)]
fn ask_shell(shell: &str, name: &str) -> Option<PathBuf> {
    use std::os::unix::process::CommandExt;
    let mut cmd = Command::new(shell);
    cmd.args(["-ilc", "printf '\\n@@%s@@\\n' \"$PATH\""]);
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
    // Its own session: an interactive shell would otherwise take over the terminal the studio runs in.
    unsafe {
        cmd.pre_exec(|| {
            libc::setsid();
            Ok(())
        });
    }
    let mut child = cmd.spawn().ok()?;
    let mut out = child.stdout.take()?;
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut s = Vec::new();
        let _ = out.read_to_end(&mut s);
        let _ = tx.send(String::from_utf8_lossy(&s).into_owned());
    });
    // A startup file that waits for something must not hold up the panel.
    let text = rx.recv_timeout(Duration::from_secs(6));
    let _ = child.kill();
    let _ = child.wait();
    let text = text.ok()?;
    let dir = std::env::split_paths(text.rsplit("@@").nth(1)?).find(|d| d.is_absolute() && d.join(name).is_file())?;
    // fnm's folder is a link made for that one shell; use the real one, where `node` is too.
    Some(dir.canonicalize().ok()?.join(name))
}

fn program(name: &str) -> Result<Command, String> {
    let exe = find(name).ok_or_else(|| format!("{name} isn't installed"))?;
    #[allow(unused_mut)]
    let mut cmd = Command::new(&exe);
    // An npm install is a script that needs `node`, which sits next to it.
    #[cfg(unix)]
    {
        let mut dirs: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
        dirs.extend(exe.parent().map(PathBuf::from));
        dirs.extend(["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from));
        if let Ok(p) = std::env::join_paths(dirs) {
            cmd.env("PATH", p);
        }
    }
    Ok(cmd)
}

/// No console window flashing up behind the app.
fn quiet(cmd: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    cmd
}

fn agent_dir() -> PathBuf {
    crate::config_dir().join("agent")
}

/// { found, loggedIn, plan, method }. Only what the panel shows: `claude auth status` also prints the email.
/// Codex answers about its account over its own protocol, so for it this is only whether it's installed.
#[tauri::command(async)]
pub fn agent_status(engine: String) -> Value {
    if engine == "codex" {
        return json!({ "found": find("codex").is_some(), "loggedIn": false });
    }
    let Ok(mut cmd) = program("claude") else { return json!({ "found": false, "loggedIn": false }) };
    let out = quiet(cmd.args(["auth", "status"]).stdin(Stdio::null())).output();
    let v: Value = out.ok().and_then(|o| serde_json::from_slice(&o.stdout).ok()).unwrap_or(Value::Null);
    json!({ "found": true, "loggedIn": v["loggedIn"] == true, "plan": v["subscriptionType"], "method": v["authMethod"] })
}

/// These end up on a command line, in a file name or in a URL.
fn plain(s: &str, max: usize) -> bool {
    !s.is_empty() && s.len() <= max && !s.starts_with('-') && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"-._".contains(&b))
}

#[derive(serde::Deserialize)]
pub struct Start {
    /// This process, in later calls and events.
    run: String,
    /// The conversation; the /mcp endpoint uses it to keep the agent on its own shader.
    chat: String,
    session: String,
    resume: bool,
    model: Option<String>,
    system: String,
}

#[tauri::command(async)]
pub fn agent_start(app: tauri::AppHandle, start: Start) -> Result<(), String> {
    let model = start.model.as_deref().filter(|m| !m.is_empty());
    if ![&start.run, &start.chat, &start.session].iter().all(|s| plain(s, 64)) || model.is_some_and(|m| !plain(m, 64)) {
        return Err("bad agent id".into());
    }
    let bridge = app.state::<Arc<Mutex<crate::BootInfo>>>().lock().unwrap().bridge_url.clone().ok_or("the agent bridge isn't running")?;
    let token = fs::read_to_string(crate::config_dir().join("mcp-token")).map_err(|e| format!("mcp-token: {e}"))?;
    // An empty folder of its own, so it doesn't pick up a project.
    let cwd = agent_dir().join("cwd");
    fs::create_dir_all(&cwd).map_err(|e| e.to_string())?;
    let mcp = agent_dir().join("mcp").join(format!("{}.json", start.chat));
    fs::create_dir_all(mcp.parent().unwrap()).map_err(|e| e.to_string())?;
    crate::write_private(&mcp, &json!({ "mcpServers": { "studio": {
        "type": "http", "url": format!("{bridge}/mcp?chat={}", start.chat),
        "headers": { "Authorization": format!("Bearer {}", token.trim()) },
    } } }).to_string());
    let system = agent_dir().join("system.md");
    fs::write(&system, &start.system).map_err(|e| e.to_string())?;

    // A file, not inline JSON: quotes don't survive the .cmd wrapper of an npm install on Windows.
    let settings = agent_dir().join("settings.json");
    fs::write(&settings, json!({ "disableAllHooks": true, "outputStyle": "default" }).to_string()).map_err(|e| e.to_string())?;

    let mut cmd = program("claude")?;
    cmd.args(["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages"])
        .args(["--tools", "", "--strict-mcp-config", "--disable-slash-commands"])
        .args(["--setting-sources", "user", "--permission-mode", "default"])
        .arg("--settings").arg(&settings)
        .env("CLAUDE_CODE_DISABLE_CLAUDE_MDS", "1")
        .args(["--allowedTools", "mcp__studio"])
        .arg("--mcp-config").arg(&mcp)
        .arg("--system-prompt-file").arg(&system)
        .args([if start.resume { "--resume" } else { "--session-id" }, start.session.as_str()]);
    if let Some(m) = model {
        cmd.args(["--model", m]);
    }
    run_process(app, start.run, cmd, &cwd, "Claude Code")
}

/// Everything of Codex's own that a shader conversation doesn't need. The sandbox and approval settings
/// below are what stops the rest (its patch tool): read-only, and nothing to approve.
/// Checked on Codex 0.180.0 (2026-12-29). A stand-in model was offered only `message_user` with these off, but a
/// real model (ChatGPT sign-in) still got `collaboration.spawn_agent`: sub-agents are also switched by
/// `[agents] enabled`, set below. With both, a real model has only code mode (`exec`, which runs JavaScript
/// that can call the tools below and nothing else), `apply_patch` (refused by the read-only sandbox), and the
/// studio's tools.
const CODEX_OFF: [&str; 16] = [
    "shell_tool", "unified_exec", "view_image", "apps", "plugins", "hooks", "image_generation", "browser_use", "computer_use",
    "in_app_browser", "goals", "sleep_tool", "tool_suggest", "skill_mcp_dependency_install", "multi_agent", "multi_agent_v2",
];

fn codex_config() -> String {
    let off: String = CODEX_OFF.iter().map(|f| format!("{f} = false\n")).collect();
    format!(
        "# Written by glslop studio every time it starts Codex.\n\
         cli_auth_credentials_store = \"auto\"\nsandbox_mode = \"read-only\"\napproval_policy = \"never\"\n\
         web_search = \"disabled\"\nproject_doc_max_bytes = 0\n\n[agents]\nenabled = false\n\n[features]\n{off}"
    )
}

/// Start `codex app-server`. The webview speaks its protocol (src/studio/codex.ts) through agent_send and
/// agent:event. Returns the options a thread has to be started with; without `chat` it's only for the
/// account and the model list.
#[tauri::command(async)]
pub fn agent_start_codex(app: tauri::AppHandle, run: String, chat: Option<String>) -> Result<Value, String> {
    if !plain(&run, 64) || chat.as_deref().is_some_and(|c| !plain(c, 64)) {
        return Err("bad agent id".into());
    }
    let bridge = app.state::<Arc<Mutex<crate::BootInfo>>>().lock().unwrap().bridge_url.clone().ok_or("the agent bridge isn't running")?;
    let token = fs::read_to_string(crate::config_dir().join("mcp-token")).map_err(|e| format!("mcp-token: {e}"))?;
    let (cwd, codex_home) = (agent_dir().join("cwd"), agent_dir().join("codex"));
    fs::create_dir_all(&cwd).and_then(|_| fs::create_dir_all(&codex_home)).map_err(|e| e.to_string())?;
    fs::write(codex_home.join("config.toml"), codex_config()).map_err(|e| e.to_string())?;
    let mut cmd = program("codex")?;
    cmd.arg("app-server").env("CODEX_HOME", &codex_home).env("GLSLOP_STUDIO_MCP_TOKEN", token.trim());
    run_process(app, run, cmd, &cwd, "Codex")?;
    Ok(json!({
        "cwd": cwd, "sandbox": "read-only", "approvalPolicy": "never",
        "config": chat.map(|c| json!({ "mcp_servers.studio": {
            "url": format!("{bridge}/mcp?chat={c}"), "bearer_token_env_var": "GLSLOP_STUDIO_MCP_TOKEN", "default_tools_approval_mode": "approve",
        } })),
    }))
}

/// Start `cmd` and pass its output on, a line at a time, as agent:event; agent:exit when it's gone.
fn run_process(app: tauri::AppHandle, run: String, mut cmd: Command, cwd: &std::path::Path, name: &str) -> Result<(), String> {
    let mut child = quiet(cmd.current_dir(cwd).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()))
        .spawn()
        .map_err(|e| format!("couldn't start {name}: {e}"))?;
    let (stdin, stdout, mut stderr) = (child.stdin.take().unwrap(), child.stdout.take().unwrap(), child.stderr.take().unwrap());
    let child = Arc::new(Mutex::new(child));
    app.state::<Agents>().0.lock().unwrap().insert(run.clone(), Run { stdin, child: child.clone() });

    let errors = std::thread::spawn(move || {
        let mut s = Vec::new();
        let _ = stderr.read_to_end(&mut s);
        let s = String::from_utf8_lossy(&s).trim().to_string();
        s.chars().rev().take(1500).collect::<Vec<_>>().into_iter().rev().collect::<String>()
    });
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if let Ok(event) = serde_json::from_str::<Value>(&line) {
                let _ = app.emit_to("main", "agent:event", json!({ "run": run, "event": event }));
            }
        }
        // Output has ended, so it is on its way out; don't wait forever if it isn't.
        for i in 0..100 {
            let mut c = child.lock().unwrap();
            if !matches!(c.try_wait(), Ok(None)) {
                break;
            }
            if i == 99 {
                let _ = c.kill();
            }
            drop(c);
            std::thread::sleep(Duration::from_millis(50));
        }
        app.state::<Agents>().0.lock().unwrap().remove(&run);
        let _ = app.emit_to("main", "agent:exit", json!({ "run": run, "error": errors.join().unwrap_or_default() }));
    });
    Ok(())
}

/// One stream-json message to a running agent.
#[tauri::command(async)]
pub fn agent_send(agents: tauri::State<'_, Agents>, run: String, message: Value) -> Result<(), String> {
    let mut runs = agents.0.lock().unwrap();
    let r = runs.get_mut(&run).ok_or("the agent isn't running")?;
    writeln!(r.stdin, "{message}").and_then(|_| r.stdin.flush()).map_err(|e| format!("couldn't reach the agent: {e}"))
}

#[tauri::command(async)]
pub fn agent_stop(agents: tauri::State<'_, Agents>, run: String) {
    agents.stop(&run);
}

/// Open a terminal running `claude auth login`. The user signs in there; the panel polls agent_status.
/// `api` picks API billing (Anthropic Console) instead of a Claude plan.
#[tauri::command(async)]
pub fn agent_sign_in(api: bool) -> Result<(), String> {
    let how = if api { "--console" } else { "--claudeai" };
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        program("claude")?.args(["auth", "login", how]).creation_flags(0x10).spawn().map(|_| ()).map_err(|e| e.to_string()) // CREATE_NEW_CONSOLE
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let exe = find("claude").ok_or("Claude Code isn't installed")?;
        let script = agent_dir().join("sign-in.command");
        fs::create_dir_all(agent_dir()).map_err(|e| e.to_string())?;
        let quoted = exe.display().to_string().replace('\'', "'\\''");
        // Terminal.app first prints the script's own path and keeps the window open after it ends. Clear the
        // path, say what this is, and tell the user they can close the window. (Closing it for them needs
        // AppleScript, which can bring up permission or "terminate?" dialogs.)
        fs::write(
            &script,
            format!(
                "#!/bin/sh\nclear\nprintf 'Signing in to Claude Code for glslop studio.\\n\\n'\n'{quoted}' auth login {how}\nprintf '\\nDone. You can close this window and go back to glslop studio.\\n'\n"
            ),
        )
        .map_err(|e| e.to_string())?;
        fs::set_permissions(&script, fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())?;
        let terminals: &[(&str, &[&str])] = if cfg!(target_os = "macos") {
            &[("open", &[])]
        } else {
            &[("x-terminal-emulator", &["-e"]), ("gnome-terminal", &["--"]), ("konsole", &["-e"]), ("xterm", &["-e"])]
        };
        for (term, args) in terminals {
            if Command::new(term).args(*args).arg(&script).spawn().is_ok() {
                return Ok(());
            }
        }
        Err("no terminal found".into())
    }
}

#[cfg(test)]
mod tests {
    use super::plain;

    #[cfg(unix)]
    #[test]
    fn a_shell_can_be_asked_where_a_program_is() {
        assert!(super::ask_shell("/bin/bash", "ls").unwrap().ends_with("ls"));
        assert!(super::ask_shell("/bin/bash", "no-such-program-here").is_none());
        assert!(super::ask_shell("/no/such/shell", "ls").is_none());
    }

    #[test]
    fn ids_cannot_become_flags_or_paths() {
        assert!(plain("claude-opus-5.6", 64));
        for bad in ["", "--resume", "../x", "a b", "a\"b", "a&b", &"x".repeat(65)] {
            assert!(!plain(bad, 64), "{bad}");
        }
    }
}
