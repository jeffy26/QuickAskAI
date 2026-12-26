// Run the real adapters against isolated browser pages. Never send to a service.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { findBrowsers } from "../engine/browser.mjs";
import { DeepSeek } from "../engine/deepseek.mjs";
import { Doubao } from "../engine/doubao.mjs";
import { Qianwen } from "../engine/qianwen.mjs";
import { TaskRunner } from "../engine/task-runner.mjs";

const browser = await chromium.launch({
  executablePath: findBrowsers()[0].path,
  headless: true,
});
try {
  for (const [id, Adapter, editor] of [
    ["deepseek", DeepSeek, "<textarea></textarea>"],
    ["qianwen", Qianwen, '<div role="textbox" contenteditable="true"></div>'],
    [
      "doubao",
      Doubao,
      '<div data-testid="chat_input"><textarea></textarea></div><button data-testid="chat_header_avatar_button">Account</button>',
    ],
  ]) {
    const events = [];
    const context = await browser.newContext({ serviceWorkers: "block" });
    const page = await context.newPage();
    const provider = new Adapter(".artifacts/unused", (e) => events.push(e));
    Object.assign(provider, { page, context, visible: false });
    const runner = new TaskRunner({ [id]: provider }, () => {});
    let posts = 0,
      visits = 0;
    await context.route("**/*", (route) => {
      if (route.request().method() !== "GET") posts++;
      if (route.request().isNavigationRequest()) visits++;
      return route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: "<style>[contenteditable]{height:45px}</style>" + editor,
      });
    });
    await page.goto(provider.origin);
    assert.ok((await runner.warm(id, undefined, true, true)).warmed);
    assert.equal(visits, 2);
    assert.equal(events.at(-1).status, "ready");
    const overlay = (text) =>
      page.evaluate((message) => {
        const box = document.createElement("div");
        box.setAttribute("role", "dialog");
        box.style.cssText =
          "position:fixed;inset:0;z-index:99;background:white";
        box.textContent = message;
        const close = document.createElement("button");
        close.textContent = "关闭";
        close.onclick = () => box.remove();
        box.append(close);
        document.body.append(box);
      }, text);
    await overlay("下载电脑版 使用完整功能");
    await runner.control(id, "check");
    assert.equal(await page.getByRole("dialog").count(), 0);
    await overlay("下载电脑版 使用完整功能 请确认隐私协议");
    await assert.rejects(runner.control(id, "check"), /网页异常/);
    assert.equal(events.at(-1).status, "page_error");
    assert.equal(await page.getByRole("dialog").count(), 1);
    const issue = await provider.pageIssue(Error("网页弹窗"));
    assert.ok(issue.image.startsWith("/9j/"));
    assert.ok((await runner.warm(id, undefined, true, true)).skipped);
    assert.equal(visits, 2);
    await page.getByRole("button", { name: "关闭" }).click();
    await runner.control(id, "check");
    assert.equal(provider.needsAttention, false);
    assert.equal(events.at(-1).status, "ready");
    await context.setOffline(true);
    await assert.rejects(runner.control(id, "check"), /网络异常/);
    assert.equal(events.at(-1).status, "network_error");
    await context.setOffline(false);
    await page.evaluate(() => {
      const password = document.createElement("input");
      password.type = "password";
      document.body.append(password);
    });
    await assert.rejects(runner.control(id, "check"), /尚未登录/);
    assert.equal(events.at(-1).status, "needs_login");
    // The footer can still say signed in if the website session expired
    // during its cache lifetime. Simulate the user completing the login
    // in the visible tab. No provider, account or real window is involved.
    const visibility = [];
    let signedOut = true;
    context.setVisible = async (visible) => visibility.push(visible);
    context.managedVisible = false;
    await context.route("**/*", (route) => {
      if (route.request().method() !== "GET") posts++;
      return route.fulfill({
        contentType: "text/html; charset=utf-8",
        body:
          "<style>[contenteditable]{height:45px}</style>" +
          editor +
          '<div class="chat-round" data-chat="old" data-testid="message_text_content">Old chat</div>' +
          (signedOut
            ? '<button data-testid="to_login_button">登录</button><input type="password">'
            : ""),
      });
    });
    const showLogin = provider.showLogin.bind(provider);
    provider.showLogin = async () => {
      await showLogin();
      assert.deepEqual(visibility, [true]);
      assert.equal(posts, 0);
      signedOut = false;
      await page.evaluate(() => {
        document.querySelector('input[type="password"]').remove();
        document.querySelector('[data-testid="to_login_button"]').remove();
      });
    };
    await provider.readyForSend({
      loginIfNeeded: true,
      remoteConversationId: "original",
    });
    assert.deepEqual(visibility, [true, false]);
    assert.ok(page.url().endsWith("/original"));
    assert.equal(events.filter((e) => e.status === "login").length, 1);
    assert.equal(events.at(-1).status, "ready");
    assert.equal(posts, 0);
    await runner.close();
    console.log(
      id,
      "passed refresh, promotion, consent, screenshot, recovery, offline, signed-out checks and sign-in on send",
    );
  }
} finally {
  await browser.close();
}
