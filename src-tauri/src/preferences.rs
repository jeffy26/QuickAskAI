use serde_json::{json, Value};
use std::sync::LazyLock;
use tauri::menu::MenuItem;

static STRINGS: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../src/locales.json"))
        .expect("valid bundled translations")
});

pub fn text<'a>(language: &str, key: &'a str) -> &'a str {
    STRINGS[key][language].as_str().unwrap_or(key)
}

pub fn language(settings: &Value) -> &str {
    settings["language"].as_str().unwrap_or("en")
}

#[cfg(windows)]
fn chinese_system() -> bool {
    // The low ten bits identify the primary UI language across Chinese regions.
    unsafe { windows::Win32::Globalization::GetUserDefaultUILanguage() & 0x3ff == 0x04 }
}

#[cfg(target_os = "macos")]
fn chinese_system() -> bool {
    std::process::Command::new("/usr/bin/defaults")
        .args(["read", "-g", "AppleLanguages"])
        .output()
        .is_ok_and(|out| {
            String::from_utf8_lossy(&out.stdout)
                .split(['"', '(', ' ', '\n', '\t', ','])
                .find(|s| !s.is_empty())
                .is_some_and(|s| s.starts_with("zh"))
        })
}

#[cfg(not(any(windows, target_os = "macos")))]
fn chinese_system() -> bool {
    ["LC_ALL", "LC_MESSAGES", "LANG"]
        .iter()
        .filter_map(|key| std::env::var(key).ok())
        .find(|v| !v.is_empty())
        .is_some_and(|v| v.starts_with("zh"))
}

pub fn normalize(value: &mut Value) {
    let Some(prefs) = value.as_object_mut() else {
        return;
    };
    prefs.remove("browserPath");
    if !matches!(
        prefs.get("language").and_then(Value::as_str),
        Some("zh" | "en" | "ja" | "ko" | "ru" | "fr" | "es")
    ) {
        prefs.insert(
            "language".into(),
            json!(if chinese_system() { "zh" } else { "en" }),
        );
    }
    prefs.entry("theme").or_insert(json!("system"));
    prefs.entry("background").or_insert(json!("static"));
    prefs.entry("sound").or_insert(json!(true));
    prefs.entry("notifications").or_insert(json!(true));
    if !matches!(prefs.get("interactiveArtifacts"), Some(Value::Bool(_))) {
        prefs.insert("interactiveArtifacts".into(), json!(false));
    }
}

pub struct TrayLabels(pub [MenuItem<tauri::Wry>; 3]);
impl TrayLabels {
    pub fn update(&self, lang: &str) {
        for (item, key) in self.0.iter().zip(["打开 QuickAskAI", "设置", "退出"]) {
            let _ = item.set_text(text(lang, key));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn old_preferences_keep_explicit_choices_and_fill_new_defaults() {
        let mut value = json!({"hotkey":"Ctrl+K","theme":"dark","sound":false,"language":"ja"});
        normalize(&mut value);
        assert_eq!(value["theme"], "dark");
        assert_eq!(value["background"], "static");
        assert_eq!(value["sound"], false);
        assert_eq!(value["notifications"], true);
        assert_eq!(value["interactiveArtifacts"], false);
        assert_eq!(text(language(&value), "设置"), "設定");
        let mut fresh = json!({});
        normalize(&mut fresh);
        assert!(matches!(language(&fresh), "zh" | "en"));
        assert_eq!(fresh["theme"], "system");
        assert_eq!(fresh["sound"], true);
        assert_eq!(fresh["interactiveArtifacts"], false);
    }

    #[test]
    fn only_an_explicit_opt_in_enables_interactive_artifacts() {
        for choice in [json!(null), json!("true"), json!(1), json!(false), json!(true)] {
            let mut value = json!({"interactiveArtifacts": choice});
            normalize(&mut value);
            assert_eq!(value["interactiveArtifacts"], choice == true);
        }
    }
}
