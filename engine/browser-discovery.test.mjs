import assert from "node:assert/strict";
import test from "node:test";
import { findBrowsers, resolveBrowser } from "./browser-discovery.mjs";

const windowsRoot = String.raw`C:\Program Files`;
const chromeExe = windowsRoot + "\\Google\\Chrome\\Application\\chrome.exe";
const edgeExe = windowsRoot + "\\Microsoft\\Edge\\Application\\msedge.exe";

function fixture(platform, files, probe = {}) {
  const installed = new Set(files);
  return {
    platform,
    env: { ProgramFiles: windowsRoot, HOME: "/home/fixture", PATH: "/usr/bin" },
    exists: (path) => installed.has(path),
    run: () => "",
    ...probe,
  };
}

test("Windows selects Chrome before Edge, including per-user Chrome installs", () => {
  const options = fixture("win32", [chromeExe, edgeExe]);
  assert.deepEqual(
    findBrowsers(options).map((browser) => browser.name),
    ["Chrome", "Edge"],
  );
  assert.equal(
    resolveBrowser(undefined, fixture("win32", [edgeExe])).path,
    edgeExe,
  );

  const userChrome =
    "C:\\Users\\fixture\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe";
  const perUser = fixture("win32", [userChrome, edgeExe]);
  perUser.env.LOCALAPPDATA = "C:\\Users\\fixture\\AppData\\Local";
  assert.equal(resolveBrowser(undefined, perUser).path, userChrome);
});

test("Windows resolves a compatible default when neither Chrome nor Edge is installed", () => {
  const brave = "D:\\Browsers\\Brave Software\\brave.exe";
  const options = fixture("win32", [brave], {
    run: (_, args) => {
      if (args[1].endsWith("\\UserChoice"))
        return "ProgId    REG_SZ    BraveHTML";
      if (args[1] === "HKCR\\BraveHTML\\shell\\open\\command")
        return '(Default)    REG_SZ    "' + brave + '" -- "%1"';
      return "";
    },
  });
  assert.deepEqual(resolveBrowser(undefined, options), {
    name: "Brave",
    path: brave,
  });
});

const installChrome = /请先下载并安装 Google Chrome，再重试/;

test("macOS prefers user-installed Chrome and rejects a Safari default", () => {
  const chrome =
    "/home/fixture/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  const safari = "/Applications/Safari.app/Contents/MacOS/Safari";
  const edge = "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge";
  assert.equal(
    resolveBrowser(undefined, fixture("darwin", [chrome, edge])).path,
    chrome,
  );
  assert.equal(resolveBrowser(undefined, fixture("darwin", [edge])).path, edge);
  assert.throws(
    () =>
      resolveBrowser(
        undefined,
        fixture("darwin", [safari], { run: () => safari }),
      ),
    installChrome,
  );
});

test("Linux prefers Chrome and fails with the install prompt when only Firefox is available", () => {
  const chrome = "/usr/bin/google-chrome-stable";
  const firefox = "/usr/bin/firefox";
  assert.equal(
    resolveBrowser(undefined, fixture("linux", [chrome, firefox])).path,
    chrome,
  );
  assert.throws(
    () => resolveBrowser(undefined, fixture("linux", [firefox])),
    installChrome,
  );
});

test("Linux resolves a compatible default from its desktop entry", () => {
  const vivaldi = "/usr/bin/vivaldi";
  const desktopEntry = "/usr/share/applications/vivaldi.desktop";
  const options = fixture("linux", [vivaldi, desktopEntry], {
    run: (command) => (command === "xdg-settings" ? "vivaldi.desktop" : ""),
    read: (path) => {
      assert.equal(path, desktopEntry);
      return "[Desktop Entry]\nName=Vivaldi\nExec=vivaldi %U\n";
    },
  });
  assert.equal(resolveBrowser(undefined, options).path, vivaldi);
});

test("Linux uses an installed Chromium when the system default is Firefox", () => {
  const chromium = "/usr/bin/chromium";
  const options = fixture(
    "linux",
    [chromium, "/usr/bin/firefox", "/usr/share/applications/firefox.desktop"],
    {
      run: () => "firefox.desktop",
      read: () => "[Desktop Entry]\nName=Firefox\nExec=firefox %U\n",
    },
  );
  assert.deepEqual(resolveBrowser(undefined, options), {
    name: "Chromium",
    path: chromium,
  });
});

test("no browsers or a missing registered default gives an actionable message", () => {
  assert.throws(
    () =>
      resolveBrowser(
        undefined,
        fixture("linux", [], { run: () => "missing.desktop" }),
      ),
    installChrome,
  );
});
