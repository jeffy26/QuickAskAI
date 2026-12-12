// Reproduce the real login overlay without opening a desktop window or using
// an account. Browser visibility is recorded; every page is fulfilled locally.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { mkdtemp, rm } from "node:fs/promises";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { findBrowsers } from "../engine/browser.mjs";
import { Doubao } from "../engine/doubao.mjs";
import { WebProvider, delay } from "../engine/web-provider.mjs";

const dir = await mkdtemp(join(tmpdir(), "quickask-doubao-login-"));
const browser = await chromium.launch({
  executablePath: findBrowsers()[0].path,
  headless: true,
});
const context = await browser.newContext();
const html = `<!doctype html><meta charset="utf-8"><style>[contenteditable]{min-height:36px}.mask{position:fixed;inset:0;background:#0005;z-index:1020}[role=dialog]{position:fixed;top:80px;left:120px;width:300px;height:180px;background:white;z-index:1021}</style>
<button data-testid="to_login_button">登录</button><button data-testid="chat_header_avatar_button">账户</button>
<section data-testid="chat_input"><div data-testid="chat_input_input"><div contenteditable="true"></div></div></section>
<script>
window.loginClicks=0;window._ROUTER_DATA={loaderData:{chat_layout:{userSetting:{data:{is_login:true}}}}};
const login=document.querySelector('[data-testid="to_login_button"]');
window.openModal=()=>{if(document.querySelector('[role=dialog]'))return;const mask=document.createElement('div');mask.className='mask';mask.dataset.slot='dialog-overlay';mask.setAttribute('aria-hidden','true');const modal=document.createElement('div');modal.setAttribute('role','dialog');modal.innerHTML='<h2>扫码登录豆包</h2><canvas></canvas>';document.body.append(mask,modal);};
window.completeLogin=()=>{document.querySelectorAll('[role=dialog],[data-slot=dialog-overlay]').forEach(e=>e.remove());login.hidden=true;document.querySelector('[data-testid="chat_header_avatar_button"]').hidden=false;window._ROUTER_DATA.loaderData.chat_layout.userSetting.data.is_login=false;};
login.onclick=()=>{window.loginClicks++;window.openModal();};window.openModal();
</script>`;
const waitUntil = async (predicate) => {
  const end = Date.now() + 6000;
  while (!predicate()) {
    if (Date.now() > end) throw Error("Login fixture timeout");
    await delay(30);
  }
};
try {
  await context.route("**/*", (route) =>
    route.fulfill({ contentType: "text/html; charset=utf-8", body: html }),
  );
  const page = await context.newPage();
  await page.goto("https://www.doubao.com/chat/");
  const events = [],
    visibility = [];
  let visible = false;
  const provider = new Doubao(dir, (event) => events.push(event));
  const showLogin = provider.showLogin.bind(provider);
  provider.page = page;
  provider.context = context;
  context.setVisible = async (value) => {
    assert.ok(context.browser().isConnected());
    visibility.push(value);
    visible = value;
  };
  const setVisible = context.setVisible;
  await provider.configure({});

  // Real failure: the underlying login button is CSS-visible but a modal mask
  // intercepts pointer events. showLogin must reuse the already-open dialog.
  await provider.showLogin();
  assert.equal(await page.evaluate(() => window.loginClicks), 0);
  assert.equal(
    await provider.loggedIn(),
    false,
    "An avatar plus stale SSR true must not override a visible login dialog",
  );
  const state = await provider.loginState();
  assert.ok(state.dialogOpen && state.loginVisible);

  // Also guard the more subtle case: the CTA vanishes behind a login modal.
  await page.evaluate(
    () =>
      (document.querySelector('[data-testid="to_login_button"]').hidden = true),
  );
  assert.equal(await provider.loggedIn(), false);
  const realLoggedIn = provider.loggedIn.bind(provider),
    checks = [];
  provider.loggedIn = async () => {
    const value = await realLoggedIn();
    checks.push(value);
    return value;
  };
  let settled = false;
  const pending = provider.login().then((result) => {
    settled = true;
    return result;
  });
  await waitUntil(() => checks.length >= 2);
  assert.equal(settled, false);
  assert.ok(visible);
  assert.ok(!visibility.includes(false));
  assert.ok(!events.some((event) => event.status === "ready"));

  // A brief apparent success must not complete login if the dialog reopens
  // during the existing 600 ms stabilization period.
  await page.evaluate(() => window.completeLogin());
  await waitUntil(() => checks.includes(true));
  await page.evaluate(() => window.openModal());
  const firstTrue = checks.indexOf(true);
  await waitUntil(() => checks.slice(firstTrue + 1).includes(false));
  assert.equal(settled, false);
  assert.ok(visible);
  await page.evaluate(() => window.completeLogin());
  const result = await pending;
  assert.equal(result.connected, true);
  assert.equal(result.warning, undefined);
  assert.equal(
    visible,
    false,
    "The verified Doubao login window automatically hides",
  );
  assert.equal(visibility.filter((value) => !value).length, 1);
  assert.ok(
    await provider.loggedIn(),
    "A live authenticated account entry works despite stale SSR false",
  );

  // A verified cached session also returns to background mode automatically.
  assert.equal((await provider.login()).connected, true);
  assert.equal(visible, false);
  assert.equal(await page.evaluate(() => window.loginClicks), 0);
  assert.equal((await provider.check()).connected, true);
  assert.equal(
    visible,
    false,
    "An explicit check transitions to background mode",
  );

  // First entry with no modal still opens it exactly once.
  await page.goto("https://www.doubao.com/chat/");
  await page.evaluate(() =>
    document
      .querySelectorAll("[role=dialog],[data-slot=dialog-overlay]")
      .forEach((e) => e.remove()),
  );
  await provider.showLogin();
  assert.equal(await page.evaluate(() => window.loginClicks), 1);
  assert.equal((await provider.loginState()).dialogOpen, true);

  // A stale server flag alone cannot authenticate a loading/guest page.
  await page.evaluate(() => {
    document
      .querySelectorAll("[role=dialog],[data-slot=dialog-overlay]")
      .forEach((e) => e.remove());
    document.querySelector('[data-testid="to_login_button"]').hidden = true;
    document.querySelector('[data-testid="chat_header_avatar_button"]').hidden =
      true;
  });
  assert.equal(await provider.loggedIn(), false);
  provider.showLogin = async () => {
    throw Error("local failure\nCall log: should not reach UI");
  };
  await assert.rejects(() => provider.login(), /local failure/);
  assert.ok(visible, "Failure must leave the login window visible");
  assert.ok(!events.at(-1).detail.includes("Call log"));
  const defaultVisibility = [];
  const other = new WebProvider(dir, () => {}, {
    name: "fixture",
    origin: "https://www.doubao.com/chat/",
    profile: dir,
    input: "[contenteditable]",
  });
  other.context = context;
  other.page = page;
  context.setVisible = async () => {};
  other.open = async (value) => {
    defaultVisibility.push(value);
  };
  other.loggedIn = async () => true;
  assert.equal((await other.login()).connected, true);
  assert.deepEqual(
    defaultVisibility,
    [true, false],
    "Other providers retain their existing post-login background behavior",
  );

  // Exercise the actual shared open/login path: manually close the *last* tab
  // while logged out, then reconnect without restarting or clearing a profile.
  context.setVisible = setVisible;
  provider.showLogin = showLogin;
  provider.loggedIn = realLoggedIn;
  await page.goto("https://www.doubao.com/chat/");
  const beforeLoginEvents = events.filter((e) => e.status === "login").length;
  const cancelledLogin = assert.rejects(
    () => provider.login(),
    /已关闭|closed/i,
  );
  await waitUntil(
    () => events.filter((e) => e.status === "login").length > beforeLoginEvents,
  );
  await page.close();
  await cancelledLogin;
  assert.equal(provider.loginBusy, false);
  assert.equal(context.pages().length, 0);
  visible = false;
  context.managedVisible = true; // stale state from before the manual close
  const reconnect = provider.login();
  await waitUntil(() => provider.page && !provider.page.isClosed() && visible);
  await provider.page.locator('[role="dialog"]').waitFor();
  assert.notEqual(provider.page, page);
  await provider.page.evaluate(() => window.completeLogin());
  assert.equal((await reconnect).connected, true);
  assert.equal(
    visible,
    false,
    "Reconnecting also hides only after verified login",
  );

  // A temporarily intercepted CTA is a manual-login fallback, not a fatal
  // error. Authentication monitoring must continue until the user logs in.
  await provider.page.goto("https://www.doubao.com/chat/");
  await provider.page.evaluate(() => {
    document
      .querySelectorAll('[role=dialog],[data-slot="dialog-overlay"]')
      .forEach((e) => e.remove());
    document.querySelector('[data-testid="chat_header_avatar_button"]').hidden =
      true;
    const cover = document.createElement("div");
    cover.id = "unrelated-cover";
    cover.className = "mask";
    document.body.append(cover);
  });
  const manualFallback = provider.login();
  await waitUntil(() => events.at(-1).detail?.includes("手动点击登录"));
  assert.equal(provider.loginBusy, true);
  assert.ok(visible);
  await provider.page.evaluate(() => {
    document.querySelector("#unrelated-cover").remove();
    window.completeLogin();
  });
  assert.equal((await manualFallback).connected, true);
  assert.equal(visible, false);

  // A native-hide failure is a connected result with a readable warning; it
  // must never turn successful website authentication into a login failure.
  context.setVisible = async (value) => {
    if (!value) throw Error("isolated hide failure");
    return setVisible(value);
  };
  const hideFailed = await provider.login();
  assert.equal(hideFailed.connected, true);
  assert.match(hideFailed.warning, /未能自动隐藏/);
  assert.ok(visible);
  assert.equal(events.at(-1).status, "ready");
  context.setVisible = setVisible;
  await provider.open(false);
  assert.equal(visible, false);
  console.log(
    "DOUBAO_LOGIN_OK: auth overlay, stale SSR, automatic hide after verified new/cached login, error window retention, last-tab close/reconnect, manual CTA fallback, nonfatal hide warning and default-provider behavior. Headless/local only; no account or provider request.",
  );
} finally {
  await browser.close();
  assert.equal(dirname(resolve(dir)), resolve(tmpdir()));
  await rm(dir, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 100,
  });
}
