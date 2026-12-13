// Run from the repository root. Each runner uses a native Node sidecar.
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
const read = (file) => readFileSync(file, "utf8");
const { version } = JSON.parse(read("package.json"));
const config = JSON.parse(read("src-tauri/tauri.conf.json"));
const targets = {
  "windows-x86_64": ["win32", "x64", "nsis", "-setup.exe"],
  "darwin-aarch64": ["darwin", "arm64", "macos", ".app.tar.gz"],
  "darwin-x86_64": ["darwin", "x64", "macos", ".app.tar.gz"],
  "linux-x86_64": ["linux", "x64", "appimage", ".AppImage"],
};
const [operation, platform] = process.argv.slice(2);
const out = "release-assets";
const prefix = "QuickAskAI-" + version + "-";
const tag = "v" + version;
const signed = process.env.GITHUB_REF_TYPE === "tag";
assert.match(version, /^\d+\.\d+\.\d+$/);
assert.equal(config.version, version);
assert.equal(
  read("src-tauri/Cargo.toml").match(/^version = "(.+)"/m)?.[1],
  version,
);
if (signed) assert.equal(process.env.GITHUB_REF_NAME, tag);
if (operation === "check") {
  assert.deepEqual(targets[platform].slice(0, 2), [
    process.platform,
    process.arch,
  ]);
} else if (operation === "stage") {
  const [, , folder, ext] = targets[platform];
  const copy = (dir, suffix) => {
    const base = join("src-tauri/target/release/bundle", dir);
    const matches = readdirSync(base).filter(
      (f) => f.endsWith(suffix) && f.includes(version),
    );
    const files = matches.length
      ? matches
      : readdirSync(base).filter((f) => f.endsWith(suffix));
    assert.equal(files.length, 1, "Expected one " + suffix + " in " + base);
    const source = join(base, files[0]);
    const dest = join(out, prefix + platform + suffix);
    assert.ok(statSync(source).size > 1_000_000);
    copyFileSync(source, dest);
    if (signed && suffix !== ".dmg")
      copyFileSync(source + ".sig", dest + ".sig");
  };
  mkdirSync(out, { recursive: true });
  if (folder === "macos") copy("dmg", ".dmg");
  if (signed || folder !== "macos") copy(folder, ext);
} else if (operation === "manifest") {
  assert.ok(signed);
  const platforms = {};
  const base =
    "https://github.com/jeffy26/QuickAskAI/releases/download/" + tag + "/";
  for (const [id, [, , folder, ext]] of Object.entries(targets)) {
    const file = prefix + id + ext;
    if (folder === "macos") statSync(join(out, prefix + id + ".dmg"));
    statSync(join(out, file));
    const signature = read(join(out, file + ".sig")).trim();
    const lines = Buffer.from(signature, "base64").toString().split(/\r?\n/);
    assert.ok(
      lines[2]?.startsWith("trusted comment:") && lines[2].includes(version),
      "Missing signed version for " + id,
    );
    platforms[id] = { url: base + file, signature };
  }
  const manifest = {
    version,
    notes: "QuickAskAI " + tag + " · GitHub Releases",
    pub_date: new Date().toISOString(),
    platforms,
  };
  writeFileSync(
    join(out, "latest.json"),
    JSON.stringify(manifest, null, 2) + "\n",
  );
  const checksums = readdirSync(out)
    .filter((f) => f !== "SHA256SUMS")
    .sort()
    .map(
      (f) =>
        createHash("sha256")
          .update(readFileSync(join(out, f)))
          .digest("hex") +
        "  " +
        f,
    );
  writeFileSync(join(out, "SHA256SUMS"), checksums.join("\n") + "\n");
} else throw Error("Use check, stage or manifest");
