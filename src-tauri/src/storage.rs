use rusqlite::{params, Connection, DatabaseName, Error, ErrorCode, OpenFlags};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    time::Duration,
};

const DATABASE: &str = "quickaskai.db";
const SNAPSHOT: &str = "quickaskai.last-good.db";
const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS conversations(id TEXT PRIMARY KEY,updated INTEGER NOT NULL,payload TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS conversation_updated ON conversations(updated);";

pub struct Opened {
    pub connection: Connection,
    pub notice: Option<String>,
}

fn corrupt(error: &Error) -> bool {
    matches!(error, Error::SqliteFailure(code, _) if matches!(code.code, ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase))
}

fn integrity(db: &Connection) -> rusqlite::Result<Option<String>> {
    let mut statement = db.prepare("PRAGMA integrity_check(10)")?;
    let results = statement
        .query_map([], |row| row.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok((results != ["ok"]).then(|| results.join("; ")))
}

fn connect(path: &Path) -> rusqlite::Result<Connection> {
    let db = Connection::open(path)?;
    db.busy_timeout(Duration::from_secs(1))?;
    Ok(db)
}

pub fn open(dir: &Path) -> Result<Opened, String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let path = dir.join(DATABASE);
    // A read/write probe can checkpoint a malformed WAL on close. Inspect
    // existing files read-only, before backup or opening any writable connection.
    let probe = (|| -> rusqlite::Result<Option<String>> {
        if !path.exists() {
            return Ok(None);
        }
        let db = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        db.busy_timeout(Duration::from_secs(1))?;
        integrity(&db)
    })();
    let damaged = match probe {
        Ok(result) => result,
        Err(error) if corrupt(&error) => Some(error.to_string()),
        Err(error) => return Err(format!("数据库暂时不可用，未修改原文件：{error}")),
    };
    let (db, notice) = if let Some(reason) = damaged {
        recover(dir, &reason)?
    } else {
        (
            connect(&path).map_err(|e| format!("无法打开数据库 {}：{e}", path.display()))?,
            None,
        )
    };
    db.execute_batch(SCHEMA).map_err(|e| e.to_string())?;
    db.pragma_update(None, "journal_mode", "WAL")
        .map_err(|e| e.to_string())?;
    mark_interrupted(&db).map_err(|e| e.to_string())?;
    snapshot_best_effort(&db, dir);
    Ok(Opened {
        connection: db,
        notice,
    })
}

// SQLite's online backup copies committed WAL pages too; copying only the .db
// file while a WAL database is open would create an incomplete backup.
pub fn snapshot(db: &Connection, dir: &Path) -> Result<(), String> {
    let temporary = dir.join(format!(".snapshot-{}.db", uuid::Uuid::new_v4()));
    let result = (|| {
        db.backup(DatabaseName::Main, &temporary, None)
            .map_err(|e| e.to_string())?;
        let checked = connect(&temporary).map_err(|e| e.to_string())?;
        checked
            .pragma_update(None, "journal_mode", "DELETE")
            .map_err(|e| e.to_string())?;
        if let Some(error) = integrity(&checked).map_err(|e| e.to_string())? {
            return Err(error);
        }
        drop(checked);
        fs::OpenOptions::new()
            .write(true)
            .open(&temporary)
            .and_then(|f| f.sync_all())
            .map_err(|e| e.to_string())?;
        fs::rename(&temporary, dir.join(SNAPSHOT)).map_err(|e| e.to_string())
    })();
    if result.is_err() {
        let _ = fs::remove_file(temporary);
    }
    result
}

pub fn snapshot_best_effort(db: &Connection, dir: &Path) {
    if let Err(error) = snapshot(db, dir) {
        crate::startup_log::write(&format!("snapshot not updated: {error}"));
    }
}

// Keep one verified pre-upgrade copy outside the bundle data directory.
// No profile, cookies, or attachments are duplicated. Do not replace a
// known-good copy with a missing, empty or structurally damaged database.
pub fn before_upgrade(dir: &Path) -> Result<(), String> {
    let source = dir.join(DATABASE);
    if !source.try_exists().map_err(|e| e.to_string())? {
        return Ok(());
    }
    let db = Connection::open_with_flags(&source, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| e.to_string())?;
    db.busy_timeout(Duration::from_secs(4))
        .map_err(|e| e.to_string())?;
    db.prepare("SELECT payload FROM conversations LIMIT 1")
        .map_err(|e| e.to_string())?;
    db.prepare("SELECT value FROM settings LIMIT 1")
        .map_err(|e| e.to_string())?;
    let destination = dir.with_file_name("QuickAskAI-Backups");
    fs::create_dir_all(&destination).map_err(|e| e.to_string())?;
    if !fs::symlink_metadata(&destination)
        .map_err(|e| e.to_string())?
        .is_dir()
    {
        return Err("Invalid backup folder".into());
    }
    snapshot(&db, &destination)
}

#[derive(Default)]
struct Rows {
    conversations: BTreeMap<String, (i64, String)>,
    settings: BTreeMap<String, String>,
    warnings: Vec<String>,
}

fn read_rows(path: &Path) -> Rows {
    let mut result = Rows::default();
    let db = match Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY) {
        Ok(db) => db,
        Err(error) => {
            result.warnings.push(error.to_string());
            return result;
        }
    };
    // Force table scans so corrupt secondary/primary-key indexes cannot hide
    // otherwise readable rows. Never scan freed pages or resurrect deleted rows.
    let chats = (|| -> rusqlite::Result<()> {
        let mut statement =
            db.prepare("SELECT id,updated,payload FROM conversations NOT INDEXED")?;
        let mut rows = statement.query([])?;
        while let Some(row) = rows.next()? {
            let record = (|| -> rusqlite::Result<(String, i64, String)> {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?))
            })();
            match record {
                Ok((id, updated, payload)) => match serde_json::from_str::<Value>(&payload) {
                    Ok(value)
                        if value["id"].as_str() == Some(&id) && value["messages"].is_array() =>
                    {
                        result.conversations.insert(id, (updated, payload));
                    }
                    _ => result
                        .warnings
                        .push("一条对话的 JSON 无法验证，原数据保留在备份中".into()),
                },
                Err(error) => result.warnings.push(error.to_string()),
            }
        }
        Ok(())
    })();
    if let Err(error) = chats {
        result.warnings.push(format!("conversations: {error}"));
    }
    let preferences = (|| -> rusqlite::Result<()> {
        let mut statement = db.prepare("SELECT key,value FROM settings NOT INDEXED")?;
        let mut rows = statement.query([])?;
        while let Some(row) = rows.next()? {
            match (row.get::<_, String>(0), row.get::<_, String>(1)) {
                (Ok(key), Ok(value)) if serde_json::from_str::<Value>(&value).is_ok() => {
                    result.settings.insert(key, value);
                }
                _ => result
                    .warnings
                    .push("一项设置无法验证，原数据保留在备份中".into()),
            }
        }
        Ok(())
    })();
    if let Err(error) = preferences {
        result.warnings.push(format!("settings: {error}"));
    }
    result
}

