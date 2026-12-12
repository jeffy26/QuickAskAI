// Tests only an off-screen synthetic native window; never touches a browser.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { dirname, join, resolve, basename } from "node:path";
import { tmpdir } from "node:os";
const exec = promisify(execFile);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.platform !== "win32") {
  console.log("Windows visibility fixture skipped on this platform.");
  process.exit(0);
}
const option = process.argv.indexOf("--helper");
assert.ok(
  option >= 0,
  "Pass --helper with the exact native helper exe to test",
);
const helper = resolve(process.argv[option + 1]);
const dir = await mkdtemp(join(tmpdir(), "quickask-window-fixture-"));
const fixture = join(dir, "fixture.exe");
let child;
try {
  await exec(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Add-Type -TypeDefinition ([IO.File]::ReadAllText($env:QUICKASK_WINDOW_SOURCE)) -OutputAssembly $env:QUICKASK_WINDOW_FIXTURE -OutputType ConsoleApplication",
    ],
    {
      windowsHide: true,
      env: {
        ...process.env,
        QUICKASK_WINDOW_SOURCE: resolve("scripts/fixtures/browser-window.cs"),
        QUICKASK_WINDOW_FIXTURE: fixture,
      },
    },
  );
  child = spawn(fixture, [dir], { windowsHide: true, stdio: "ignore" });
  const deadline = Date.now() + 10000;
  let window;
  while (!window && Date.now() < deadline) {
    window = await readFile(join(dir, "window.json"), "utf8")
      .then(JSON.parse)
      .catch(() => null);
    if (!window) await pause(30);
  }
  assert.equal(
    window?.pid,
    child.pid,
    "Only control the exact isolated fixture process",
  );
  const state = async () =>
    JSON.parse(
      (
        await exec(fixture, ["--query", String(window.handle)], {
          windowsHide: true,
        })
      ).stdout,
    );
  const wait = async (predicate) => {
    for (let n = 0; n < 30; n++) {
      const result = await state();
      if (predicate(result)) return result;
      await pause(30);
    }
    assert.fail(`Unexpected window state: ${JSON.stringify(await state())}`);
  };
  const apply = (action, pid = window.pid) =>
    exec(helper, ["--browser-window", String(pid), action], {
      windowsHide: true,
      timeout: 10000,
    });
  assert.deepEqual(await state(), { visible: false, minimized: false });
  await apply("show");
  await wait((s) => s.visible && !s.minimized);
  await apply("hide");
  await wait((s) => !s.visible);
  await apply("show");
  await wait((s) => s.visible && !s.minimized);
  await exec(fixture, ["--minimize", String(window.handle)], {
    windowsHide: true,
  });
  await wait((s) => s.minimized);
  await apply("show");
  await wait((s) => s.visible && !s.minimized);
  await apply("hide");
  await wait((s) => !s.visible);
  await assert.rejects(
    () => apply("show", 4294967294),
    "Showing a nonexistent browser window must fail rather than cache success",
  );
  console.log(
    "BROWSER_WINDOW_OK: hidden subprocess helper shows/restores/hides the off-screen fixture, and rejects missing windows. No desktop browser or provider request.",
  );
} finally {
  await writeFile(join(dir, "stop"), "stop");
  if (child && child.exitCode === null) {
    await Promise.race([
      new Promise((r) => child.once("exit", r)),
      pause(2000),
    ]);
    if (child.exitCode === null) child.kill();
  }
  assert.equal(dirname(resolve(dir)), resolve(tmpdir()));
  assert.ok(basename(dir).startsWith("quickask-window-fixture-"));
  await rm(dir, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 100,
  });
}
