import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { posix, win32 } from "node:path";

const names = new Map([
  ["chrome", "Chrome"],
  ["google chrome", "Chrome"],
  ["google-chrome", "Chrome"],
  ["google-chrome-stable", "Chrome"],
  ["msedge", "Edge"],
  ["microsoft edge", "Edge"],
  ["microsoft-edge", "Edge"],
  ["microsoft-edge-stable", "Edge"],
  ["chromium", "Chromium"],
  ["chromium-browser", "Chromium"],
  ["brave", "Brave"],
  ["brave browser", "Brave"],
  ["brave-browser", "Brave"],
  ["brave-browser-stable", "Brave"],
  ["vivaldi", "Vivaldi"],
  ["vivaldi-stable", "Vivaldi"],
]);

function browserName(path) {
  return names.get(
    win32
      .basename(path)
      .toLowerCase()
      .replace(/\.exe$/, ""),
  );
}

function probe(command, args) {
  try {
    return execFileSync(command, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 1800,
      windowsHide: true,
    }).trim();
  } catch {
    return "";
  }
}

function registryString(run, key, value) {
  return run("reg.exe", ["query", key, ...(value ? ["/v", value] : ["/ve"])])
    .match(/\sREG_(?:EXPAND_)?SZ[ \t]+([^\r\n]+)/)?.[1]
    .trim();
}

function windowsExecutable(command, env) {
  return (command || "")
    .match(/^\s*"([^"]+\.exe)"|^\s*([^\r\n]+?\.exe)(?=\s|$)/i)
    ?.slice(1)
    .find(Boolean)
    ?.replace(/%([^%]+)%/g, (match, key) => env[key] || match);
}

function findWindowsBrowser(relative, executable, env, exists, run) {
  const installed = [
    env.ProgramW6432,
    env.ProgramFiles,
    env["ProgramFiles(x86)"],
    env.LOCALAPPDATA,
  ]
    .filter(Boolean)
    .map((root) => win32.join(root, relative))
    .find(exists);
  if (installed) return installed;
  for (const hive of ["HKCU", "HKLM"]) {
    const path = windowsExecutable(
      registryString(
        run,
        hive +
          "\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\" +
          executable,
      ),
      env,
    );
    if (path && win32.isAbsolute(path) && exists(path)) return path;
  }
}

function linuxExecutable(command, env, exists) {
  if (!command) return;
  if (posix.isAbsolute(command)) return exists(command) ? command : undefined;
  if (command.includes("/")) return;
  return (env.PATH || "/usr/local/bin:/usr/bin:/bin")
    .split(":")
    .filter(posix.isAbsolute)
    .map((directory) => posix.join(directory, command))
    .find(exists);
}

function linuxDefault(env, exists, run, read) {
  const id =
    run("xdg-settings", ["get", "default-web-browser"]) ||
    run("xdg-mime", ["query", "default", "x-scheme-handler/https"]);
  if (!/^[\w.-]+\.desktop$/.test(id)) return;
  const directories = [
    env.XDG_DATA_HOME || (env.HOME && posix.join(env.HOME, ".local/share")),
    ...(env.XDG_DATA_DIRS || "/usr/local/share:/usr/share").split(":"),
  ].filter((path) => path && posix.isAbsolute(path));
  const file = directories
    .map((directory) => posix.join(directory, "applications", id))
    .find(exists);
  if (!file) return;
  const entry = read(file).match(/^\[Desktop Entry\]\r?\n([^\[]*)/m)?.[1];
  if (!entry || /^Hidden=true\s*$/m.test(entry)) return;
  const command = entry.match(/^Exec=(?:"([^"\r\n]+)"|([^\s]+))/m);
  return linuxExecutable(command?.[1] || command?.[2], env, exists);
}

function defaultExecutable(platform, env, exists, run, read) {
  if (platform === "win32") {
    const id = registryString(
      run,
      "HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice",
      "ProgId",
    );
    if (!/^[\w.-]+$/.test(id || "")) return;
    return windowsExecutable(
      registryString(run, "HKCR\\" + id + "\\shell\\open\\command"),
      env,
    );
  }
  if (platform === "darwin") {
    return run("/usr/bin/osascript", [
      "-l",
      "JavaScript",
      "-e",
      'ObjC.import("AppKit"); const url = $.NSURL.URLWithString("https://example.invalid/"); const app = $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL(url); ObjC.unwrap($.NSBundle.bundleWithURL(app).executablePath);',
    ]);
  }
  return linuxDefault(env, exists, run, read);
}

function macExecutable(name, env, exists) {
  const relative = posix.join(
    "Applications",
    name + ".app",
    "Contents",
    "MacOS",
    name,
  );
  return ["/", env.HOME]
    .filter(Boolean)
    .map((root) => posix.join(root, relative))
    .find(exists);
}

export function findBrowsers({
  platform = process.platform,
  env = process.env,
  exists = existsSync,
  run = probe,
  read = (path) => readFileSync(path, "utf8"),
} = {}) {
  let chrome, edge;
  if (platform === "win32") {
    chrome = findWindowsBrowser(
      "Google/Chrome/Application/chrome.exe",
      "chrome.exe",
      env,
      exists,
      run,
    );
    edge = findWindowsBrowser(
      "Microsoft/Edge/Application/msedge.exe",
      "msedge.exe",
      env,
      exists,
      run,
    );
  } else if (platform === "darwin") {
    chrome = macExecutable("Google Chrome", env, exists);
    edge = macExecutable("Microsoft Edge", env, exists);
  } else {
    chrome =
      linuxExecutable("google-chrome", env, exists) ||
      linuxExecutable("google-chrome-stable", env, exists);
    edge =
      linuxExecutable("microsoft-edge", env, exists) ||
      linuxExecutable("microsoft-edge-stable", env, exists);
  }
  const preferred = [];
  if (chrome) preferred.push({ name: "Chrome", path: chrome });
  if (edge) preferred.push({ name: "Edge", path: edge });
  if (preferred.length) return preferred;

  let path;
  try {
    path = defaultExecutable(platform, env, exists, run, read);
  } catch {
    // OS association data can change while it is being read.
  }
  if (
    path &&
    (platform === "win32" ? win32 : posix).isAbsolute(path) &&
    exists(path)
  ) {
    const name = browserName(path);
    if (name) return [{ name, path }];
  }
  if (platform === "win32") {
    path = findWindowsBrowser(
      "Chromium/Application/chrome.exe",
      "chromium.exe",
      env,
      exists,
      run,
    );
  } else if (platform === "darwin") {
    path = macExecutable("Chromium", env, exists);
  } else {
    path =
      linuxExecutable("chromium", env, exists) ||
      linuxExecutable("chromium-browser", env, exists);
  }
  return path ? [{ name: "Chromium", path }] : [];
}

export function resolveBrowser(executablePath, options) {
  if (executablePath) {
    if (!existsSync(executablePath))
      throw new Error("指定的浏览器程序不存在。");
    return { name: browserName(executablePath), path: executablePath };
  }
  const browser = findBrowsers(options)[0];
  if (browser) return browser;
  throw new Error(
    "未检测到兼容的 Chromium 浏览器。请先下载并安装 Google Chrome，再重试。",
  );
}
