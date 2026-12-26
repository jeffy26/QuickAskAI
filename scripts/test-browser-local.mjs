import { Qianwen } from "../engine/qianwen.mjs";
import { launchManagedBrowser } from "../engine/browser.mjs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import assert from "node:assert/strict";
const exec = promisify(execFile);
const profile = await mkdtemp(join(tmpdir(), "quickask-local-browser-"));
const server = createServer((req, res) =>
  res.end("<title>Local browser fixture</title><textarea></textarea>"),
);
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const url = `http://127.0.0.1:${server.address().port}`;
let context;
try {
  context = await launchManagedBrowser(profile, undefined, false);
  const page = context.pages()[0];
  await page.goto(url);
  await page.evaluate(() =>
    setTimeout(() => {
      const button = document.createElement("button");
      button.textContent = "思考研究";
      button.setAttribute("aria-label", "思考研究");
      document.body.append(button);
    }, 300),
  );
  const adapter = new Qianwen(profile, () => {});
  adapter.page = page;
  await adapter.setThinking(true);
  await page.evaluate(() => {
    const e = document.createElement("div");
    e.className = "qk-markdown";
    e.textContent = "你的账号已被禁言至明天";
    document.body.append(e);
  });
  await adapter.inspectRestriction();
  await page.evaluate(() => {
    const e = document.createElement("div");
    e.setAttribute("role", "alert");
    e.textContent = "你的账号已被禁言至明天";
    document.body.append(e);
  });
  await assert.rejects(() => adapter.inspectRestriction(), /禁言/);
  await adapter.clearRestriction();
  if (process.platform === "win32") {
    // Checking visibility after CDP connects would miss a flash at startup.
    assert.match(
      await page.evaluate(() => navigator.userAgent),
      /HeadlessChrome/,
    );
    assert.equal(context.setVisible, undefined);
    const cdp = await context.browser().newBrowserCDPSession();
    const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
    const pid = processInfo.find((p) => p.type === "browser").id;
    const ps = `Add-Type @'
using System;using System.Runtime.InteropServices;
public class QuickAskTestWindow {
public delegate bool Callback(IntPtr h,IntPtr l);
[DllImport("user32.dll")]public static extern bool EnumWindows(Callback c,IntPtr l);
[DllImport("user32.dll")]public static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);
[DllImport("user32.dll")]public static extern bool IsWindowVisible(IntPtr h);
public static int Count(uint process){int n=0;EnumWindows((h,l)=>{uint p;GetWindowThreadProcessId(h,out p);if(p==process&&IsWindowVisible(h))n++;return true;},IntPtr.Zero);return n;}
}
'@
[QuickAskTestWindow]::Count(${pid})`;
    const result = await exec(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        Buffer.from(ps, "utf16le").toString("base64"),
      ],
      { windowsHide: true },
    );
    assert.equal(
      Number(result.stdout.trim()),
      0,
      "Background browser has a visible native window",
    );
  }
  await page.evaluate(() => localStorage.setItem("fixture", "persistent"));
  await context.close();
  const resume = url + "/chat/resume";
  context = await launchManagedBrowser(profile, undefined, false, resume);
  const resumed = context.pages()[0];
  if (process.platform === "win32") {
    await resumed.waitForURL(resume);
    assert.match(
      await resumed.evaluate(() => navigator.userAgent),
      /HeadlessChrome/,
    );
  } else await resumed.goto(resume);
  await resumed.locator("textarea").fill("continue");
  assert.equal(await resumed.locator("textarea").inputValue(), "continue");
  assert.equal(
    await context.pages()[0].evaluate(() => localStorage.getItem("fixture")),
    "persistent",
  );
  console.log(
    "LOCAL_BROWSER_OK: windowless startup, persistent profile, conversation restart/cleanup; no provider requests.",
  );
} finally {
  await context?.close();
  await new Promise((resolve) => server.close(resolve));
  assert.equal(dirname(resolve(profile)), resolve(tmpdir()));
  assert.ok(basename(profile).startsWith("quickask-local-browser-"));
  await rm(profile, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 120,
  });
}
