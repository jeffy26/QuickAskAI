use serde_json::Value;
use std::sync::LazyLock;

static REFERENCES: LazyLock<regex::Regex> = LazyLock::new(|| {
    regex::Regex::new(
        r#"\[(?:reference|citation):\d+\]|\[\d+\]\(<https?://[^>\r\n]+> "(?:[^"\\\r\n]|\\.)*"\)"#,
    )
    .expect("valid reference pattern")
});

fn partial_deepseek_match(existing: &[Value], remote: &Value, request_id: &Value) -> Option<usize> {
    if remote["role"] != "assistant"
        || !remote["resolvedContent"].is_string()
        || remote["resolvedContent"] == remote["content"]
    {
        return None;
    }
    let original = remote["content"].as_str()?;
    let plain = REFERENCES.replace_all(original, "");
    if plain.trim().is_empty() || plain == original {
        return None;
    }
    let mut matches = existing.iter().enumerate().filter(|(_, message)| {
        message["role"] == "assistant"
            && !message["remoteMessageId"].is_string()
            && message["requestId"] != *request_id
            && message["content"].as_str().is_some_and(|content| {
                content != plain && REFERENCES.replace_all(content, "") == plain
            })
    });
    let (index, _) = matches.next()?;
    matches.next().is_none().then_some(index)
}

pub fn merge(existing: &mut Vec<Value>, incoming: &[Value], request_id: &Value) {
    for remote in incoming {
        let found = existing
            .iter()
            .position(|message| {
                message["remoteMessageId"].is_string()
                    && message["remoteMessageId"] == remote["remoteMessageId"]
            })
            .or_else(|| {
                existing.iter().rposition(|message| {
                    message["role"] == remote["role"]
                        && (message["content"] == remote["content"]
                            || (remote["resolvedContent"].is_string()
                                && message["content"] == remote["resolvedContent"]))
                        && !message["remoteMessageId"].is_string()
                        && message["requestId"] != *request_id
                })
            })
            .or_else(|| partial_deepseek_match(existing, remote, request_id));
        if let Some(index) = found {
            existing[index]["remoteMessageId"] = remote["remoteMessageId"].clone();
            if remote["resolvedContent"].is_string()
                && remote["resolvedContent"] != remote["content"]
            {
                existing[index]["content"] = remote["resolvedContent"].clone();
            }
        } else {
            let index = existing
                .iter()
                .position(|message| message["requestId"] == *request_id)
                .unwrap_or(existing.len());
            let mut message = remote.clone();
            if let Some(resolved) = message
                .as_object_mut()
                .and_then(|object| object.remove("resolvedContent"))
            {
                if resolved.is_string() {
                    message["content"] = resolved;
                }
            }
            existing.insert(index, message);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::merge;
    use serde_json::json;
    #[test]
    fn enriches_old_sources_without_duplicating_messages_or_losing_local_time() {
        let mut messages = vec![
            json!({"id":"old","role":"assistant","content":"回答[1](<https://example.com/> \"一\")与[reference:1]","createdAt":42}),
            json!({"id":"pending","requestId":"r","content":"new"}),
        ];
        let incoming = vec![
            json!({"id":"remote","remoteMessageId":"1","role":"assistant",
            "content":"回答[reference:0]与[reference:1]",
            "resolvedContent":"回答[1](<https://example.com/> \"一\")与[2](<https://example.com/b> \"二\")"}),
        ];
        merge(&mut messages, &incoming, &json!("r"));
        merge(&mut messages, &incoming, &json!("r"));
        assert_eq!(messages.len(), 2);
        assert_eq!(messages[0]["createdAt"], 42);
        assert_eq!(messages[0]["id"], "old");
        assert_eq!(messages[0]["content"], incoming[0]["resolvedContent"]);
        assert_eq!(messages[1]["id"], "pending");
        let mut empty = vec![];
        merge(&mut empty, &incoming, &json!("r"));
        assert_eq!(empty[0]["content"], incoming[0]["resolvedContent"]);
        assert!(empty[0].get("resolvedContent").is_none());
    }
}
