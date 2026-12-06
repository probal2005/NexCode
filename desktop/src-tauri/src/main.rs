#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, ChildStdout, Command, Stdio},
    sync::Mutex,
    thread,
};
use tauri::{ipc::Channel, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

#[derive(Default)]
struct Bridge(Mutex<Connection>);

#[derive(Default)]
struct Connection {
    workspace: Option<PathBuf>,
    engine: Option<Engine>,
    generation: u32,
}

struct Engine {
    child: Child,
    stdin: ChildStdin,
}
impl Drop for Engine {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum Message {
    Frame { generation: u32, frame: Value },
    Closed { generation: u32 },
}

#[derive(Serialize)]
struct Opened {
    workspace: String,
    generation: u32,
}

const ALLOWED: &[&str] = &[
    "v1.inventory",
    "v1.read",
    "v1.search",
    "v1.git",
    "v2.git.history",
    "v2.agent.task",
    "v2.mcp.tools",
    "v1.diff",
    "v1.diff.worktree",
    "v1.sessions",
    "v1.session",
    "v1.plan",
    "v1.resume",
    "v1.cancel",
    "v1.diagnostics",
    "v1.trust.list",
    "v1.rehearsal.start",
    "v1.rehearsal.approve",
    "v2.rehearsal.rollback",
    "v2.providers.catalog",
    "v2.providers.models",
    "v2.providers.quotas",
    "v2.routing.history",
    "v2.routing.explain",
];

fn safe_rpc(method: &str, id: &str, params: &Value) -> bool {
    ALLOWED.contains(&method)
        && !id.is_empty()
        && id.len() <= 40
        && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
        && params.is_object()
}

fn node_binary() -> Result<PathBuf, String> {
    // Resolve the runtime using the launching user's environment, never a renderer argument.
    let search = std::env::var_os("PATH").ok_or("Node 24.22.3 is required")?;
    std::env::split_paths(&search)
        .filter(|directory| directory.is_absolute())
        .filter_map(|directory| directory.join("node").canonicalize().ok())
        .find(|path| path.is_file())
        .ok_or_else(|| "Node 24.22.3 was not found on the application PATH".into())
}

fn spawn_engine(
    resources: &Path,
    workspace: &Path,
    home: &Path,
    data_dir: &Path,
) -> Result<(Engine, ChildStdout), String> {
    let entry = resources.join("cli.js");
    if !entry.is_file() || !resources.join("workspace-reader").is_file() {
        return Err("NexCode engine resources are missing".into());
    }
    let bundled_node = resources.join("node");
    let node = if bundled_node.is_file() {
        bundled_node
    } else {
        node_binary()?
    };
    let version = Command::new(&node)
        .arg("--version")
        .env_clear()
        .output()
        .map_err(|_| "Could not inspect the Node runtime")?;
    if !version.status.success() || version.stdout != b"v24.22.3\n" {
        return Err("Select Node.js 24.22.3 before opening a workspace".into());
    }
    let mut command = Command::new(node);
    command
        .arg(entry)
        .arg("--workspace")
        .arg(workspace)
        .arg("--data-dir")
        .arg(data_dir)
        .arg("rpc")
        .current_dir(resources)
        .env_clear()
        .env("HOME", home)
        .env("PATH", "/usr/bin:/bin:/usr/local/bin")
        .env("LANG", "C.UTF-8")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    // Only desktop-session coordinates, for the engine's fixed diagnostic.
    for key in ["DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR", "DISPLAY"] {
        if let Some(value) = std::env::var_os(key) {
            command.env(key, value);
        }
    }
    let mut child = command
        .spawn()
        .map_err(|_| "Could not start the NexCode engine")?;
    let stdout = child.stdout.take().ok_or("Engine output unavailable")?;
    let stdin = child.stdin.take().ok_or("Engine input unavailable")?;
    Ok((Engine { child, stdin }, stdout))
}

fn read_frame(reader: &mut impl BufRead) -> Option<Value> {
    const MAX: u64 = 4 * 1024 * 1024;
    let mut line = Vec::new();
    let length = reader
        .by_ref()
        .take(MAX + 1)
        .read_until(b'\n', &mut line)
        .ok()?;
    if length == 0 || length as u64 > MAX || line.last() != Some(&b'\n') {
        return None;
    }
    serde_json::from_slice(&line).ok()
}

fn start(
    app: &tauri::AppHandle,
    state: &mut Connection,
    path: &Path,
    events: Channel<Message>,
) -> Result<Opened, String> {
    let workspace = path
        .canonicalize()
        .map_err(|_| "Workspace is unavailable")?;
    let root = workspace
        .to_str()
        .filter(|p| *p != "/")
        .ok_or("Choose a specific UTF-8 workspace directory")?;
    if !workspace.is_dir() {
        return Err("Choose a workspace directory".into());
    }
    let packaged = app
        .path()
        .resource_dir()
        .map_err(|_| "Application resources unavailable")?
        .join("engine");
    let resources = if cfg!(debug_assertions) && !packaged.join("cli.js").is_file() {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("engine")
    } else {
        packaged
    };
    let home = app
        .path()
        .home_dir()
        .map_err(|_| "User state location unavailable")?;
    let base = std::env::var_os("XDG_STATE_HOME")
        .filter(|value| Path::new(value).is_absolute())
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join(".local/state"));
    let (engine, stdout) = spawn_engine(&resources, &workspace, &home, &base.join("nexcode"))?;
    state.generation = state
        .generation
        .checked_add(1)
        .ok_or("Connection limit reached")?;
    let generation = state.generation;
    state.engine = Some(engine);
    state.workspace = Some(workspace.clone());
    thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        while let Some(frame) = read_frame(&mut reader) {
            if events.send(Message::Frame { generation, frame }).is_err() {
                break;
            }
        }
        let _ = events.send(Message::Closed { generation });
    });
    Ok(Opened {
        workspace: root.to_owned(),
        generation,
    })
}

