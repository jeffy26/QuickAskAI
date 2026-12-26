// This app uses JSON commands, events and Tauri's serializable window types.
// Use Tauri's native postMessage transport only in a trusted top-level page.
(() => {
  if (window !== window.top) return;
  const { protocol, host } = window.location;
  if (
    !(protocol === "tauri:" && host === "localhost") &&
    !(protocol === "http:" && host === "tauri.localhost") &&
    !(__DEV__ && protocol === "http:" && host === "127.0.0.1:1420")
  )
    return;
  const key = __INVOKE_KEY__;
  function serialize(_name, value) {
    if (typeof value?.__TAURI_TO_IPC_KEY__ === "function")
      return value.__TAURI_TO_IPC_KEY__();
    if (value instanceof Map) return Object.fromEntries(value);
    if (value instanceof Uint8Array) return Array.from(value);
    if (value instanceof ArrayBuffer) return Array.from(new Uint8Array(value));
    return value;
  }
  Object.defineProperty(window.__TAURI_INTERNALS__, "postMessage", {
    value({ cmd, callback, error, payload, options }) {
      window.ipc.postMessage(
        JSON.stringify(
          {
            cmd,
            callback,
            error,
            payload: payload ?? {},
            options: { ...options, customProtocolIpcBlocked: true },
            __TAURI_INVOKE_KEY__: key,
          },
          serialize,
        ),
      );
    },
  });
})();
