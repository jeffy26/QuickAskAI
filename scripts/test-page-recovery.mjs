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
    assert.equal(posts, 0);
    await runner.close();
    console.log(
      id,
      "passed refresh, promotion, consent, screenshot, recovery, offline and logged-out checks",
    );
  }
} finally {
  await browser.close();
}
