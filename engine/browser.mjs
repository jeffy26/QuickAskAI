import { existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { spawn, execFile } from "node:child_process";
import { createServer } from "node:net";
import { mkdir } from "node:fs/promises";
import { promisify } from "node:util";
import { resolveBrowser } from "./browser-discovery.mjs";
import { cacheArgs, trimCache } from "./browser-cache.mjs";
export { findBrowsers } from "./browser-discovery.mjs";
const execFileAsync = promisify(execFile);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function findProfileBrowser(profile) {
  const source = String.raw`
$target = [IO.Path]::GetFullPath($env:QUICKASK_BROWSER_PROFILE).TrimEnd('\')
Get-CimInstance Win32_Process -Filter "Name = 'msedge.exe' OR Name = 'chrome.exe' OR Name = 'chromium.exe' OR Name = 'brave.exe' OR Name = 'vivaldi.exe'" | ForEach-Object {
  $line = $_.CommandLine
  if ($line -and $line -notmatch '--type=' -and $line -match '(?:"--user-data-dir=([^"\r\n]+)"|--user-data-dir="([^"\r\n]+)"|--user-data-dir=([^\s"]+))') {
    $directory = if ($Matches[1]) { $Matches[1] } elseif ($Matches[2]) { $Matches[2] } else { $Matches[3] }
    if ([IO.Path]::GetFullPath($directory).TrimEnd('\') -ieq $target) {
      if ($line -match '--remote-debugging-port=(\d+)') {
        $port = [int]$Matches[1]
        [pscustomobject]@{pid=$_.ProcessId;port=$port;headless=($line -match '(?:^|\s)--headless(?:=\S+)?(?:\s|$)')}
      }
    }
  }
} | ConvertTo-Json -Compress`;
  const { stdout } = await execFileAsync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-EncodedCommand",
      Buffer.from(source, "utf16le").toString("base64"),
    ],
    {
      windowsHide: true,
      timeout: 15000,
      env: { ...process.env, QUICKASK_BROWSER_PROFILE: resolve(profile) },
    },
  ).catch((error) => {
    console.error(
      `[browser/profile] ${error.stderr?.trim() || error.code || "process lookup failed"}`,
    );
    throw new Error("无法检查专属浏览器进程，请重试或重新启动 QuickAskAI。");
  });
  const result = stdout.trim() ? JSON.parse(stdout) : null;
  if (Array.isArray(result))
    throw new Error("专属浏览器配置存在多个实例，请关闭专属窗口后重试。");
  return result;
}

// Native window management is optional: a failure must never invalidate login.
export async function setBrowserVisibility(context, visible) {
  try {
    await context.setVisible(visible);
    context.managedVisible = visible;
    context.visibilityWarning = null;
    return true;
  } catch (error) {
    context.managedVisible = null;
    console.error(
      `[browser/window] ${error.stderr?.trim() || error.code || "native helper failed"}`,
    );
    context.visibilityWarning = visible
      ? "窗口未能自动显示，请重新连接。"
      : "窗口未能自动隐藏，可手动最小化。";
    return false;
  }
}
async function browserVisibility(pid, visible) {
  if (process.platform !== "win32") return;
  if (!Number.isInteger(pid) || pid <= 0)
    throw new Error("Invalid browser PID");
  const helper =
    process.env.QUICKASK_HOST_EXE ||
    resolve(
      dirname(fileURLToPath(import.meta.url)),
      "../src-tauri/target/debug/quickaskai.exe",
    );
  if (!existsSync(helper)) throw new Error("本机窗口辅助程序尚未构建。");
  await execFileAsync(
    helper,
    ["--browser-window", String(pid), visible ? "show" : "hide"],
    { windowsHide: true, timeout: 10000 },
  );
}

