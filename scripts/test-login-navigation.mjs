// Actual execution-context destruction on local, intercepted login redirects.
// No desktop browser, account, credentials or upstream request is used.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { mkdtemp, rm } from "node:fs/promises";
import { join, dirname, resolve, basename } from "node:path";
import { tmpdir } from "node:os";
import { Doubao } from "../engine/doubao.mjs";
import { delay } from "../engine/web-provider.mjs";
import { findBrowsers } from "../engine/browser.mjs";

const home = "https://www.doubao.com/chat/";
const dir = await mkdtemp(join(tmpdir(), "quickask-login-navigation-"));
const browser = await chromium.launch({
  executablePath: findBrowsers()[0].path,
  headless: true,
});
let redirected = 0;
try {
  for (const stage of [
    "showLogin",
    "inspectRestriction",
    "loggedIn",
    "confirmation",
    "stabilization",
  ]) {
    const context = await browser.newContext({ serviceWorkers: "block" });
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== new URL(home).origin) return route.abort();
      const authenticated = url.searchParams.has("from_login");
      return route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><meta charset="utf-8"><style>[contenteditable]{min-height:36px}</style>
        <section data-testid="chat_input"><div contenteditable="true"></div></section>
        ${
          authenticated
            ? '<button data-testid="chat_header_avatar_button">账户</button><div role="dialog" data-slot="dialog-content">下载电脑版 新用户领 30 天免费体验套餐<button>立即下载</button></div>'
            : '<button data-testid="to_login_button">登录</button><div role="dialog"><h2>扫码登录豆包</h2></div>'
        }`,
      });
    });
    const events = [],
      checks = [],
      transitions = [];
    let visible = false;
    context.setVisible = async (value) => {
      visible = value;
      transitions.push(value);
      if (!value) {
        assert.equal(checks.slice(-2).length, 2);
        assert.equal(
          checks.at(-1).url,
          checks.at(-2).url,
          "Hide only after two successful checks from the same document",
        );
      }
    };
    const provider = new Doubao(join(dir, stage), (event) =>
      events.push(event),
    );
    provider.context = context;
    provider.page = await context.newPage();
    await provider.configure({});
    await provider.page.goto(
      home +
        (["confirmation", "stabilization"].includes(stage)
          ? "?from_login=1&initial=1"
          : ""),
    );
    const loggedIn = provider.loggedIn.bind(provider);
    let calls = 0,
      faulted = false,
      readyForFault = stage !== "confirmation";
    provider.loggedIn = async () => {
      calls++;
      if (stage === "confirmation" && calls >= 2) readyForFault = true;
      if (stage === "stabilization" && calls === 1) {
        await provider.page.evaluate(() => {
          setTimeout(
            () => location.assign("/chat/?from_login=1&after=stabilization"),
            150,
          );
        });
      }
      if (
        ["loggedIn", "confirmation"].includes(stage) &&
        readyForFault &&
        !faulted
      )
        await destroy();
      const result = await loggedIn();
      if (result) checks.push({ url: provider.page.url() });
      return result;
    };
    const destroy = async () => {
      faulted = true;
      redirected++;
      await provider.page.evaluate(() => {
        setTimeout(
          () => location.assign("/chat/?from_login=1&after=context-loss"),
          0,
        );
        return new Promise(() => {});
      });
      assert.fail(
        "Navigation must destroy the pending old-document evaluation",
      );
    };
    if (["showLogin", "inspectRestriction"].includes(stage)) {
      const original = provider[stage].bind(provider);
      provider[stage] = async () => {
        if (!faulted) await destroy();
        return original();
      };
    }
    const result = await provider.login();
    assert.ok(result.connected);
    assert.equal(
      visible,
      false,
      "Successful login automatically hides the browser",
    );
    assert.ok(transitions.includes(true));
    assert.equal(events.filter((event) => event.status === "ready").length, 1);
    assert.ok(!events.some((event) => event.status === "offline"));
    assert.equal(provider.loginBusy, false);
    assert.ok(
      (await provider.loginState()).loggedIn,
      "Post-login promotion is not an auth dialog",
    );
    await delay(20);
    await context.close();
    console.log(`LOGIN_NAVIGATION_STAGE_OK: ${stage}`);
  }
  assert.equal(redirected, 4);
  console.log(
    "LOGIN_NAVIGATION_OK: real context loss during opening/restriction/auth/confirmation, document change during stabilization, authenticated promotion dialog and automatic background transition. Headless/local only.",
  );
} finally {
  await browser.close();
  assert.equal(dirname(resolve(dir)), resolve(tmpdir()));
  assert.ok(basename(dir).startsWith("quickask-login-navigation-"));
  await rm(dir, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 100,
  });
}
