#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use base64::Engine;
mod artifacts;
mod browser_window;
mod external_link;
mod history_sync;
mod preferences;
mod reference_preview;
mod reply_alert;
mod setup;
mod startup_log;
mod storage;
mod stream_events;
mod updates;
mod window_activation;
#[cfg(windows)]
mod windows_notice;
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdin, Command},
    sync::{oneshot, Mutex as AsyncMutex},
};
type Reply = oneshot::Sender<Result<Value, String>>;
struct EngineProcess {
    child: Child,
    stdin: ChildStdin,
}
struct State {
    db: Mutex<Connection>,
    dir: PathBuf,
    engine: AsyncMutex<Option<EngineProcess>>,
    pending: Arc<Mutex<HashMap<String, Reply>>>,
    hidden_at: Mutex<Option<u64>>,
    quitting: Mutex<bool>,
    recording_hotkey: Mutex<bool>,
    activation: window_activation::WindowActivation,
    storage_notice: Mutex<Option<String>>,
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis() as u64
}
// Node's module loader does not accept Windows verbatim paths returned by current_exe.
fn node_path(path: &std::path::Path) -> PathBuf {
    #[cfg(windows)]
    {
        let value = path.to_string_lossy();
        if let Some(rest) = value.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{}", rest));
        }
        if let Some(rest) = value.strip_prefix(r"\\?\") {
            return PathBuf::from(rest);
        }
    }
    path.to_path_buf()
}
fn settings(s: &State) -> Value {
    let mut value = s
        .db
        .lock()
        .unwrap()
        .query_row(
            "SELECT value FROM settings WHERE key='preferences'",
            [],
            |row| row.get::<_, String>(0),
        )
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or(json!({"hotkey":"Ctrl+Alt+Space","newHotkey":"Ctrl+N","reopen":"timeout","timeoutHours":3,"memoryMode":"eco","theme":"system"}));
    preferences::normalize(&mut value);
    value
}
fn show(app: &tauri::AppHandle) {
    show_chat(app, None);
}
fn show_chat(app: &tauri::AppHandle, conversation_id: Option<&str>) {
    let Some(s) = app.try_state::<State>() else {
        return;
    };
    if !s.activation.is_ready() {
        return;
    }
    if let Some(w) = app.get_window("main") {
        let was_visible = w.is_visible().unwrap_or(false);
        let activation = s.activation.begin_show();
        let cfg = settings(&s);
        let hidden = s.hidden_at.lock().unwrap().take();
        let elapsed = hidden.map(|t| now().saturating_sub(t)).unwrap_or(0);
        let reset = !was_visible
            && (cfg["reopen"] == "new"
                || (cfg["reopen"] != "restore"
                    && elapsed
                        >= (cfg["timeoutHours"].as_f64().unwrap_or(3.0) * 3600000.0) as u64
                    && hidden.is_some()));
        #[cfg(target_os = "macos")]
        let _ = app.show();
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        let _ = app.emit("app-shown", json!({"reset":reset && conversation_id.is_none(),"activation":activation,"conversationId":conversation_id}));
    }
}
fn hide(app: &tauri::AppHandle) {
    reference_preview::close(app);
    let s = app.state::<State>();
    s.activation.mark_hidden();
    *s.hidden_at.lock().unwrap() = Some(now());
    if let Some(w) = app.get_window("main") {
        let _ = w.hide();
    }
}
fn toggle_shortcut(app: &tauri::AppHandle) {
    let dismiss = app.get_window("main").is_some_and(|window| {
        // A macOS window can be visible behind another app or on another Space.
        window.is_visible().unwrap_or(false)
            && (!cfg!(target_os = "macos")
                || (window.is_focused().unwrap_or(false) && !window.is_minimized().unwrap_or(true)))
    });
    if dismiss {
        // Use the frontend's Esc/X path so the current draft is saved first.
        if app.emit("request-hide", ()).is_err() {
            hide(app);
        }
    } else {
        show(app);
    }
}
fn begin_preparation(app: &tauri::AppHandle, id: &str) -> bool {
    let visible = app
        .get_window("main")
        .is_some_and(|w| w.is_visible().unwrap_or(false));
    app.state::<State>()
        .activation
        .begin_preparation(id, visible)
}
fn finish_preparation(app: &tauri::AppHandle, id: &str, restore_focus: bool) {
    let s = app.state::<State>();
    if !s.activation.finish_preparation(id) || !restore_focus {
        return;
    }
    refocus_prepared_window(app);
}
fn refocus_prepared_window(app: &tauri::AppHandle) {
    let s = app.state::<State>();
    if let Some(w) = app.get_window("main") {
        if !w.is_visible().unwrap_or(false) {
            return;
        }
        // Refocus the visible panel without resetting the ongoing conversation.
        s.activation.begin_show();
        let _ = w.set_focus();
    }
}
fn preparation_event(app: &tauri::AppHandle, e: &Value) {
    let Some(id) = e["requestId"].as_str() else {
        return;
    };
    match e["kind"].as_str().unwrap_or("") {
        "preparing" => {
            begin_preparation(app, id);
        }
        "prepared" => finish_preparation(app, id, true),
        "completed" | "interrupted" | "error" => finish_preparation(app, id, false),
        _ => {}
    }
}
fn persist_event(app: &tauri::AppHandle, e: &Value) {
    let Some(id) = e["conversationId"].as_str() else {
        return;
    };
    let foreground = e["kind"] == "completed" && reply_alert::foreground(app);
    let s = app.state::<State>();
    let db = s.db.lock().unwrap();
    let raw: Option<String> = db
        .query_row("SELECT payload FROM conversations WHERE id=?", [id], |r| {
            r.get(0)
        })
        .ok();
    let Some(mut c) = raw.and_then(|x| serde_json::from_str::<Value>(&x).ok()) else {
        return;
    };
    if let Some(remote) = e.get("remoteConversationId") {
        c["remoteConversationId"] = remote.clone();
    }
    if e["kind"] == "sync" {
        if let (Some(existing), Some(incoming)) =
            (c["messages"].as_array_mut(), e["messages"].as_array())
        {
            history_sync::merge(existing, incoming, &e["requestId"]);
        }
    }
    let kind = e["kind"].as_str().unwrap_or("");
    let alert = reply_alert::new_completion(&c, e);
    if ["delta", "submitted", "progress"].contains(&kind)
        && c["messages"].as_array().is_some_and(|messages| {
            messages.iter().any(|m| {
                m["role"] == "assistant"
                    && m["requestId"] == e["requestId"]
                    && ["complete", "interrupted", "error", "uncertain", "not_sent"]
                        .contains(&m["status"].as_str().unwrap_or(""))
            })
        })
    {
        return;
    }
    if kind == "progress" {
        if let Some(messages) = c["messages"].as_array_mut() {
            for message in messages
                .iter_mut()
                .filter(|m| m["requestId"] == e["requestId"])
            {
                if !["complete", "interrupted", "error", "uncertain", "not_sent"]
                    .contains(&message["status"].as_str().unwrap_or(""))
                {
                    message["phase"] = e["phase"].clone();
                }
            }
        }
        let _ = db.execute(
            "UPDATE conversations SET payload=? WHERE id=?",
            params![c.to_string(), id],
        );
        return;
    }
    let status = match kind {
        "queued" => "queued",
        "uploading" => "uploading",
        "generating" | "delta" | "submitted" => "generating",
        "completed" => "complete",
        "interrupted" => "interrupted",
        "error" => e["status"].as_str().unwrap_or("error"),
        _ => "",
    };
    if !status.is_empty() {
        c["status"] = json!(status);
        let mut restore_draft = None;
        if let Some(messages) = c["messages"].as_array_mut() {
            for m in messages.iter_mut().filter(|m| {
                m["role"] == "user" && m["requestId"] == e["requestId"] && m["delivery"].is_string()
            }) {
                let delivery = match kind {
                    "submitted" | "completed" => "sent",
                    "error" if status == "not_sent" => "not_sent",
                    "error" => "uncertain",
                    "interrupted" if m["delivery"] == "pending" => "not_sent",
                    _ => "",
                };
                if !delivery.is_empty() {
                    m["delivery"] = json!(delivery);
                }
                if delivery == "not_sent" {
                    restore_draft = Some((m["content"].clone(), m["attachments"].clone()));
                }
            }
            if let Some(m) = messages
                .iter_mut()
                .find(|m| m["requestId"] == e["requestId"] && m["role"] == "assistant")
            {
                if kind == "delta" {
                    let seq = e["seq"].as_u64().unwrap_or(0);
                    if seq > m["seq"].as_u64().unwrap_or(0) {
                        m["seq"] = json!(seq);
                        m["content"] = e["content"].clone();
                        m["reasoning"] = e["reasoning"].clone();
                        if e["remoteMessageId"].is_string() {
                            m["remoteMessageId"] = e["remoteMessageId"].clone();
                        }
                        if e["reasoningTitle"].is_string() {
                            m["reasoningTitle"] = e["reasoningTitle"].clone();
                        }
                    }
                }
                m["status"] = json!(status);
                if e["detail"].is_string() {
                    m["detail"] = e["detail"].clone();
                }
            }
        }
        if c["draft"].as_str().unwrap_or("").is_empty()
            && c["draftAttachments"]
                .as_array()
                .is_none_or(|a| a.is_empty())
        {
            if let Some((text, attachments)) = restore_draft {
                c["draft"] = text;
                c["draftAttachments"] = if attachments.is_array() {
                    attachments
                } else {
                    json!([])
                };
            }
        }
    }
    let _ = db.execute(
        "UPDATE conversations SET payload=? WHERE id=?",
        params![c.to_string(), id],
    );
    if ["completed", "interrupted", "error"].contains(&kind) {
        storage::snapshot_best_effort(&db, &s.dir);
    }
    drop(db);
    if alert {
        reply_alert::deliver(
            app,
            c["provider"].as_str().unwrap_or_default(),
            id,
            foreground,
        );
    }
}
async fn rpc(app: &tauri::AppHandle, method: &str, params: Value) -> Result<Value, String> {
    let s = app.state::<State>();
    let mut guard = s.engine.lock().await;
    if guard
        .as_mut()
        .is_some_and(|p| p.child.try_wait().ok().flatten().is_some())
    {
        *guard = None;
    }
    if guard.is_none() {
        let (node, script) = if cfg!(debug_assertions) {
            (
                std::env::var_os("QUICKASK_NODE").unwrap_or("node".into()),
                PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../engine/index.mjs"),
            )
        } else {
            (
                std::env::current_exe()
                    .map_err(|e| e.to_string())?
                    .with_file_name(if cfg!(windows) {
                        "quickask-node.exe"
                    } else {
                        "quickask-node"
                    })
                    .into_os_string(),
                app.path()
                    .resource_dir()
                    .map_err(|e| e.to_string())?
                    .join("resources/engine.mjs"),
            )
        };
        let mut cmd = Command::new(node);
        cmd.arg(node_path(&script))
            .env(
                "QUICKASK_HOST_EXE",
                node_path(&std::env::current_exe().map_err(|e| e.to_string())?),
            )
            .arg(node_path(&s.dir))
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::from(
                std::fs::File::create(s.dir.join("engine-startup.log"))
                    .map_err(|e| e.to_string())?,
            ))
            .kill_on_drop(false);
        #[cfg(windows)]
        cmd.creation_flags(0x08000000);
        let mut child = cmd.spawn().map_err(|e| format!("无法启动后台引擎：{e}"))?;
        let stdin = child.stdin.take().unwrap();
        let stdout = child.stdout.take().unwrap();
        let app2 = app.clone();
        let pending = s.pending.clone();
        tauri::async_runtime::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            let mut stream_events = stream_events::StreamEvents::default();
            let mut flush = tokio::time::interval(Duration::from_millis(160));
            flush.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            loop {
                let line = tokio::select! {
                    line = lines.next_line() => match line { Ok(Some(line)) => line, _ => break },
                    _ = flush.tick() => {
                        stream_events.flush(|event| persist_event(&app2, event));
                        continue;
                    }
                };
                if let Ok(v) = serde_json::from_str::<Value>(&line) {
                    if let Some(e) = v.get("event") {
                        if e["kind"] == "handoff" {
                            let _ = app2.emit_to("main", "engine-event", e);
                            continue;
                        }
                        preparation_event(&app2, e);
                        stream_events.dispatch(
                            e,
                            |event| persist_event(&app2, event),
                            |event| {
                                let _ = app2.emit_to("main", "engine-event", event);
                            },
                        );
                    } else if let Some(id) = v["id"].as_str() {
                        if let Some(tx) = pending.lock().unwrap().remove(id) {
                            let _ = tx.send(if v["error"].is_string() {
                                Err(v["error"].as_str().unwrap().into())
                            } else {
                                Ok(v["result"].clone())
                            });
                        }
                    }
                }
            }
            stream_events.flush(|event| persist_event(&app2, event));
            for (_, tx) in pending.lock().unwrap().drain() {
                let _ = tx.send(Err("后台引擎已退出。".into()));
            }
            if app2.state::<State>().activation.clear_preparations() {
                refocus_prepared_window(&app2);
            }
            let _=app2.emit("engine-event",json!({"kind":"connection","status":"offline","detail":"后台已退出，可重新检查连接。"}));
        });
        *guard = Some(EngineProcess { child, stdin });
        // Initialization has its own ID so the regular response router stays uniform.
        let init = json!({"version":1,"id":"init","method":"initialize","params":settings(&s)})
            .to_string()
            + "\n";
        guard
            .as_mut()
            .unwrap()
            .stdin
            .write_all(init.as_bytes())
            .await
            .map_err(|e| e.to_string())?;
    }
    let id = uuid::Uuid::new_v4().to_string();
    let (tx, rx) = oneshot::channel();
    s.pending.lock().unwrap().insert(id.clone(), tx);
    let line = json!({"version":1,"id":id,"method":method,"params":params}).to_string() + "\n";
    if let Err(e) = guard
        .as_mut()
        .unwrap()
        .stdin
        .write_all(line.as_bytes())
        .await
    {
        s.pending.lock().unwrap().remove(&id);
        return Err(e.to_string());
    }
    drop(guard);
    match tokio::time::timeout(Duration::from_secs(360), rx).await {
        Ok(Ok(r)) => r,
        _ => {
            s.pending.lock().unwrap().remove(&id);
            Err("后台操作超时，请检查连接状态。".into())
        }
    }
}
#[tauri::command]
fn storage_notice(s: tauri::State<State>) -> Option<String> {
    s.storage_notice.lock().unwrap().take()
}
#[tauri::command]
fn load_settings(s: tauri::State<State>) -> Value {
    settings(&s)
}
#[tauri::command]
fn list_conversations(s: tauri::State<State>, offset: u32) -> Result<Value, String> {
    let db = s.db.lock().unwrap();
    let mut q = db
        .prepare("SELECT payload FROM conversations ORDER BY updated DESC LIMIT 50 OFFSET ?")
        .map_err(|e| e.to_string())?;
    let rows = q
        .query_map([offset], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for row in rows {
        let mut c: Value =
            serde_json::from_str(&row.map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        c["messages"] = json!([]);
        out.push(c);
    }
    Ok(json!(out))
}
#[tauri::command]
fn get_conversation(s: tauri::State<State>, id: String) -> Result<Value, String> {
    let raw: String =
        s.db.lock()
            .unwrap()
            .query_row("SELECT payload FROM conversations WHERE id=?", [id], |r| {
                r.get(0)
            })
            .map_err(|e| e.to_string())?;
    serde_json::from_str(&raw).map_err(|e| e.to_string())
}
#[tauri::command]
fn save_conversation(s: tauri::State<State>, conversation: Value) -> Result<(), String> {
    let id = conversation["id"].as_str().ok_or("Missing id")?;
    let db = s.db.lock().unwrap();
    db.execute("INSERT INTO conversations(id,updated,payload) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET updated=excluded.updated,payload=excluded.payload",params![id,conversation["updatedAt"].as_u64().unwrap_or(now()),conversation.to_string()]).map_err(|e|e.to_string())?;
    storage::snapshot_best_effort(&db, &s.dir);
    Ok(())
}
#[tauri::command]
fn save_draft(
    s: tauri::State<State>,
    id: String,
    draft: String,
    attachments: Value,
) -> Result<(), String> {
    let db = s.db.lock().unwrap();
    let raw: String = db
        .query_row("SELECT payload FROM conversations WHERE id=?", [&id], |r| {
            r.get(0)
        })
        .map_err(|e| e.to_string())?;
    let mut c: Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
    c["draft"] = json!(draft);
    c["draftAttachments"] = attachments;
    db.execute(
        "UPDATE conversations SET payload=? WHERE id=?",
        params![c.to_string(), id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}
#[tauri::command]
async fn engine_call(
    app: tauri::AppHandle,
    method: String,
    mut params: Value,
) -> Result<Value, String> {
    if ![
        "initialize",
        "login",
        "showPage",
        "summarize",
        "check",
        "send",
        "cancel",
        "export",
        "warm",
    ]
    .contains(&method.as_str())
    {
        return Err("Unsupported command".into());
    }
    if method == "send" || method == "summarize" || (method == "warm" && params["conversationId"].is_string()) {
        let state = app.state::<State>();
        let id = params["conversationId"].as_str().ok_or("缺少会话标识")?;
        let raw: String = state
            .db
            .lock()
            .unwrap()
            .query_row("SELECT payload FROM conversations WHERE id=?", [id], |r| {
                r.get(0)
            })
            .map_err(|_| "本地会话不存在")?;
        let conversation: Value = serde_json::from_str(&raw).map_err(|_| "本地会话无法读取")?;
        let provider = conversation["provider"].as_str().unwrap_or("deepseek");
        if params["provider"].is_string() && params["provider"] != provider {
            return Err("供应商与会话不匹配，未发送消息".into());
        }
        params["provider"] = json!(provider);
        if method == "send" {
            // A delayed login or handoff may have started before the user opted out.
            params["interactiveArtifacts"] = json!(
                params["interactiveArtifacts"] == true && settings(&state)["interactiveArtifacts"] == true
            );
        }
        if method == "summarize" {
            params["sourceRemoteId"] = conversation["remoteConversationId"].clone();
            params["remoteConversationId"] = Value::Null;
        } else {
            params["remoteConversationId"] = conversation["remoteConversationId"].clone();
        }
    }
    // Record visibility before the RPC: the worker can open a browser before
    // the enqueue acknowledgement. Only refocus panels the user kept open.
    let lease = if method == "send" {
        params["requestId"].as_str().ok_or("缺少请求标识")?;
        Some(format!("enqueue-{}", uuid::Uuid::new_v4()))
    } else if ["login", "check"].contains(&method.as_str()) {
        Some(format!("control-{}", uuid::Uuid::new_v4()))
    } else {
        None
    };
    let owned = lease
        .as_deref()
        .is_some_and(|id| begin_preparation(&app, id));
    let result = rpc(&app, &method, params).await;
    if owned {
        if let Some(id) = lease.as_deref() {
            finish_preparation(&app, id, method != "send" || result.is_err());
        }
    }
    result
}
#[tauri::command]
async fn save_settings(app: tauri::AppHandle, mut value: Value) -> Result<(), String> {
    preferences::normalize(&mut value);
    let s = app.state::<State>();
    let old = settings(&s);
    let hotkey = value["hotkey"].as_str().ok_or("请输入快捷键")?;
    let previous = old["hotkey"].as_str().unwrap_or("Ctrl+Alt+Space");
    if hotkey != previous {
        app.global_shortcut()
            .register(hotkey)
            .map_err(|e| format!("快捷键不可用，已保留原设置：{e}"))?;
    }
    let write =
        s.db.lock()
            .unwrap()
            .execute(
                "INSERT OR REPLACE INTO settings(key,value) VALUES('preferences',?)",
                [value.to_string()],
            )
            .map_err(|e| e.to_string());
    if hotkey != previous {
        let obsolete = if write.is_ok() { previous } else { hotkey };
        let _ = app.global_shortcut().unregister(obsolete);
    }
    write?;
    if old["language"] != value["language"] {
        app.state::<preferences::TrayLabels>()
            .update(preferences::language(&value));
    }
    if old["notifications"] != value["notifications"] && value["notifications"] == false {
        reply_alert::clear_badge(&app);
    }
    if old["memoryMode"] != value["memoryMode"] || old["language"] != value["language"] {
        // A cold worker loads the persisted preferences on first use.
        let running = s.engine.lock().await.is_some();
        if running {
            if let Err(error) = rpc(&app, "initialize", value).await {
                startup_log::write(&format!("Engine preferences refresh failed: {error}"));
            }
        }
    }
    Ok(())
}
#[tauri::command]
fn hide_window(app: tauri::AppHandle) {
    hide(&app)
}
#[tauri::command]
fn frontend_ready(app: tauri::AppHandle) -> u64 {
    let s = app.state::<State>();
    if s.activation.mark_ready() {
        show(&app);
        startup_log::write("Chat window ready");
    }
    s.activation.epoch()
}
#[tauri::command]
fn set_hotkey_recording(s: tauri::State<State>, recording: bool) {
    *s.recording_hotkey.lock().unwrap() = recording;
}
#[tauri::command]
fn save_attachment(
    s: tauri::State<State>,
    name: String,
    mime: String,
    data: String,
) -> Result<Value, String> {
    if !["image/png", "image/jpeg", "image/webp"].contains(&mime.as_str()) {
        return Err("支持 PNG/JPEG/WebP 图片".into());
    }
    if data.len() > 14 * 1024 * 1024 {
        return Err("图片超过 10 MiB".into());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|e| e.to_string())?;
    if bytes.len() > 10 * 1024 * 1024 {
        return Err("图片超过 10 MiB".into());
    }
    let ext = match mime.as_str() {
        "image/png" => "png",
        "image/jpeg" => "jpg",
        _ => "webp",
    };
    let id = uuid::Uuid::new_v4().to_string();
    let path = s.dir.join("attachments").join(format!("{id}.{ext}"));
    std::fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(json!({"id":id,"name":name,"mime":mime,"path":path.to_string_lossy()}))
}
#[tauri::command]
fn read_attachment(s: tauri::State<State>, path: String) -> Result<String, String> {
    let p = std::fs::canonicalize(path).map_err(|e| e.to_string())?;
    let root = std::fs::canonicalize(s.dir.join("attachments")).map_err(|e| e.to_string())?;
    if !p.starts_with(root) {
        return Err("Invalid attachment path".into());
    }
    Ok(base64::engine::general_purpose::STANDARD
        .encode(std::fs::read(p).map_err(|e| e.to_string())?))
}
fn setup_app(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let dir = app.path().app_local_data_dir()?;
    startup_log::write(&format!("storage directory: {}", dir.display()));
    let opened = storage::open(&dir).map_err(std::io::Error::other)?;
    app.manage(State {
        db: Mutex::new(opened.connection),
        dir,
        engine: AsyncMutex::new(None),
        pending: Arc::new(Mutex::new(HashMap::new())),
        hidden_at: Mutex::new(None),
        quitting: Mutex::new(false),
        recording_hotkey: Mutex::new(false),
        activation: window_activation::WindowActivation::default(),
        storage_notice: Mutex::new(opened.notice),
    });
    let cfg = settings(&app.state::<State>());
    app.state::<State>().db.lock().unwrap().execute(
        "INSERT OR REPLACE INTO settings(key,value) VALUES('preferences',?)",
        [cfg.to_string()],
    )?;
    #[cfg(target_os = "macos")]
    if let Some(window) = app.get_window("main") {
        if let Err(error) = window.set_visible_on_all_workspaces(true) {
            startup_log::write(&format!("Could not join Spaces: {error}"));
        }
    }
    let hotkey = cfg["hotkey"].as_str().unwrap_or("Ctrl+Alt+Space");
    match app.global_shortcut().register(hotkey) {
        Ok(()) => startup_log::write("Global shortcut registered"),
        Err(error) => {
            startup_log::write(&format!("Shortcut registration failed: {error}"));
            let state = app.state::<State>();
            let mut notice = state.storage_notice.lock().unwrap();
            let message = preferences::text(
                preferences::language(&cfg),
                "快捷键不可用，请换一个组合键。",
            );
            *notice = Some(match notice.take() {
                Some(existing) => format!("{existing} {message}"),
                None => message.to_owned(),
            });
        }
    }
    let open = MenuItem::with_id(app, "open", "打开 QuickAskAI", true, None::<&str>)?;
    let preferences = MenuItem::with_id(app, "settings", "设置", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &preferences, &quit])?;
    let labels = preferences::TrayLabels([open, preferences, quit]);
    labels.update(preferences::language(&cfg));
    app.manage(labels);
    TrayIconBuilder::with_id("quickaskai")
        .icon(tauri::image::Image::from_bytes(include_bytes!(
            "../icons/icon.png"
        ))?)
        .tooltip("QuickAskAI")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show(app),
            "settings" => {
                show(app);
                let _ = app.emit("open-settings", ());
            }
            "quit" => {
                *app.state::<State>().quitting.lock().unwrap() = true;
                let a = app.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = rpc(&a, "shutdown", json!({})).await;
                    a.exit(0);
                });
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

fn main() {
    if let Some(code) = browser_window::run_helper() {
        std::process::exit(code);
    }
    if let Some(code) = setup::preflight() {
        std::process::exit(code);
    }
    let context = tauri::generate_context!();
    if let Some(plan) = setup::Plan::detect() {
        setup::run(context, plan);
        return;
    }
    startup_log::install();
    let commands: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
        external_link::open_external_url,
        reference_preview::open_reference_preview,
        reference_preview::close_reference_preview,
        updates::check_update,
        updates::install_update,
        storage_notice,
        load_settings,
        list_conversations,
        get_conversation,
        save_conversation,
        save_draft,
        engine_call,
        save_settings,
        hide_window,
        frontend_ready,
        save_attachment,
        read_attachment,
        set_hotkey_recording
    ];
    #[cfg(windows)]
    let notice_handler: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool =
        tauri::generate_handler![windows_notice::notice_action];
    tauri::Builder::default()
        .invoke_system(artifacts::top_frame_ipc())
        .register_uri_scheme_protocol("qaartifact", artifacts::serve)
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::Pending::default())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _, event| {
                    if event.state() == ShortcutState::Pressed {
                        let Some(s) = app.try_state::<State>() else {
                            return;
                        };
                        if *s.recording_hotkey.lock().unwrap() {
                            return;
                        }
                        toggle_shortcut(app);
                    }
                })
                .build(),
        )
        .setup(|app| {
            if let Err(error) = setup_app(app) {
                startup_log::fatal(&error.to_string());
            }
            Ok(())
        })
        .on_window_event(|w, event| {
            if w.label() != "main" {
                return;
            }
            if let tauri::WindowEvent::Focused(focused) = event {
                if *focused {
                    reply_alert::clear_badge(w.app_handle());
                }
                if let Some(s) = w.try_state::<State>() {
                    if !*focused {
                        *s.recording_hotkey.lock().unwrap() = false;
                    }
                }
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if let Some(s) = w.try_state::<State>() {
                    if !*s.quitting.lock().unwrap() {
                        api.prevent_close();
                        hide(w.app_handle());
                    }
                }
            }
        })
        .invoke_handler(move |invoke| {
            #[cfg(windows)]
            if invoke
                .message
                .webview()
                .label()
                .starts_with("reply-notice-")
            {
                return notice_handler(invoke);
            }
            if reference_preview::allows_command(
                invoke.message.webview().label(),
                invoke.message.command(),
            ) {
                commands(invoke)
            } else {
                invoke.resolver.reject("此窗口无权访问该应用功能。");
                true
            }
        })
        .run(context)
        .expect("QuickAskAI failed to start");
}
