// Synthetic sites only. Every request is fulfilled in-process or aborted.
import { launchManagedBrowser, launchBrowser } from "../engine/browser.mjs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DeepSeek } from "../engine/deepseek.mjs";
import { TaskRunner } from "../engine/task-runner.mjs";
import { ensureFresh, deleteTemporary } from "../engine/handoff.mjs";
import { composerLimit, stageSummary } from "../engine/handoff-input.mjs";
import assert from "node:assert/strict";

const profile = await mkdtemp(join(tmpdir(), "quickask-handoff-"));
// macOS and Linux exercise the same background launch path as the app.
const context =
  process.platform === "win32"
    ? await launchBrowser(profile, undefined, true)
    : await launchManagedBrowser(profile, undefined, false);
let posts = 0;
const bodies = [];
let truncate = false;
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
      bodies.push(req.postData());
      return route.fulfill({
        contentType: "text/event-stream",
        body: 'data: {"v":{"response":{"fragments":[{"type":"THINK","content":"hidden"},{"type":"RESPONSE","content":"summary only"}]}}}\n\ndata: [DONE]\n\n',
      });
    }
    return route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: `<textarea></textarea><button aria-pressed="true">DeepThink</button>
        <script>const editor=document.querySelector("textarea");
        if(${truncate})editor.oninput=()=>editor.value=editor.value.slice(0,300);
        editor.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();history.replaceState(null,"","/a/chat/s/temporary");fetch("/chat/completion",{method:"POST",body:editor.value})}}</script>`,
    });
  });
  const [page] = context.pages();
  assert.ok(page);
  await page.goto("https://www.qianwen.com/");
  await page.setContent(
    "<div>1 / 7777</div><section><div><textarea></textarea></div><span><span>9550</span><span>/10000</span></span></section>",
  );
  assert.equal(await composerLimit(page, "qianwen", "textarea"), 10000);
  await page.setContent('<textarea maxlength="12000"></textarea>');
  assert.equal(await composerLimit(page, "doubao", "textarea"), 12000);
  await page.setContent(
    "<section><textarea></textarea><span></span></section>",
  );
  const trial = { provider: "qianwen", text: "prefix" };
  const staged = [];
  const used = await stageSummary(
    { page, input: "textarea" },
    trial,
    async () => {
      staged.push(trial.text.length);
      await page.locator("textarea").fill(trial.text);
      await page
        .locator("span")
        .evaluate((n) => (n.textContent = "6000 / 6000"));
      if (trial.text.length > 6000) throw Error("truncated by site");
    },
    "测".repeat(14000),
    () => false,
  );
  assert.deepEqual(staged, [9500, 5700]);
  assert.equal(used, 5700 - "prefix".length);
  assert.equal(posts, 0, "Adjusting an input limit must not submit a draft");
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
    transcript: "对话".repeat(12500),
  });
  assert.deepEqual(result, { summary: "summary only", consumed: 25000 });
  assert.equal(bodies[0].endsWith("test summary" + "对话".repeat(12500)), true);
  assert.equal(bodies[0].includes("Interactive Artifacts"), false);
  assert.equal(events[0].consumed, 25000);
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
    transcript: "a".repeat(20_000),
  };
  await page.evaluate(() =>
    localStorage.setItem(
      "__ds_remote_feature_store_model",
      JSON.stringify({
        entries: {
          model_configs: {
            value: [
              { enabled: false, input_character_limit: 1024 },
              { enabled: true, input_character_limit: 15000 },
            ],
          },
        },
      }),
    ),
  );
  assert.deepEqual(await runner.summarize(request), {
    summary: "summary only",
    consumed: 13500 - 48 - request.text.length,
  });
  assert.equal(bodies[1].length, 13500);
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
  truncate = true;
  await assert.rejects(
    runner.summarize({ ...request, requestId: "cut" }),
    /未完整接收/,
  );
  await source.handoffCleanup;
  assert.equal(posts, 2, "Never submit a silently truncated prompt");
  truncate = false;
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
