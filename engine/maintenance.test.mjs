import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  rm,
  symlink,
  readdir,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { trimCache } from "./browser-cache.mjs";
import { inventory, retirePackages } from "./legacy-files.mjs";

async function temp(t) {
  const dir = await mkdtemp(join(tmpdir(), "qa-maintenance-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("weekly cache maintenance only removes regenerable caches inside the dedicated profile", async (t) => {
  const root = await temp(t),
    profile = join(root, "browser-profile-chrome"),
    def = join(profile, "Default");
  for (const name of [
    "Cache",
    "Code Cache",
    "Network",
    "IndexedDB",
    "Local Storage",
    "Service Worker",
  ]) {
    await mkdir(join(def, name), { recursive: true });
    await writeFile(join(def, name, "test"), "preserve");
  }
  const outside = join(root, "outside");
  await mkdir(outside);
  await writeFile(join(outside, "test"), "preserve");
  await symlink(
    outside,
    join(def, "GPUCache"),
    process.platform === "win32" ? "junction" : "dir",
  );
  await trimCache(profile);
  for (const name of [
    "GPUCache",
    "Network",
    "IndexedDB",
    "Local Storage",
    "Service Worker",
  ])
    assert.equal(await readFile(join(def, name, "test"), "utf8"), "preserve");
  assert.ok(!(await readdir(def)).includes("Code Cache"));
  await mkdir(join(def, "Cache"));
  await trimCache(profile);
  assert.ok((await readdir(def)).includes("Cache"));
  await trimCache(profile, Date.now() + 8 * 86400000);
  assert.ok(!(await readdir(def)).includes("Cache"));
});
test("migration preserves modified package trees and unrelated files", async (t) => {
  const root = await temp(t);
  const records = {};
  for (const name of ["katex", "marked", "extra"]) {
    const dir = join(root, name);
    await mkdir(dir);
    await writeFile(join(dir, "asset"), "original");
    if (name !== "extra") records[name] = (await inventory(dir)).hash;
  }
  await writeFile(join(root, "marked", "asset"), "new");
  await retirePackages(root, records);
  assert.deepEqual((await readdir(root)).sort(), ["extra", "marked"]);
});
