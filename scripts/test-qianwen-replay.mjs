// Every request is fulfilled locally or aborted. No provider account is used.
import { Qianwen } from "../engine/qianwen.mjs";
import { launchManagedBrowser, findBrowsers } from "../engine/browser.mjs";
import { chromium } from "playwright-core";
import { readQianwenRound } from "../engine/qianwen-page.mjs";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { join, dirname, resolve } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
const profile = await mkdtemp(join(tmpdir(), "quickask-qianwen-replay-"));
const headless = process.argv.includes("--headless");
let browser;
const source = await readFile(
  new URL("../engine/fixtures/qianwen-stream.txt", import.meta.url),
  "utf8",
);
const html = `<meta charset="utf-8"><div role="textbox" contenteditable="true"></div>
<div class="chat-round" data-chat="stale"><div class="question-text-card">fixture</div><div class="qk-markdown qk-markdown-complete">过期回答</div></div>
<button id="send" aria-label="发送消息">发送</button>
<script>
document.getElementById('send').onclick=async()=>{
 const send=document.getElementById('send');send.setAttribute('aria-label','停止生成');
 const round=document.createElement('div');round.className='chat-round';round.dataset.chat='new-round';
 round.innerHTML='<div class="question-text-card">fixture</div><div class="thinking-content"><div class="qk-markdown">正在分析本轮问题</div></div>';
 document.body.append(round);window.firstRenderedAt=Date.now();
 await fetch('https://chat2.qianwen.com/api/v2/chat',{method:'POST',headers:{'Content-Type':'application/json','X-Fixture':'cors'},body:'{}'}).then(r=>r.text());
 await new Promise(r=>setTimeout(r,700));
 round.querySelector('.thinking-content .qk-markdown').textContent='正在分析本轮问题，再比较方案';
 await new Promise(r=>setTimeout(r,900));
 const answer=document.createElement('div');answer.className='qk-markdown';round.append(answer);answer.innerHTML='<div class="qk-md-paragraph">这是<strong>本轮</strong>回复</div><ul><li>要点</li></ul>';answer.classList.add('qk-markdown-complete');
 send.setAttribute('aria-label','发送消息');
};
setTimeout(()=>{const b=document.createElement('button');b.textContent='思考研究';document.body.append(b)},100);
</script>`;
let context;
try {
  if (headless) {
    browser = await chromium.launch({
      executablePath: findBrowsers()[0].path,
      headless: true,
    });
    context = await browser.newContext();
    await context.newPage();
  } else context = await launchManagedBrowser(profile, undefined, false);
  let mode = "normal",
    posts = 0,
    navigations = 0;
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === "https://www.qianwen.com") {
      navigations++;
      return route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: html,
      });
    }
    if (
      url.origin === "https://chat2.qianwen.com" &&
      url.pathname === "/api/v2/chat"
    ) {
      const headers = {
        "access-control-allow-origin": "https://www.qianwen.com",
        "access-control-allow-methods": "POST, OPTIONS",
        "access-control-allow-headers": "content-type,x-fixture",
      };
      if (route.request().method() === "OPTIONS")
        return route.fulfill({ status: 204, headers, body: "" });
      posts++;
      return route.fulfill({
        status: mode === "denied" ? 429 : 200,
        contentType: "text/event-stream; charset=utf-8",
        headers,
        body: source,
      });
    }
    return route.abort();
  });
  const realSession = context.newCDPSession.bind(context);
  context.newCDPSession = async (page) => {
    const session = await realSession(page);
    const send = session.send.bind(session);
    session.send = (method, params) =>
      mode === "missing-body" &&
      ["Network.streamResourceContent", "Network.getResponseBody"].includes(
        method,
      )
        ? Promise.reject(new Error("No resource with given identifier found"))
        : send(method, params);
    return session;
  };
  for (mode of ["normal", "missing-body", "denied"]) {
    posts = 0;
    navigations = 0;
    const connections = [];
    const adapter = new Qianwen(profile, (event) => connections.push(event));
    adapter.context = context;
    adapter.page = context.pages()[0];
    if (headless)
      adapter.open = async () => {
        assert.equal(adapter.context, context);
        assert.ok(context.browser().isConnected());
        adapter.page.setDefaultTimeout(15000);
      };
    await adapter.page.goto("https://www.qianwen.com/chat/fixture");
    await adapter.ready("fixture");
    assert.equal(connections.at(-1)?.status, "ready");
    assert.equal(posts, 0, "A saved login should be detected before any send");
    assert.equal(
      await readQianwenRound(adapter.page, {
        question: "fixture",
        beforeIds: ["stale"],
      }),
      null,
      "An older same-question answer must not be recovered",
    );
    const events = [];
    await adapter.generate(
      {
        requestId: "fixture-" + mode,
        remoteConversationId: "fixture",
        text: "fixture",
        thinking: true,
      },
      (event) => events.push({ ...event, observedAt: Date.now() }),
    );
    const last = events.at(-1);
    assert.equal(
      posts,
      1,
      "Never resend a question after response read failure",
    );
    if (mode === "denied") {
      assert.equal(last.kind, "error");
      assert.match(last.detail, /429/);
      assert.ok(adapter.blocked);
      continue;
    }
    assert.equal(last.kind, "completed", last.detail);
    const answer = events.findLast((event) => event.kind === "delta");
    if (mode === "normal") {
      assert.match(answer.content, /蓝桔42/);
      assert.ok(answer.reasoning);
    } else {
      const thoughts = events.filter(
        (e) => e.kind === "delta" && !e.content && e.reasoning,
      );
      assert.ok(
        thoughts.length >= 2,
        "Page fallback should stream growing thoughts before any answer",
      );
      assert.notEqual(thoughts[0].reasoning, thoughts.at(-1).reasoning);
      const renderedAt = await adapter.page.evaluate(
        () => window.firstRenderedAt,
      );
      const lag = thoughts[0].observedAt - renderedAt;
      assert.ok(lag >= 0 && lag < 500, `Qianwen DOM fallback lag: ${lag}ms`);
      console.log(JSON.stringify({ kind: "qianwen", domFallbackLagMs: lag }));
      assert.match(answer.content, /这是\*\*本轮\*\*回复/);
      assert.match(answer.content, /- 要点/);
      assert.doesNotMatch(answer.content, /过期回答/);
      assert.match(last.detail, /官网同步/);
    }
    await adapter.ready("fixture");
    assert.equal(navigations, 1, "Same-session continuation must not reload");
    await adapter.page
      .locator("#send")
      .evaluate((e) => e.setAttribute("aria-label", "停止生成"));
    assert.equal(
      (
        await readQianwenRound(adapter.page, {
          question: "fixture",
          beforeIds: ["stale"],
        })
      ).complete,
      false,
    );
  }
  console.log(
    "QIANWEN_REPLAY_OK: POST/CORS, CDP capture, body-unavailable page recovery, stale-answer isolation, completion checks, no duplicate sends and fatal limits. Zero provider requests.",
  );
} finally {
  await context?.close();
  await browser?.close();
  assert.equal(dirname(resolve(profile)), resolve(tmpdir()));
  await rm(profile, {
    recursive: true,
    force: true,
    maxRetries: 20,
    retryDelay: 100,
  });
}
