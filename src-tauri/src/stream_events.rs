use serde_json::Value;
use std::collections::HashMap;

// Deliver tokens immediately. Coalesce disk snapshots without delaying UI
// delivery, and flush the latest text before terminal/status events persist.
#[derive(Default)]
pub struct StreamEvents {
    pending: HashMap<(String, String), Value>,
}
impl StreamEvents {
    pub fn dispatch(
        &mut self,
        event: &Value,
        mut persist: impl FnMut(&Value),
        mut emit: impl FnMut(&Value),
    ) {
        let conversation = event["conversationId"].as_str();
        let request = event["requestId"].as_str();
        if event["kind"] == "delta" {
            if let (Some(conversation), Some(request)) = (conversation, request) {
                emit(event);
                let key = (conversation.to_owned(), request.to_owned());
                let newer = self.pending.get(&key).is_none_or(|previous| {
                    event["seq"].as_u64().unwrap_or(0) > previous["seq"].as_u64().unwrap_or(0)
                });
                if newer {
                    self.pending.insert(key, event.clone());
                }
                return;
            }
        }
        let keys: Vec<_> = self
            .pending
            .keys()
            .filter(|(id, _)| conversation.is_none_or(|conversation| conversation == id))
            .cloned()
            .collect();
        for key in keys {
            if let Some(snapshot) = self.pending.remove(&key) {
                persist(&snapshot);
            }
        }
        persist(event);
        emit(event);
    }
    pub fn flush(&mut self, mut persist: impl FnMut(&Value)) {
        for (_, event) in self.pending.drain() {
            persist(&event);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::cell::RefCell;
    fn delta(conversation: &str, seq: u64) -> Value {
        json!({"kind":"delta","conversationId":conversation,"requestId":"r","seq":seq,"content":format!("text-{seq}")})
    }
    #[test]
    fn tokens_are_emitted_before_any_disk_work_and_only_latest_snapshot_is_written() {
        let mut events = StreamEvents::default();
        let calls = RefCell::new(Vec::new());
        for seq in 1..=25 {
            events.dispatch(
                &delta("c", seq),
                |_| calls.borrow_mut().push("disk".to_owned()),
                |event| calls.borrow_mut().push(format!("ui-{}", event["seq"])),
            );
        }
        assert_eq!(calls.borrow().len(), 25);
        assert!(calls.borrow().iter().all(|call| call.starts_with("ui-")));
        events.flush(|event| {
            assert_eq!(event["content"], "text-25");
            calls.borrow_mut().push("disk".into());
        });
        assert_eq!(calls.borrow().len(), 26);
    }
    #[test]
    fn terminal_flushes_text_before_persisting_or_emitting_completion() {
        let mut events = StreamEvents::default();
        let calls = RefCell::new(Vec::new());
        events.dispatch(&delta("c", 8), |_| panic!("no token disk write"), |_| {});
        events.dispatch(
            &json!({"kind":"completed","conversationId":"c","requestId":"r"}),
            |event| calls.borrow_mut().push(format!("disk-{}", event["kind"])),
            |_| calls.borrow_mut().push("ui-completed".into()),
        );
        assert_eq!(
            *calls.borrow(),
            vec!["disk-\"delta\"", "disk-\"completed\"", "ui-completed"]
        );
        events.flush(|_| panic!("completion must leave no pending text"));
    }
    #[test]
    fn snapshots_remain_isolated_and_stale_sequences_cannot_replace_newer_text() {
        let mut events = StreamEvents::default();
        for (id, seq) in [("a", 3), ("b", 2), ("a", 1)] {
            events.dispatch(&delta(id, seq), |_| {}, |_| {});
        }
        let mut persisted = Vec::new();
        events.dispatch(
            &json!({"kind":"error","conversationId":"a"}),
            |event| persisted.push(event.clone()),
            |_| {},
        );
        assert_eq!(persisted[0]["seq"], 3);
        assert_eq!(persisted.len(), 2);
        events.flush(|event| {
            assert_eq!(event["conversationId"], "b");
            assert_eq!(event["seq"], 2);
        });
    }
}
