// Smoke-test the signed binaries inside the bundle, with a disposable profile.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

const bundle = resolve(process.argv[2]);
const arch = process.argv[3];
const bin = join(bundle, "Contents/MacOS");
const node = join(bin, "quickask-node");
const script = join(bundle, "Contents/Resources/resources/engine.mjs");
function run(command, ...args) {
  return execFileSync(command, args, {
    encoding: "utf8",
    timeout: 30000,
  }).trim();
}

run("codesign", "--verify", "--deep", "--strict", bundle);
for (const file of [join(bin, "quickaskai"), node]) {
  assert.equal(run("lipo", "-archs", file), arch);
  run("codesign", "--verify", "--strict", file);
  const entitlements = run(
    "codesign",
    "-d",
    "--entitlements",
    "-",
    "--xml",
    file,
  );
  const plist = execFileSync("plutil", ["-convert", "json", "-o", "-", "-"], {
    input: entitlements,
    encoding: "utf8",
  });
  assert.equal(JSON.parse(plist)["com.apple.security.cs.allow-jit"], true);
}
assert.equal(run(node, "-p", "process.arch"), process.arch);
console.log(
  "Bundle signature, architecture, JIT entitlement and Node startup passed.",
);

const profile = await mkdtemp(join(tmpdir(), "QuickAskAI smoke "));
const worker = spawn(node, [script, profile], {
  cwd: "/",
  stdio: ["pipe", "pipe", "inherit"],
  timeout: 75000,
});
const exited = once(worker, "exit");
function request(method, params = {}) {
  worker.stdin.write(
    JSON.stringify({ version: 1, id: method, method, params }) + "\n",
  );
}
try {
  let opened = false;
  let stopped = false;
  request("initialize");
  for await (const line of createInterface({ input: worker.stdout })) {
    const { id, result, error, event } = JSON.parse(line);
    if (id === "initialize") {
      assert.ifError(error ?? null);
      assert.equal(result.protocol, 1);
      assert.ok(result.browsers.length, "Install Chrome on the macOS runner");
      request("login", { provider: "deepseek" });
    } else if (id === "login" && !opened) {
      assert.fail(error || "Login did not open a browser");
    } else if (event?.status === "login" && !opened) {
      opened = true;
      // Stop at the browser handoff. No account or prompt is required.
      request("shutdown");
    } else if (id === "shutdown") {
      assert.ifError(error ?? null);
      stopped = true;
    }
  }
  const [code, signal] = await exited;
  assert.equal(code, 0, `Engine exited with ${code ?? signal}`);
  assert.ok(opened && stopped, "Incomplete login handshake");
  console.log(
    "Packaged engine initialized, opened the login browser and shut down cleanly.",
  );
} finally {
  if (worker.exitCode === null && worker.signalCode === null) worker.kill();
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