export async function launchManagedBrowser(
  profile,
  executablePath,
  visible = false,
  initialUrl = "about:blank",
) {
  const { path: selected } = resolveBrowser(executablePath);
  if (process.platform !== "win32")
    return launchBrowser(profile, selected, !visible);
  await mkdir(profile, { recursive: true });
  const existing = await findProfileBrowser(profile);
  // A restarted worker may inherit a windowless browser. Only an explicit
  // request for a window should replace it, after verifying its PID over CDP.
  if (visible && existing?.headless) {
    const background = await connectWindowsBrowser(
      profile,
      selected,
      false,
      "about:blank",
      existing,
    );
    await background.close();
    if (await findProfileBrowser(profile))
      throw new Error("专属浏览器仍在退出，请稍后再打开登录窗口。");
    return connectWindowsBrowser(profile, selected, true, initialUrl, null);
  }
  return connectWindowsBrowser(
    profile,
    selected,
    visible,
    initialUrl,
    existing,
  );
}

async function connectWindowsBrowser(
  profile,
  selected,
  visible,
  initialUrl,
  existing,
) {
  const headless = existing ? existing.headless : !visible;
  const port =
    existing?.port ||
    (await new Promise((resolve, reject) => {
      const server = createServer();
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const value = server.address().port;
        server.close(() => resolve(value));
      });
    }));
  const args = [
    ...cacheArgs,
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${port}`,
    "--remote-debugging-address=127.0.0.1",
    "--no-first-run",
    "--no-default-browser-check",
  ];
  // A minimized launch can still show a normal window before CDP attaches.
  // Never create a desktop window on a background cold start.
  if (headless) args.push("--headless=new", "--window-size=1280,900");
  args.push(initialUrl);
  const child = existing
    ? null
    : spawn(selected, args, {
        windowsHide: !visible,
        stdio: "ignore",
      });
  let launchError;
  child?.once("error", (error) => {
    launchError = error;
  });
  let browser;
  try {
    const deadline = Date.now() + 30000;
    let ready = false;
    while (Date.now() < deadline) {
      if (launchError) throw launchError;
      try {
        const response = await fetch(`http://127.0.0.1:${port}/json/version`, {
          signal: AbortSignal.timeout(500),
        });
        if (response.ok) {
          ready = true;
          break;
        }
      } catch {}
      // Edge can relaunch itself for compatibility/update handling. The
      // original launcher exiting does not mean the browser has stopped.
      await pause(100);
    }
    if (!ready)
      throw new Error(
        "浏览器调试连接未就绪，请关闭 QuickAskAI 专属浏览器窗口后重试。",
      );
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, {
      timeout: 5000,
    });
    const context = browser.contexts()[0];
    if (!context) throw new Error("无法连接浏览器上下文。");
    const session = await browser.newBrowserCDPSession();
    const info = await session.send("SystemInfo.getProcessInfo");
    await session.detach();
    const browserPid = info.processInfo.find((p) => p.type === "browser")?.id;
    if (!browserPid || (existing && existing.pid !== browserPid))
      throw new Error("无法核对专属浏览器进程。");
    if (!headless) {
      // Keep a signed-in interactive browser alive and reuse its exact tab.
      context.setVisible = (value) => browserVisibility(browserPid, value);
      await setBrowserVisibility(context, visible);
    }
    let closing;
    context.close = () =>
      (closing ||= (async () => {
        const session = await browser.newBrowserCDPSession().catch(() => null);
        await session?.send("Browser.close").catch(() => {});
        // Wait for the real browser/CDP connection, not the short-lived launcher.
        const deadline = Date.now() + 5000;
        while (Date.now() < deadline) {
          try {
            process.kill(browserPid, 0);
          } catch {
            break;
          }
          await pause(50);
        }
        await browser.close().catch(() => {});
        try {
          process.kill(browserPid, 0);
        } catch (error) {
          if (error.code === "ESRCH") await trimCache(profile).catch(() => {});
        }
      })());
    return context;
  } catch (error) {
    if (browser && !existing) {
      const session = await browser.newBrowserCDPSession().catch(() => null);
      await session?.send("Browser.close").catch(() => {});
    }
    await browser?.close().catch(() => {});
    child?.kill();
    throw error;
  }
}
export async function launchBrowser(profile, executablePath, headless = true) {
  const { path: selected } = resolveBrowser(executablePath);
  const context = await chromium.launchPersistentContext(profile, {
    args: cacheArgs,
    executablePath: selected,
    headless,
    viewport: { width: 1280, height: 900 },
    timeout: 45000,
  });
  context.once("close", () => void trimCache(profile).catch(() => {}));
  return context;
}
