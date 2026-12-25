use std::fs;
use std::io::ErrorKind;
use std::path::Path;
use std::sync::{Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::Value;
use webboard_core::error::Result;
use webboard_core::CommandError;

struct Stored {
    stem: &'static str,
    title: &'static str,
    io: &'static str,
    corrupt: &'static str,
    writing: Mutex<()>,
}

static SETTINGS: Stored = Stored {
    stem: "settings",
    title: "Settings",
    io: "settings.io",
    corrupt: "settings.corrupt",
    writing: Mutex::new(()),
};

static TEMPLATES: Stored = Stored {
    stem: "templates",
    title: "Templates",
    io: "templates.io",
    corrupt: "templates.corrupt",
    writing: Mutex::new(()),
};

impl Stored {
    fn file(&self) -> String {
        format!("{}.json", self.stem)
    }

    fn failed(&self, message: String) -> CommandError {
        CommandError::new(self.io, message)
    }

    fn lock(&self) -> Result<MutexGuard<'_, ()>> {
        self.writing.lock().map_err(|_| {
            self.failed(format!(
                "{} are unusable after an earlier panic; restart WebBoard.",
                self.title
            ))
        })
    }

    fn read_in(&self, dir: &Path) -> Result<Value> {
        let file = self.file();
        let bytes = match fs::read(dir.join(&file)) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Value::Null),
            Err(e) => return Err(self.failed(format!("Could not read {file}: {e}"))),
        };
        serde_json::from_slice(&bytes)
            .map_err(|e| CommandError::new(self.corrupt, format!("{file} is not valid JSON: {e}")))
    }

    fn write_in(&self, dir: &Path, v: &Value) -> Result<()> {
        let file = self.file();
        let json = serde_json::to_vec(v)
            .map_err(|e| self.failed(format!("Could not encode {file}: {e}")))?;
        let _guard = self.lock()?;
        super::replace_file(dir, &file, &json)
            .map_err(|e| self.failed(format!("Could not save {file}: {e}")))
    }

    fn reset_in(&self, dir: &Path, secs: u64) -> Result<()> {
        let file = self.file();
        let _guard = self.lock()?;
        match fs::rename(
            dir.join(&file),
            dir.join(format!("{}.bad-{secs}.json", self.stem)),
        ) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
            Err(e) => Err(self.failed(format!("Could not set {file} aside: {e}"))),
        }
    }

    async fn run<T: Send + 'static>(
        &'static self,
        app: &tauri::AppHandle,
        cmd: &str,
        work: impl FnOnce(&Path) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let dir = super::app_dir(app, self.io)?;
        super::blocking(cmd, self.io, move || work(&dir)).await
    }

    async fn reset(&'static self, app: &tauri::AppHandle, cmd: &str) -> Result<()> {
        let secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|e| self.failed(format!("The system clock is before 1970: {e}")))?
            .as_secs();
        self.run(app, cmd, move |dir| self.reset_in(dir, secs))
            .await
    }
}

#[tauri::command]
pub async fn settings_read(app: tauri::AppHandle) -> Result<Value> {
    SETTINGS
        .run(&app, "settings_read", |dir| SETTINGS.read_in(dir))
        .await
}

#[tauri::command]
pub async fn settings_write(app: tauri::AppHandle, settings: Value) -> Result<()> {
    SETTINGS
        .run(&app, "settings_write", move |dir| {
            SETTINGS.write_in(dir, &settings)
        })
        .await
}

#[tauri::command]
pub async fn settings_reset(app: tauri::AppHandle) -> Result<()> {
    SETTINGS.reset(&app, "settings_reset").await
}

#[tauri::command]
pub async fn templates_read(app: tauri::AppHandle) -> Result<Value> {
    TEMPLATES
        .run(&app, "templates_read", |dir| TEMPLATES.read_in(dir))
        .await
}

#[tauri::command]
pub async fn templates_write(app: tauri::AppHandle, templates: Value) -> Result<()> {
    TEMPLATES
        .run(&app, "templates_write", move |dir| {
            TEMPLATES.write_in(dir, &templates)
        })
        .await
}

