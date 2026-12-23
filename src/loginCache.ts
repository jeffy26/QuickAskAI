import type { Provider } from "./types";

export const loginCacheMs = 4 * 60 * 60 * 1000;
const key = (provider: Provider) => "quickask-login-checked-" + provider;

// A timestamp is only a hint for the footer. The engine checks the real page
// on every send. Never copy cookies or account details into the UI.
export function hasCachedLogin(provider: Provider, now = Date.now()) {
  try {
    const checked = Number(localStorage.getItem(key(provider)));
    return (
      Number.isSafeInteger(checked) &&
      checked > 0 &&
      checked <= now &&
      now - checked < loginCacheMs
    );
  } catch {
    return false;
  }
}

export function recordConnection(provider: Provider, status: string) {
  try {
    if (status === "ready")
      localStorage.setItem(key(provider), String(Date.now()));
    else if (!["connecting", "checking", "login"].includes(status))
      localStorage.removeItem(key(provider));
  } catch {
    // Storage may be unavailable. A later activation can simply check again.
  }
}
