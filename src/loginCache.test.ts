import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { hasCachedLogin, loginCacheMs, recordConnection } from "./loginCache";

beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

it("expires eight hours after verification, independent of reads or other providers", () => {
  const start = Date.now();
  recordConnection("doubao", "ready");
  const checked = Number(localStorage.getItem("quickask-login-checked-doubao"));
  expect(checked).toBeGreaterThanOrEqual(start);
  expect(loginCacheMs).toBe(28_800_000);
  expect(hasCachedLogin("doubao", checked + 14_400_000)).toBe(true);
  expect(hasCachedLogin("doubao", checked - 1)).toBe(false);
  expect(hasCachedLogin("doubao", checked + loginCacheMs - 1)).toBe(true);
  expect(hasCachedLogin("qianwen")).toBe(false);
  expect(hasCachedLogin("doubao", checked + loginCacheMs)).toBe(false);
});

it.each([
  "needs_login",
  "restricted",
  "offline",
  "page_error",
  "network_error",
])("discards stale success immediately on %s", (status) => {
  recordConnection("deepseek", "ready");
  expect(hasCachedLogin("deepseek")).toBe(true);
  recordConnection("deepseek", status);
  expect(hasCachedLogin("deepseek")).toBe(false);
});