fn trusted_origin(url: &tauri::Url) -> bool {
    let origin = (url.scheme(), url.host_str(), url.port());
    matches!(
        origin,
        ("tauri", Some("localhost"), None) | ("http", Some("tauri.localhost"), None)
    ) || (cfg!(dev) && matches!(origin, ("http", Some("127.0.0.1"), Some(1420))))
}

fn trusted_window(window: &WebviewWindow) -> Result<(), String> {
    let url = window.url().map_err(|_| "Desktop window unavailable")?;
    if window.label() == "main" && trusted_origin(&url) {
        Ok(())
    } else {
        Err("Untrusted desktop window".into())
    }
}

#[tauri::command]
async fn open_workspace(
    app: tauri::AppHandle,
    window: WebviewWindow,
    bridge: State<'_, Bridge>,
    events: Channel<Message>,
) -> Result<Option<Opened>, String> {
    trusted_window(&window)?;
    let picked = app
        .dialog()
        .file()
        .set_title("Open NexCode workspace")
        .blocking_pick_folder();
    let Some(path) = picked else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|_| "Choose a local directory")?;
    let mut state = bridge
        .0
        .lock()
        .map_err(|_| "Engine connection unavailable")?;
    start(&app, &mut state, &path, events).map(Some)
}

#[tauri::command]
async fn reconnect_workspace(
    app: tauri::AppHandle,
    window: WebviewWindow,
    bridge: State<'_, Bridge>,
    events: Channel<Message>,
) -> Result<Opened, String> {
    let mut state = bridge
        .0
        .lock()
        .map_err(|_| "Engine connection unavailable")?;
    trusted_window(&window)?;
    let path = state.workspace.clone().ok_or("Open a workspace first")?;
    start(&app, &mut state, &path, events)
}

#[tauri::command]
async fn send_request(
    window: WebviewWindow,
    bridge: State<'_, Bridge>,
    generation: u32,
    id: String,
    method: String,
    params: Value,
) -> Result<(), String> {
    trusted_window(&window)?;
    if !safe_rpc(&method, &id, &params) {
        return Err("Desktop request is outside the allowed protocol".into());
    }
    let mut payload = serde_json::to_vec(
        &json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }),
    )
    .map_err(|_| "Request encoding failed")?;
    if payload.len() >= 65_536 {
        return Err("Request exceeds the protocol limit".into());
    }
    payload.push(b'\n');
    let mut state = bridge
        .0
        .lock()
        .map_err(|_| "Engine connection unavailable")?;
    if generation != state.generation {
        return Err("Workspace connection changed".into());
    }
    let engine = state.engine.as_mut().ok_or("Open a workspace first")?;
    engine
        .stdin
        .write_all(&payload)
        .map_err(|_| "Engine disconnected. Reconnect to recover your sessions.".into())
}

fn main() {
    tauri::Builder::default()
        .manage(Bridge::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri::plugin::Builder::<tauri::Wry, ()>::new("nexcode-origin")
                .on_navigation(|_, url| trusted_origin(url))
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            open_workspace,
            reconnect_workspace,
            send_request
        ])
        .build(tauri::generate_context!())
        .expect("could not build NexCode")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                if let Ok(mut state) = app.state::<Bridge>().0.lock() {
                    state.engine.take();
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_stdio_bridge_reaches_staged_engine() {
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("system clock")
            .as_nanos();
        let fixture = std::env::temp_dir().join(format!(
            "nexcode-native-bridge-{}-{stamp}",
            std::process::id()
        ));
        std::fs::create_dir(&fixture).expect("create native fixture");
        let workspace = fixture.join("workspace");
        std::fs::create_dir(&workspace).expect("create native workspace");
        std::fs::write(workspace.join("README.md"), "native bridge fixture")
            .expect("write native fixture");
        let resources = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("engine");
        let (mut engine, stdout) =
            spawn_engine(&resources, &workspace, &fixture, &fixture.join("state"))
                .expect("launch staged engine");
        let request = b"{\"jsonrpc\":\"2.0\",\"id\":\"native-fixture\",\"method\":\"v1.inventory\",\"params\":{}}\n";
        engine.stdin.write_all(request).expect("send request");
        let reply = read_frame(&mut BufReader::new(stdout)).expect("read response");
        assert_eq!(reply["id"], "native-fixture");
        assert_eq!(reply["result"], json!(["README.md"]));
        drop(engine);
        std::fs::remove_dir_all(fixture).expect("remove native fixture");
    }

    #[test]
    fn bridge_excludes_general_execution_and_activation() {
        for method in [
            "v1.execute",
            "v1.write",
            "v2.registry.install",
            "v2.providers.discover",
            "v1.credentials.read",
            "v1.trust.add",
            "v1.trust.revoke",
            "v2.providers.activate",
        ] {
            assert!(!safe_rpc(method, "a-1", &json!({})));
        }
        assert!(safe_rpc("v1.trust.list", "a-1", &json!({})));
        assert!(safe_rpc("v1.plan", "a-1", &json!({"goal":"inspect"})));
        assert!(!safe_rpc("v1.read", "a\n1", &json!({})));
    }
}