#[tauri::command]
pub async fn templates_reset(app: tauri::AppHandle) -> Result<()> {
    TEMPLATES.reset(&app, "templates_reset").await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};
    use std::fs;
    use tempfile::TempDir;

    #[test]
    fn settings_round_trip() {
        let tmp = TempDir::new().unwrap();
        assert_eq!(SETTINGS.read_in(tmp.path()).unwrap(), Value::Null);
        let v = json!({ "v": 1, "lastRegion": null, "names": { "P": "Beta" }, "syncedHeads": { "P": ["a1"] } });
        SETTINGS.write_in(tmp.path(), &v).unwrap();
        assert_eq!(SETTINGS.read_in(tmp.path()).unwrap(), v);
        let w = json!({ "v": 1, "lastRegion": null, "names": {} });
        SETTINGS.write_in(tmp.path(), &w).unwrap();
        assert_eq!(SETTINGS.read_in(tmp.path()).unwrap(), w);
        let mut names: Vec<String> = fs::read_dir(tmp.path())
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        assert_eq!(names, ["settings.json"]);
    }

    #[test]
    fn settings_write_into_a_missing_dir() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("app");
        SETTINGS.write_in(&dir, &json!({ "v": 1 })).unwrap();
        assert_eq!(SETTINGS.read_in(&dir).unwrap(), json!({ "v": 1 }));
    }

    #[test]
    fn settings_reset() {
        let tmp = TempDir::new().unwrap();
        fs::write(tmp.path().join("settings.json"), "{").unwrap();
        assert_eq!(
            SETTINGS.read_in(tmp.path()).unwrap_err().code,
            "settings.corrupt"
        );
        SETTINGS.reset_in(tmp.path(), 1_700_000_000).unwrap();
        assert_eq!(
            fs::read_to_string(tmp.path().join("settings.bad-1700000000.json")).unwrap(),
            "{"
        );
        assert!(!tmp.path().join("settings.json").exists());
        assert_eq!(SETTINGS.read_in(tmp.path()).unwrap(), Value::Null);
        let empty = TempDir::new().unwrap();
        SETTINGS.reset_in(empty.path(), 1_700_000_001).unwrap();
        assert_eq!(fs::read_dir(empty.path()).unwrap().count(), 0);
    }

    #[test]
    fn corrupt_settings() {
        let tmp = TempDir::new().unwrap();
        fs::write(tmp.path().join("settings.json"), "{").unwrap();
        let e = SETTINGS.read_in(tmp.path()).unwrap_err();
        assert_eq!(e.code, "settings.corrupt");
        assert!(
            e.message.starts_with("settings.json is not valid JSON: "),
            "{}",
            e.message
        );
        fs::write(tmp.path().join("device.json"), "{").unwrap();
        assert_eq!(
            crate::commands::device::device_info_in(tmp.path())
                .unwrap_err()
                .code,
            "device.io"
        );
    }

    #[test]
    fn settings_io_errors() {
        let tmp = TempDir::new().unwrap();
        fs::create_dir(tmp.path().join("settings.json")).unwrap();
        let e = SETTINGS.read_in(tmp.path()).unwrap_err();
        assert_eq!(e.code, "settings.io");
        assert!(
            e.message.starts_with("Could not read settings.json: "),
            "{}",
            e.message
        );
        let e = SETTINGS.write_in(tmp.path(), &json!({})).unwrap_err();
        assert_eq!(e.code, "settings.io");
        assert!(
            e.message.starts_with("Could not save settings.json: "),
            "{}",
            e.message
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_reset_that_cannot_reach_the_folder_is_settings_io() {
        let tmp = TempDir::new().unwrap();
        let file = tmp.path().join("plain");
        fs::write(&file, "x").unwrap();
        let e = SETTINGS.reset_in(&file, 1).unwrap_err();
        assert_eq!(e.code, "settings.io");
        assert!(
            e.message.starts_with("Could not set settings.json aside: "),
            "{}",
            e.message
        );
    }

    #[test]
    fn templates_round_trip() {
        let tmp = TempDir::new().unwrap();
        assert_eq!(TEMPLATES.read_in(tmp.path()).unwrap(), Value::Null);
        let v = json!({ "v": 1, "templates": [{ "id": "t1", "name": "Night run", "savedAt": 1000, "writes": [["pn", "Night run"]], "notes": { "T1": "" } }] });
        TEMPLATES.write_in(tmp.path(), &v).unwrap();
        assert_eq!(TEMPLATES.read_in(tmp.path()).unwrap(), v);
        let w = json!({ "v": 1, "templates": [] });
        TEMPLATES.write_in(tmp.path(), &w).unwrap();
        assert_eq!(TEMPLATES.read_in(tmp.path()).unwrap(), w);
        assert_eq!(names_in(tmp.path()), ["templates.json"]);
    }

    #[test]
    fn templates_and_settings_leave_each_other_untouched() {
        let tmp = TempDir::new().unwrap();
        SETTINGS.write_in(tmp.path(), &json!({ "v": 1 })).unwrap();
        TEMPLATES
            .write_in(tmp.path(), &json!({ "v": 1, "templates": [] }))
            .unwrap();
        assert_eq!(SETTINGS.read_in(tmp.path()).unwrap(), json!({ "v": 1 }));
        SETTINGS
            .write_in(tmp.path(), &json!({ "v": 1, "names": {} }))
            .unwrap();
        assert_eq!(
            TEMPLATES.read_in(tmp.path()).unwrap(),
            json!({ "v": 1, "templates": [] })
        );
        TEMPLATES.reset_in(tmp.path(), 1_700_000_000).unwrap();
        assert_eq!(
            names_in(tmp.path()),
            ["settings.json", "templates.bad-1700000000.json"]
        );
    }

    #[test]
    fn a_templates_reset_keeps_the_broken_file() {
        let tmp = TempDir::new().unwrap();
        fs::write(tmp.path().join("templates.json"), "{").unwrap();
        let e = TEMPLATES.read_in(tmp.path()).unwrap_err();
        assert_eq!(e.code, "templates.corrupt");
        assert!(
            e.message.starts_with("templates.json is not valid JSON: "),
            "{}",
            e.message
        );
        TEMPLATES.reset_in(tmp.path(), 1_700_000_000).unwrap();
        assert_eq!(
            fs::read_to_string(tmp.path().join("templates.bad-1700000000.json")).unwrap(),
            "{"
        );
        assert_eq!(TEMPLATES.read_in(tmp.path()).unwrap(), Value::Null);
        let empty = TempDir::new().unwrap();
        TEMPLATES.reset_in(empty.path(), 1_700_000_001).unwrap();
        assert_eq!(names_in(empty.path()), Vec::<String>::new());
    }

    #[test]
    fn templates_io_errors() {
        let tmp = TempDir::new().unwrap();
        fs::create_dir(tmp.path().join("templates.json")).unwrap();
        let read = TEMPLATES.read_in(tmp.path()).unwrap_err();
        let write = TEMPLATES.write_in(tmp.path(), &json!({})).unwrap_err();
        [
            (read, "Could not read templates.json: "),
            (write, "Could not save templates.json: "),
        ]
        .into_iter()
        .for_each(|(e, start)| {
            assert_eq!(e.code, "templates.io");
            assert!(e.message.starts_with(start), "{}", e.message);
        });
    }

    fn names_in(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }
}
