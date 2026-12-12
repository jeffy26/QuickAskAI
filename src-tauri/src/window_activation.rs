use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::{collections::HashMap, sync::Mutex};

#[derive(Default)]
pub struct WindowActivation {
    ready: AtomicBool,
    epoch: AtomicU64,
    preparations: Mutex<HashMap<String, u64>>,
}

impl WindowActivation {
    pub fn mark_ready(&self) -> bool {
        !self.ready.swap(true, Ordering::SeqCst)
    }
    pub fn is_ready(&self) -> bool {
        self.ready.load(Ordering::SeqCst)
    }
    pub fn begin_show(&self) -> u64 {
        let epoch = self.epoch.fetch_add(1, Ordering::SeqCst) + 1;
        for value in self.preparations.lock().unwrap().values_mut() {
            *value = epoch;
        }
        epoch
    }
    pub fn epoch(&self) -> u64 {
        self.epoch.load(Ordering::SeqCst)
    }
    pub fn mark_hidden(&self) {
        // Explicit hide remains available during connection. Finishing a lease
        // must never bring a window back after the user has dismissed it.
        for value in self.preparations.lock().unwrap().values_mut() {
            *value = 0;
        }
    }
    pub fn begin_preparation(&self, id: &str, visible: bool) -> bool {
        let mut preparations = self.preparations.lock().unwrap();
        if preparations.contains_key(id) {
            return false;
        }
        preparations.insert(id.into(), if visible { self.epoch() } else { 0 });
        true
    }
    pub fn finish_preparation(&self, id: &str) -> bool {
        self.preparations
            .lock()
            .unwrap()
            .remove(id)
            .is_some_and(|epoch| epoch != 0 && epoch == self.epoch())
    }
    pub fn clear_preparations(&self) -> bool {
        let mut preparations = self.preparations.lock().unwrap();
        let restore = preparations
            .values()
            .any(|epoch| *epoch != 0 && *epoch == self.epoch());
        preparations.clear();
        restore
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn startup_readiness_is_idempotent() {
        let state = WindowActivation::default();
        assert!(!state.is_ready());
        assert!(state.mark_ready());
        assert!(!state.mark_ready());
        assert!(state.is_ready());
    }
    #[test]
    fn reopening_updates_pending_preparations_to_the_current_activation() {
        let state = WindowActivation::default();
        state.mark_ready();
        let old = state.begin_show();
        state.begin_preparation("send", true);
        state.mark_hidden();
        let current = state.begin_show();
        assert!(current > old);
        assert!(state.finish_preparation("send"));
    }
    #[test]
    fn browser_preparation_restores_focus_only_once() {
        let state = WindowActivation::default();
        state.mark_ready();
        state.begin_show();
        assert!(state.begin_preparation("send", true));
        assert!(!state.begin_preparation("send", true));
        assert!(state.finish_preparation("send"));
        assert!(!state.finish_preparation("send"));
        assert!(!state.clear_preparations());
    }
    #[test]
    fn explicit_hide_during_connection_is_not_undone() {
        let state = WindowActivation::default();
        state.mark_ready();
        state.begin_show();
        state.begin_preparation("check", true);
        state.mark_hidden();
        assert!(!state.finish_preparation("check"));
        state.begin_preparation("background", false);
        assert!(!state.finish_preparation("background"));
        state.begin_preparation("send", true);
        state.mark_hidden();
        state.begin_show();
        assert!(state.finish_preparation("send"));
    }
    #[test]
    fn engine_exit_respects_visibility_across_overlapping_preparations() {
        let state = WindowActivation::default();
        state.mark_ready();
        state.begin_show();
        state.begin_preparation("a", true);
        state.begin_preparation("b", true);
        assert!(state.finish_preparation("a"));
        assert!(state.clear_preparations());
        assert!(!state.clear_preparations());
        state.begin_preparation("closed", true);
        state.mark_hidden();
        assert!(!state.clear_preparations());
    }
}
