// Synthetic sites only. Every request is fulfilled in-process or aborted.
import { launchManagedBrowser, launchBrowser } from "../engine/browser.mjs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DeepSeek } from "../engine/deepseek.mjs";
import { TaskRunner } from "../engine/task-runner.mjs";
import { ensureFresh, deleteTemporary } from "../engine/handoff.mjs";
import assert from "node:assert/strict";

const profile = await mkdtemp(join(tmpdir(), "quickask-handoff-"));
// macOS and Linux exercise the same background launch path as the app.
const context =
  process.platform === "win32"
    ? await launchBrowser(profile, undefined, true)
    : await launchManagedBrowser(profile, undefined, false);
let posts = 0;
const marker = "QA-Handoff-test";
const fixtures = [
  [
    "deepseek",
    "https://chat.deepseek.com/a/chat/s/temp",
    '<a href="/a/chat/s/temp"><button class="ds-button" role="button">...</button></a>',
    '<div class="ds-message">QA-Handoff-test</div>',
  ],
  [
    "qianwen",
    "https://www.qianwen.com/chat/temp",
    '<div data-session-id="temp"><button data-session-switch-target="session-tools">...</button></div>',
    '<div class="chat-round" data-chat="1"><div class="question-text-card">QA-Handoff-test</div></div>',
  ],
  [
    "doubao",
    "https://www.doubao.com/chat/temp",
    '<div data-conversation-id="temp"><button data-testid="chat_list_item_more_button">...</button></div>',
    '<div data-testid="message_text_content">QA-Handoff-test</div>',
  ],
];
try {
  const session = await context.browser().newBrowserCDPSession();
  const version = await session.send("Browser.getVersion");
  await session.detach();
  assert.ok(
    /HeadlessChrome\//.test(version.userAgent),
    "Expected a headless browser",
  );
  await context.route("**/*", async (route) => {
    const req = route.request();
    if (req.method() === "POST") {
      assert.equal(req.url(), "https://chat.deepseek.com/chat/completion");
      posts++;
      return route.fulfill({
        contentType: "text/event-stream",
        body: 'data: {"v":{"response":{"fragments":[{"type":"THINK","content":"hidden"},{"type":"RESPONSE","content":"summary only"}]}}}\n\ndata: [DONE]\n\n',
      });
    }
    return route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: '<textarea></textarea><button aria-pressed="true">DeepThink</button><script>document.querySelector("textarea").onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();history.replaceState(null,"","/a/chat/s/temporary");fetch("/chat/completion",{method:"POST"})}}</script>',
    });
  });
  const [page] = context.pages();
  assert.ok(page);
  for (const [provider, url, row, user] of fixtures) {
    await page.goto(url);
    await page.setContent(row + user);
    await page.evaluate(() => {
      window.clicked = 0;
      document.querySelector("button").onclick = (e) => {
        e.preventDefault();
        window.clicked++;
        const menu = document.createElement("div");
        menu.setAttribute("role", "menu");
        menu.innerHTML = "<button>删除此对话</button>";
        menu.firstChild.onclick = () => {
          menu.remove();
          const modal = document.createElement("div");
          modal.setAttribute("role", "dialog");
          modal.innerHTML = "删除对话？<button>确定</button>";
          modal.firstElementChild.onclick = () => {
            document.body.replaceChildren();
            window.deleted = true;
          };
          document.body.append(modal);
        };
        document.body.append(menu);
      };
    });
    await assert.rejects(
      ensureFresh(page, { provider, freshHandoff: true }),
      /未发送/,
    );
    for (const args of [
      ["temp", "temp", marker],
      ["original", "other", marker],
      ["original", "temp", "wrong"],
    ])
      assert.equal(await deleteTemporary(page, provider, ...args), false);
    assert.equal(await page.evaluate(() => window.clicked), 0);
    assert.equal(
      await deleteTemporary(page, provider, "original", "temp", marker),
      true,
    );
    assert.ok(await page.evaluate(() => window.deleted));
  }
  await page.goto("https://www.doubao.com/chat");
  await ensureFresh(page, { provider: "doubao", freshHandoff: true });
  await page.goto("https://chat.deepseek.com/a/chat/s/original");
  const source = new DeepSeek(".artifacts", () => {});
  Object.assign(source, { context, page, visible: false });
  const events = [];
  const runner = new TaskRunner({ deepseek: source }, (e) => events.push(e));
  let opened = 0;
  context.on("page", () => opened++);
  const result = await runner.summarize({
    provider: "deepseek",
    sourceRemoteId: "original",
    requestId: "fixture",
    thinking: true,
    text: "test summary",
  });
  assert.deepEqual(result, { summary: "summary only" });
  assert.equal(posts, 1);
  assert.ok(
    events.length &&
      events.every(
        (e) =>
          e.kind === "handoff" &&
          !e.conversationId &&
          e.requestId === "fixture",
      ),
  );
  assert.equal(events.at(-1).reasoning, "hidden");
  await source.handoffCleanup;
  assert.equal(opened, 0);
  assert.equal(source.page, page);
  assert.equal(page.url(), "https://chat.deepseek.com/a/chat/s/original");
  assert.equal(await page.locator("textarea").inputValue(), "");
  assert.equal(context.pages().length, 1);
  assert.equal(runner.controlBusy, false);
  // Managed Windows browser: a second tab would raise the native window.
  const visibility = [];
  context.setVisible = async (visible) => visibility.push(visible);
  context.managedVisible = false;
  const request = {
    provider: "deepseek",
    sourceRemoteId: "original",
    requestId: "managed",
    thinking: true,
    text: "test summary",
  };
  assert.deepEqual(await runner.summarize(request), {
    summary: "summary only",
  });
  assert.ok(source.handoffCleanup);
  // A second operation on the same provider must wait for restoration.
  await source.open();
  assert.equal(source.handoffCleanup, null);
  assert.equal(source.page, page);
  assert.equal(page.url(), "https://chat.deepseek.com/a/chat/s/original");
  assert.equal(await page.locator("textarea").inputValue(), "");
  assert.equal(opened, 0);
  assert.deepEqual(visibility, [false]);
  assert.equal(posts, 2);
  context.setVisible = async () => {
    throw Error("cannot hide");
  };
  await assert.rejects(
    runner.summarize({ ...request, requestId: "failed-hide" }),
    /无法隐藏/,
  );
  assert.equal(posts, 2);
  assert.equal(opened, 0);
  assert.equal(page.url(), "https://chat.deepseek.com/a/chat/s/original");
  console.log(
    "HANDOFF_OK: background handoffs reuse and restore one tab, failed hide blocks submission, guarded cleanup does not interrupt delivery.",
  );
} finally {
  await context.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
