import { join, basename } from "node:path";
import { lstat, rm, writeFile } from "node:fs/promises";

export const cacheArgs = [
  "--disk-cache-size=67108864",
  "--media-cache-size=16777216",
];

// Only the managed Chromium Default profile, after browser exit. Never
// remove cookies, IndexedDB, Local Storage, Service Worker or login data.
export async function trimCache(profile, now = Date.now()) {
  if (!/^browser-profile(?:-[a-z0-9 -]+)?$/i.test(basename(profile))) return;
  const user = join(profile, "Default");
  for (const dir of [profile, user]) {
    if (!(await lstat(dir)).isDirectory()) return;
  }
  const stamp = join(profile, ".quickask-cache-trim");
  const last = await lstat(stamp).catch(() => null);
  if (last && (!last.isFile() || now - last.mtimeMs < 7 * 86400000)) return;
  for (const name of ["Cache", "Code Cache", "GPUCache"]) {
    const dir = join(user, name);
    const info = await lstat(dir).catch(() => null);
    if (info?.isDirectory()) await rm(dir, { recursive: true, force: true });
  }
  if (!last) await writeFile(stamp, "", { flag: "wx" });
  else {
    const { utimes } = await import("node:fs/promises");
    await utimes(stamp, new Date(now), new Date(now));
  }
}
