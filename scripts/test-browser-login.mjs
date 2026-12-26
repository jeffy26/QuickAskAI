// Local-only regressions for browser relaunch, profile takeover and login pages.
import { findBrowsers } from "../engine/browser.mjs";
import { WebProvider } from "../engine/web-provider.mjs";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { join, resolve, dirname, basename } from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import assert from "node:assert/strict";
const exec = promisify(execFile);
if (process.platform !== "win32") {
  console.log("Windows browser login regressions skipped on this platform.");
  process.exit(0);
}
const dir = await mkdtemp(join(tmpdir(), "quickask-login fixture-"));
const server = createServer((req, res) => {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end(
    `<title>Local login</title><textarea></textarea><button id="login" onclick="this.id='logged-in'">Local login</button>`,
  );
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let context, reattached, provider;
try {
  provider = new WebProvider(dir, () => {}, {
    name: "fixture",
    origin,
    profile: join(dir, "persistent profile"),
    input: "textarea",
  });
  context = await provider.createContext(false);
  const page = context.pages()[0];
  await page.goto(origin);
  const beforePages = context
    .pages()
    .map((p) => p.url())
    .filter((url) => !url.startsWith("edge://"))
    .sort();
  reattached = await provider.createContext(false);
  const pid = async (context) => {
    const s = await context.browser().newBrowserCDPSession();
    try {
      return (await s.send("SystemInfo.getProcessInfo")).processInfo.find(
        (p) => p.type === "browser",
      ).id;
    } finally {
      await s.detach();
    }
  };
  assert.equal(await pid(context), await pid(reattached));
  assert.deepEqual(
    reattached
      .pages()
      .map((p) => p.url())
      .filter((url) => !url.startsWith("edge://"))
      .sort(),
    beforePages,
    "Taking over a dedicated browser must not open another blank tab",
  );
  await reattached.browser().close();
  reattached = null;
  provider.context = context;
  const closed = await context.newPage();
  await closed.close();
  provider.page = closed;
  await provider.open();
  assert.equal(
    provider.page,
    page,
    "Recover a closed tab by choosing the provider page",
  );
  // Explicit recovery must replace a windowless process and keep its profile
  // and conversation URL. Returning to chat reuses the interactive page.
  const target = origin + "/chat/example";
  await page.goto(target);
  await page.evaluate(() => localStorage.setItem("fixture", "saved"));
  await provider.showPage();
  assert.notEqual(provider.context, context);
  assert.equal(provider.context.managedVisible, true);
  await provider.page.waitForURL(target);
  assert.equal(
    await provider.page.evaluate(() => localStorage.getItem("fixture")),
    "saved",
  );
  const interactive = provider.page;
  await provider.open(false);
  assert.equal(provider.page, interactive);
  assert.equal(provider.context.managedVisible, false);
  await provider.close();
  context = null;
  if (process.platform === "win32") {
    const launcher = join(dir, "relaunch-fixture.exe");
    const source = join(dir, "relaunch.cs");
    const argsFile = join(dir, "launch-args.txt");
    await writeFile(
      source,
      String.raw`
using System;using System.IO;using System.Diagnostics;
public class RelaunchFixture {
  public static void Main(string[] args) {
    File.WriteAllLines(Environment.GetEnvironmentVariable("QUICKASK_FIXTURE_ARGS"),args);
    File.WriteAllText(Environment.GetEnvironmentVariable("QUICKASK_FIXTURE_ARGS")+".pid",Process.GetCurrentProcess().Id.ToString());
    string[] quoted=new string[args.Length];
    for(int i=0;i<args.Length;i++)quoted[i]="\""+args[i].Replace("\"","\\\"")+"\"";
    var start=new ProcessStartInfo(Environment.GetEnvironmentVariable("QUICKASK_FIXTURE_BROWSER"),String.Join(" ",quoted));
    start.UseShellExecute=false;start.CreateNoWindow=true;Process.Start(start);
    // Intentionally exit before Edge's CDP endpoint is ready.
  }
}`,
    );
    await exec(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Add-Type -TypeDefinition ([IO.File]::ReadAllText($env:QUICKASK_FIXTURE_SOURCE)) -OutputAssembly $env:QUICKASK_FIXTURE_EXE -OutputType WindowsApplication",
      ],
      {
        windowsHide: true,
        env: {
          ...process.env,
          QUICKASK_FIXTURE_SOURCE: source,
          QUICKASK_FIXTURE_EXE: launcher,
        },
      },
    );
    const previous = {
      browser: process.env.QUICKASK_FIXTURE_BROWSER,
      args: process.env.QUICKASK_FIXTURE_ARGS,
    };
    process.env.QUICKASK_FIXTURE_BROWSER = findBrowsers()[0].path;
    process.env.QUICKASK_FIXTURE_ARGS = argsFile;
    const events = [];
    provider = new WebProvider(dir, (e) => events.push(e), {
      name: "fixture",
      origin,
      profile: join(dir, "relaunch profile"),
      input: "textarea",
    });
    await provider.configure({ browserPath: launcher });
    provider.showLogin = async () => {
      assert.equal(new URL(provider.page.url()).origin, origin);
      await provider.page.locator("#login").click();
    };
    provider.loggedIn = async () =>
      (await provider.page.locator("#logged-in").count()) > 0;
    try {
      assert.equal((await provider.login()).connected, true);
      assert.ok(
        (await readFile(argsFile, "utf8")).split(/\r?\n/).includes(origin),
        "Open the login URL directly, not about:blank",
      );
      assert.notEqual(
        await pid(provider.context),
        Number(await readFile(argsFile + ".pid", "utf8")),
        "The live browser PID differs from the exited launcher",
      );
      assert.equal(
        provider.context.managedVisible,
        false,
        "Successful login returns to background mode",
      );
      assert.ok(
        events.some((e) => e.kind === "connection" && e.status === "ready"),
      );
      const realVisibility = provider.context.setVisible;
      provider.context.setVisible = async (visible) => {
        if (!visible)
          throw Error("Command failed: powershell.exe -EncodedCommand FIXTURE");
        return realVisibility(visible);
      };
      provider.showLogin = async () => {};
      assert.equal(
        (await provider.login()).connected,
        true,
        "Window hiding failure must not invalidate a verified login",
      );
      assert.equal(events.at(-1).status, "ready");
      assert.match(events.at(-1).detail, /未能自动隐藏/);
      assert.doesNotMatch(events.at(-1).detail, /powershell|EncodedCommand/);
      await provider.open(false);
      assert.ok(await provider.loggedIn());
      provider.context.setVisible = realVisibility;
      provider.showLogin = async () => {
        throw Error("local navigation fixture failure");
      };
      await assert.rejects(
        () => provider.login(),
        /无法打开fixture登录页面.*local navigation fixture failure/,
      );
      assert.equal(provider.loginBusy, false);
      assert.equal(events.at(-1).status, "offline");
    } finally {
      if (previous.browser === undefined)
        delete process.env.QUICKASK_FIXTURE_BROWSER;
      else process.env.QUICKASK_FIXTURE_BROWSER = previous.browser;
      if (previous.args === undefined) delete process.env.QUICKASK_FIXTURE_ARGS;
      else process.env.QUICKASK_FIXTURE_ARGS = previous.args;
    }
  }
  console.log(
    "BROWSER_LOGIN_OK: exited launcher, live browser PID, direct login URL, dedicated-profile takeover, closed-tab recovery and visible login failure. No provider requests.",
  );
} finally {
  await reattached?.browser().close();
  await provider?.close();
  await context?.close();
  await new Promise((resolve) => server.close(resolve));
  assert.equal(dirname(resolve(dir)), resolve(tmpdir()));
  assert.ok(basename(dir).startsWith("quickask-login fixture-"));
  await rm(dir, { recursive: true, force: true });
}
