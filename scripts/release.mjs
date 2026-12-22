// Run from the repository root. Each runner uses a native Node sidecar.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, createPublicKey, verify } from "node:crypto";
import assert from "node:assert/strict";
const read = (file) => readFileSync(file, "utf8");
const { version } = JSON.parse(read("package.json"));
const config = JSON.parse(read("src-tauri/tauri.conf.json"));

// Tauri's prehashed Minisign format binds both the binary and its trusted
// version comment. Catch a wrong repository secret before publishing a release.
function verifyPackage(file, signature) {
  const decode = (value) => Buffer.from(value, "base64");
  const lines = (value) => decode(value).toString().split(/\r?\n/);
  const publicBytes = decode(lines(config.plugins.updater.pubkey)[1]);
  const [, payload, comment, global] = lines(signature);
  const packet = decode(payload);
  assert.equal(packet.subarray(0, 2).toString(), "ED");
  assert.deepEqual(packet.subarray(2, 10), publicBytes.subarray(2, 10));
  const key = createPublicKey({
    key: {
      kty: "OKP",
      crv: "Ed25519",
      x: publicBytes.subarray(10).toString("base64url"),
    },
    format: "jwk",
  });
  const sig = packet.subarray(10);
  const trusted = comment.slice("trusted comment: ".length);
  assert.ok(
    comment.startsWith("trusted comment: ") &&
      trusted.split("\t").includes("version:" + version),
  );
  assert.ok(
    verify(
      null,
      Buffer.concat([sig, Buffer.from(trusted)]),
      key,
      decode(global),
    ),
    "Invalid signed comment",
  );
  const digest = createHash("blake2b512").update(readFileSync(file)).digest();
  assert.ok(
    verify(null, digest, key, sig),
    "Invalid update signature: " + file,
  );
}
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
    if (suffix === ".dmg") {
      // Tauri signs the .app and its helpers. Seal the final disk image too.
      const existing = spawnSync("codesign", ["--display", dest]);
      if (existing.error) throw existing.error;
      if (existing.status !== 0) {
        execFileSync("codesign", ["--sign", "-", "--timestamp=none", dest]);
      }
      execFileSync("codesign", ["--verify", "--strict", dest]);
      execFileSync("codesign", ["--display", "--verbose=2", dest], {
        stdio: "inherit",
      });
    }
    if (signed && suffix !== ".dmg") {
      verifyPackage(dest, read(source + ".sig").trim());
      copyFileSync(source + ".sig", dest + ".sig");
    }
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
    verifyPackage(join(out, file), signature);
    platforms[id] = { url: base + file, signature };
  }
  const notesFile = "docs/releases/" + version + ".md";
  const manifest = {
    version,
    notes: existsSync(notesFile)
      ? read(notesFile).trim()
      : "QuickAskAI " + tag + " · GitHub Releases",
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