fn copy_family(source: &Path, destination: &Path) -> Result<(), String> {
    for suffix in ["", "-wal", "-shm", "-journal"] {
        let from = PathBuf::from(format!("{}{suffix}", source.display()));
        if from.exists() {
            let to = PathBuf::from(format!("{}{suffix}", destination.display()));
            fs::copy(&from, &to).map_err(|e| format!("无法备份 {}：{e}", from.display()))?;
        }
    }
    Ok(())
}

fn recover(dir: &Path, reason: &str) -> Result<(Connection, Option<String>), String> {
    let archive = dir.join("recovery").join(uuid::Uuid::new_v4().to_string());
    let original = archive.join("original");
    let work = archive.join("work");
    fs::create_dir_all(&original)
        .and_then(|_| fs::create_dir_all(&work))
        .map_err(|e| e.to_string())?;
    let source = dir.join(DATABASE);
    copy_family(&source, &original.join(DATABASE))?;
    // Work on a second copy; the byte-for-byte original and its WAL stay untouched.
    copy_family(&original.join(DATABASE), &work.join(DATABASE))?;
    let mut rows = read_rows(&work.join(DATABASE));
    let mut from_snapshot = 0;
    let mut from_checkpoint = 0;
    let snapshot_path = dir.join(SNAPSHOT);
    if snapshot_path.exists() {
        fs::copy(&snapshot_path, original.join(SNAPSHOT)).map_err(|e| e.to_string())?;
        if let Ok(backup) =
            Connection::open_with_flags(&snapshot_path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        {
            if matches!(integrity(&backup), Ok(None)) {
                drop(backup);
                let saved = read_rows(&snapshot_path);
                for (id, value) in saved.conversations {
                    if !rows.conversations.contains_key(&id) {
                        rows.conversations.insert(id, value);
                        from_snapshot += 1;
                    }
                }
                for (key, value) in saved.settings {
                    rows.settings.entry(key).or_insert(value);
                }
            }
        }
    }
    // A damaged/inconsistent WAL can obscure a still-readable last checkpoint.
    // Read a separate main-file copy only after preserving the full original family.
    if !rows.warnings.is_empty() {
        let checkpoint = archive.join("checkpointed.db");
        fs::copy(original.join(DATABASE), &checkpoint).map_err(|e| e.to_string())?;
        let saved = read_rows(&checkpoint);
        for (id, value) in saved.conversations {
            if !rows.conversations.contains_key(&id) {
                rows.conversations.insert(id, value);
                from_checkpoint += 1;
            }
        }
        for (key, value) in saved.settings {
            rows.settings.entry(key).or_insert(value);
        }
    }
    let replacement = archive.join("recovered.db");
    let mut rebuilt = connect(&replacement).map_err(|e| e.to_string())?;
    rebuilt.execute_batch(SCHEMA).map_err(|e| e.to_string())?;
    let transaction = rebuilt.transaction().map_err(|e| e.to_string())?;
    for (id, (updated, payload)) in &rows.conversations {
        transaction
            .execute(
                "INSERT INTO conversations(id,updated,payload) VALUES(?,?,?)",
                params![id, updated, payload],
            )
            .map_err(|e| e.to_string())?;
    }
    for (key, value) in &rows.settings {
        transaction
            .execute(
                "INSERT INTO settings(key,value) VALUES(?,?)",
                params![key, value],
            )
            .map_err(|e| e.to_string())?;
    }
    transaction.commit().map_err(|e| e.to_string())?;
    if let Some(error) = integrity(&rebuilt).map_err(|e| e.to_string())? {
        return Err(format!("恢复后的数据库未通过验证，原文件保留：{error}"));
    }
    drop(rebuilt);
    fs::OpenOptions::new()
        .write(true)
        .open(&replacement)
        .and_then(|f| f.sync_all())
        .map_err(|e| e.to_string())?;
    let report = json!({"reason": reason, "conversations": rows.conversations.len(), "settings": rows.settings.len(), "fromSnapshot": from_snapshot, "fromCheckpoint": from_checkpoint, "warnings": rows.warnings, "originalBackup": original});
    fs::write(
        archive.join("report.json"),
        serde_json::to_vec_pretty(&report).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    let quarantine = archive.join("quarantined");
    fs::create_dir(&quarantine).map_err(|e| e.to_string())?;
    let mut moved = Vec::new();
    let installed = (|| -> std::io::Result<()> {
        for suffix in ["-wal", "-shm", "-journal", ""] {
            let from = dir.join(format!("{DATABASE}{suffix}"));
            if from.exists() {
                let to = quarantine.join(format!("{DATABASE}{suffix}"));
                fs::rename(&from, &to)?;
                moved.push((from, to));
            }
        }
        fs::rename(&replacement, &source)
    })();
    if let Err(error) = installed {
        for (from, to) in moved.into_iter().rev() {
            let _ = fs::rename(to, from);
        }
        return Err(format!(
            "数据库恢复文件已保留，无法替换正在使用的原文件：{error}；备份：{}",
            archive.display()
        ));
    }
    crate::startup_log::write(&format!("storage recovered: {report}"));
    let detail = if rows.conversations.is_empty() && !rows.warnings.is_empty() {
        "历史未能自动读取，请保留备份以便进一步恢复。"
    } else if rows.warnings.is_empty() && from_snapshot == 0 {
        ""
    } else {
        "部分原数据不可读，已尽可能从有效数据、检查点和最近备份恢复。"
    };
    let notice = format!(
        "本地数据库已重建，恢复 {} 条对话。{detail}原文件备份：{}",
        rows.conversations.len(),
        original.display()
    );
    let db = connect(&source).map_err(|e| e.to_string())?;
    Ok((db, Some(notice)))
}

pub fn mark_interrupted(db: &Connection) -> rusqlite::Result<usize> {
    let rows = {
        let mut statement = db.prepare("SELECT id,payload FROM conversations")?;
        let values = statement
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        values
    };
    let mut count = 0;
    for (id, raw) in rows {
        let Ok(mut value) = serde_json::from_str::<Value>(&raw) else {
            continue;
        };
        if !["queued", "generating", "uploading"].contains(&value["status"].as_str().unwrap_or(""))
        {
            continue;
        }
        value["status"] = json!("interrupted");
        if let Some(messages) = value["messages"].as_array_mut() {
            for message in messages {
                if ["queued", "generating", "uploading"]
                    .contains(&message["status"].as_str().unwrap_or(""))
                {
                    message["status"] = json!("interrupted");
                    message["detail"] = json!("上次运行已结束，请检查官网后继续。");
                }
            }
        }
        count += db.execute(
            "UPDATE conversations SET payload=? WHERE id=?",
            params![value.to_string(), id],
        )?;
    }
    Ok(count)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Seek, SeekFrom, Write};

    struct Fixture(PathBuf);
    #[test]
    fn upgrade_keeps_committed_wal_and_previous_backup_outside_app_data() {
        let root = Fixture::new();
        let data = root.0.join("ai.quickask.desktop");
        let copy = root.0.join("QuickAskAI-Backups").join(SNAPSHOT);
        before_upgrade(&data).unwrap();
        assert!(!copy.exists());
        let db = open(&data).unwrap().connection;
        db.execute("INSERT INTO settings VALUES('test','from WAL')", [])
            .unwrap();
        before_upgrade(&data).unwrap();
        drop(db);
        let good = fs::read(&copy).unwrap();
        fs::write(data.join(DATABASE), b"invalid").unwrap();
        assert!(before_upgrade(&data).is_err());
        assert_eq!(fs::read(&copy).unwrap(), good);
        let saved = connect(&copy).unwrap();
        assert_eq!(
            saved
                .query_row("SELECT value FROM settings WHERE key='test'", [], |r| {
                    r.get::<_, String>(0)
                })
                .unwrap(),
            "from WAL"
        );
    }
    impl Fixture {
        fn new() -> Self {
            let path =
                std::env::temp_dir().join(format!("quickask-storage-{}", uuid::Uuid::new_v4()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
        fn path(&self) -> PathBuf {
            self.0.join(DATABASE)
        }
        fn seed(&self) -> Connection {
            let db = connect(&self.path()).unwrap();
            db.execute_batch(SCHEMA).unwrap();
            db.execute(
                "INSERT INTO settings VALUES('preferences',?)",
                [json!({"hotkey":"Ctrl+Alt+Space","theme":"dark"}).to_string()],
            )
            .unwrap();
            db
        }
        fn archives(&self) -> Vec<PathBuf> {
            fs::read_dir(self.0.join("recovery"))
                .map(|v| v.map(|e| e.unwrap().path()).collect())
                .unwrap_or_default()
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            // Delete only the exact, uniquely named test folder created above.
            if self.0.parent() == Some(std::env::temp_dir().as_path())
                && self
                    .0
                    .file_name()
                    .unwrap()
                    .to_string_lossy()
                    .starts_with("quickask-storage-")
            {
                let _ = fs::remove_dir_all(&self.0);
            }
        }
    }
    fn chat(db: &Connection, id: &str, status: &str) -> String {
        let payload = json!({"id":id,"provider":"qianwen","title":"本地恢复测试","remoteConversationId":"remote-test","status":status,"draft":"待发送草稿","draftAttachments":[],"messages":[{"id":"user","role":"user","content":"原始问题"},{"id":"answer","role":"assistant","content":"已接收的部分回答","status":status}]}).to_string();
        db.execute(
            "INSERT INTO conversations VALUES(?,42,?)",
            params![id, payload],
        )
        .unwrap();
        payload
    }
    fn count(db: &Connection) -> i64 {
        db.query_row("SELECT count(*) FROM conversations", [], |r| r.get(0))
            .unwrap()
    }

    #[test]
    fn repairs_a_corrupt_index_without_losing_conversations_settings_or_backup_bytes() {
        let f = Fixture::new();
        let db = f.seed();
        let original = chat(&db, "c1", "complete");
        for index in 2..30 {
            chat(&db, &format!("c{index}"), "complete");
        }
        let root: u64 = db
            .query_row(
                "SELECT rootpage FROM sqlite_master WHERE name='conversation_updated'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let page_size: u64 = db
            .pragma_query_value(None, "page_size", |r| r.get(0))
            .unwrap();
        drop(db);
        let mut file = fs::OpenOptions::new().write(true).open(f.path()).unwrap();
        file.seek(SeekFrom::Start((root - 1) * page_size)).unwrap();
        file.write_all(&[0xff]).unwrap();
        drop(file);
        let damaged = fs::read(f.path()).unwrap();
        let opened = open(&f.0).unwrap();
        assert!(opened.notice.as_ref().unwrap().contains("29 条对话"));
        assert_eq!(count(&opened.connection), 29);
        assert_eq!(integrity(&opened.connection).unwrap(), None);
        let restored: String = opened
            .connection
            .query_row("SELECT payload FROM conversations WHERE id='c1'", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(restored, original);
        let prefs: String = opened
            .connection
            .query_row(
                "SELECT value FROM settings WHERE key='preferences'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(prefs.contains("dark"));
        let archives = f.archives();
        assert_eq!(archives.len(), 1);
        assert_eq!(
            fs::read(archives[0].join("original").join(DATABASE)).unwrap(),
            damaged
        );
    }

    #[test]
    fn a_verified_snapshot_restores_wal_commits_after_header_damage() {
        let f = Fixture::new();
        let opened = open(&f.0).unwrap();
        let payload = chat(&opened.connection, "wal-chat", "complete");
        assert!(f.0.join(format!("{DATABASE}-wal")).exists());
        snapshot(&opened.connection, &f.0).unwrap();
        drop(opened);
        let mut file = fs::OpenOptions::new().write(true).open(f.path()).unwrap();
        file.write_all(b"damaged header!!").unwrap();
        drop(file);
        let restored = open(&f.0).unwrap();
        assert_eq!(count(&restored.connection), 1);
        let raw: String = restored
            .connection
            .query_row("SELECT payload FROM conversations", [], |r| r.get(0))
            .unwrap();
        assert_eq!(raw, payload);
        let report: Value =
            serde_json::from_slice(&fs::read(f.archives()[0].join("report.json")).unwrap())
                .unwrap();
        assert_eq!(report["fromSnapshot"], 1);
    }

    #[test]
    fn an_unreadable_wal_schema_can_recover_the_last_checkpoint_without_a_snapshot() {
        let source = Fixture::new();
        let db = source.seed();
        let payload = chat(&db, "checkpoint-chat", "complete");
        db.execute_batch(
            "PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;
            PRAGMA writable_schema=ON;
            UPDATE sqlite_master SET rootpage=2147483647 WHERE name='conversations';
            PRAGMA writable_schema=OFF;",
        )
        .unwrap();
        // Copy while the source is still open, so SQLite cannot checkpoint the
        // deliberately damaged test WAL into the known-good main file.
        let destination = Fixture::new();
        copy_family(&source.path(), &destination.path()).unwrap();
        let wal_bytes = fs::read(destination.0.join(format!("{DATABASE}-wal"))).unwrap();
        assert!(!wal_bytes.is_empty());
        let restored = open(&destination.0).unwrap();
        assert_eq!(count(&restored.connection), 1);
        let raw: String = restored
            .connection
            .query_row("SELECT payload FROM conversations", [], |r| r.get(0))
            .unwrap();
        assert_eq!(raw, payload);
        let archive = &destination.archives()[0];
        assert_eq!(
            fs::read(archive.join("original").join(format!("{DATABASE}-wal"))).unwrap(),
            wal_bytes
        );
        let report: Value =
            serde_json::from_slice(&fs::read(archive.join("report.json")).unwrap()).unwrap();
        assert_eq!(report["fromCheckpoint"], 1);
        assert_eq!(integrity(&restored.connection).unwrap(), None);
    }

    #[test]
    fn unreadable_data_is_quarantined_with_an_explicit_notice_and_a_usable_database() {
        let f = Fixture::new();
        let bytes = b"not a sqlite database; keep every byte";
        fs::write(f.path(), bytes).unwrap();
        let opened = open(&f.0).unwrap();
        assert_eq!(count(&opened.connection), 0);
        assert!(opened.notice.as_ref().unwrap().contains("历史未能自动读取"));
        assert_eq!(
            fs::read(f.archives()[0].join("original").join(DATABASE)).unwrap(),
            bytes
        );
        chat(&opened.connection, "new", "complete");
        assert_eq!(count(&opened.connection), 1);
    }

    #[test]
    fn a_busy_database_is_not_quarantined_or_reset() {
        let f = Fixture::new();
        let db = f.seed();
        chat(&db, "busy", "complete");
        db.execute_batch("BEGIN EXCLUSIVE").unwrap();
        let error = open(&f.0).err().expect("Should report the lock");
        assert!(error.contains("未修改原文件"));
        assert!(f.archives().is_empty());
        db.execute_batch("ROLLBACK").unwrap();
        assert_eq!(count(&db), 1);
    }

    #[test]
    fn a_failed_backup_does_not_replace_the_original() {
        let f = Fixture::new();
        let bytes = b"malformed sqlite file";
        fs::write(f.path(), bytes).unwrap();
        fs::write(f.0.join("recovery"), b"occupied name").unwrap();
        assert!(open(&f.0).is_err());
        assert_eq!(fs::read(f.path()).unwrap(), bytes);
    }

    #[test]
    fn startup_only_updates_interrupted_conversations() {
        let f = Fixture::new();
        let db = f.seed();
        let complete = chat(&db, "done", "complete");
        chat(&db, "pending", "generating");
        let before = db.total_changes();
        assert_eq!(mark_interrupted(&db).unwrap(), 1);
        assert_eq!(db.total_changes() - before, 1);
        assert_eq!(mark_interrupted(&db).unwrap(), 0);
        let unchanged: String = db
            .query_row(
                "SELECT payload FROM conversations WHERE id='done'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(unchanged, complete);
        let interrupted: String = db
            .query_row(
                "SELECT payload FROM conversations WHERE id='pending'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let value: Value = serde_json::from_str(&interrupted).unwrap();
        assert_eq!(value["status"], "interrupted");
        assert_eq!(value["messages"][1]["content"], "已接收的部分回答");
        assert_eq!(value["draft"], "待发送草稿");
    }
}
