import { useCallback, useEffect, useRef, useState } from "react";
import { call } from "./bridge";
import { defaults, loadPreferences, type Settings } from "./types";

export function usePreferences() {
  const [settings, setSettings] = useState(defaults);
  const [error, setError] = useState("");
  const saved = useRef(defaults);
  const queue = useRef<Partial<Settings>[]>([]);
  const ready = useRef(false);

  // Serialize writes. A failed edit rolls back to the last confirmed settings
  // while retaining any newer edits made during the pending IPC call.
  const flush = useCallback(async () => {
    while (queue.current.length) {
      const next = { ...saved.current, ...queue.current[0] };
      try {
        await call("save_settings", { value: next });
        saved.current = next;
      } catch (reason) {
        setError(String(reason));
      }
      queue.current.shift();
      setSettings(Object.assign({}, saved.current, ...queue.current));
    }
  }, []);
  useEffect(() => {
    let active = true;
    call<Settings>("load_settings")
      .then((value) => {
        if (active) saved.current = loadPreferences(value);
      })
      .catch((reason) => {
        if (active) setError(String(reason));
      })
      .finally(() => {
        if (!active) return;
        ready.current = true;
        setSettings(Object.assign({}, saved.current, ...queue.current));
        void flush();
      });
    return () => {
      active = false;
    };
  }, [flush]);
  const change = useCallback(
    (patch: Partial<Settings>) => {
      setError("");
      setSettings((previous) => ({ ...previous, ...patch }));
      queue.current.push(patch);
      if (ready.current && queue.current.length === 1) void flush();
    },
    [flush],
  );
  return { settings, change, error, setError };
}
