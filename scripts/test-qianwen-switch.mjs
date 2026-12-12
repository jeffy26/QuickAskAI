// Reproduce a delayed Slate draft reset after switching between website chats.
// All provider URLs are fulfilled locally; no account or upstream send is used.
import { Qianwen } from "../engine/qianwen.mjs";
import { launchManagedBrowser, findBrowsers } from "../engine/browser.mjs";
import { chromium } from "playwright-core";
import { mkdtemp, rm } from "node:fs/promises";
import { join, dirname, resolve } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
const profile = await mkdtemp(join(tmpdir(), "quickask-switch-"));
const headless = process.argv.includes("--headless");
let browser;
const records = { A: ["original A"], B: [], C: ["original C"] },
  posts = [];
let navigations = 0,
  context;
const html = (
  id,
) => `<meta charset="utf-8"><style>[role=textbox]{min-height:32px}[data-slate-node=element]{min-height:20px}</style><div role="textbox" contenteditable="true" data-slate-editor="true"></div><button aria-label="发送消息" disabled id="send">发送</button><button aria-label="思考研究">思考研究</button>
${records[id].length ? '<div class="chat-round" data-chat="old"><div class="question-text-card">original</div><div class="qk-markdown qk-markdown-complete">original answer</div></div>' : ""}
<script>
const editor=document.querySelector('[role=textbox]'),send=document.getElementById('send');let value='',reset=false;window.resetCount=0;
function render(text){value=text;editor.replaceChildren();const block=document.createElement('p');block.dataset.slateNode='element';const span=document.createElement('span');span.dataset.slateString='true';span.textContent=text;block.append(span);editor.append(block);const range=document.createRange();range.selectNodeContents(editor);range.collapse(false);getSelection().removeAllRanges();getSelection().addRange(range);send.disabled=!text.trim()||${id === "C"};}
render('');editor.addEventListener('input',()=>{render(editor.innerText.replace(/\\n$/,''));if(value&&!reset&&${id === "A"}){reset=true;setTimeout(()=>{window.resetCount++;render('');},150);}});
send.onclick=async()=>{const text=value;send.setAttribute('aria-label','停止生成');history.replaceState(null,'','/chat/${id}');const round=document.createElement('div');round.className='chat-round';round.dataset.chat='round-'+Date.now();const q=document.createElement('div');q.className='question-text-card';q.textContent=text;round.append(q);const answer=document.createElement('div');answer.className='qk-markdown';round.append(answer);document.body.append(round);const response=await fetch('https://chat2.qianwen.com/api/v2/chat',{method:'POST',body:JSON.stringify({session:'${id}',text})});const body=await response.text();const packet=JSON.parse(body.split('data:')[1]);answer.textContent=packet.data.messages[0].content;answer.classList.add('qk-markdown-complete');render('');send.setAttribute('aria-label','发送消息');};
</script>`;
try {
  if (headless) {
    browser = await chromium.launch({
      executablePath: findBrowsers()[0].path,
      headless: true,
    });
    context = await browser.newContext();
    await context.newPage();
  } else context = await launchManagedBrowser(profile, undefined, false);
  await context.route("**/*", async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    if (url.origin === "https://www.qianwen.com") {
      navigations++;
      const id = url.pathname === "/" ? "B" : url.pathname.split("/").pop();
      return route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: html(id),
      });
    }
    if (
      url.origin === "https://chat2.qianwen.com" &&
      request.method() === "POST"
    ) {
      const task = JSON.parse(request.postData());
      posts.push(task);
      records[task.session].push(task.text);
      return route.fulfill({
        contentType: "text/event-stream; charset=utf-8",
        headers: { "access-control-allow-origin": "https://www.qianwen.com" },
        body:
          "data:" +
          JSON.stringify({
            error_code: 0,
            communication: { sessionid: task.session, resid: 0 },
            data: {
              messages: [
                {
                  mime_type: "multi_load/iframe",
                  content: task.session + ":" + records[task.session].length,
                  status: "complete",
                },
              ],
            },
          }) +
          "\n\n",
      });
    }
    return route.abort();
  });
  const provider = new Qianwen(profile, () => {});
  provider.context = context;
  provider.page = context.pages()[0];
  if (headless)
    provider.open = async () => {
      assert.equal(provider.context, context);
      assert.ok(context.browser().isConnected());
      provider.page.setDefaultTimeout(15000);
    };
  const run = async (remoteConversationId, text) => {
    const events = [];
    await provider.generate(
      {
        requestId: crypto.randomUUID(),
        remoteConversationId,
        text,
        thinking: true,
      },
      (event) => events.push(event),
    );
    if (events.at(-1)?.kind === "error")
      console.log("Switch fixture diagnostics", {
        remoteConversationId,
        posts: posts.length,
        path: new URL(provider.page.url()).pathname,
        error: events.at(-1).detail,
      });
    return events;
  };
  let events = await run(undefined, "new B");
  assert.equal(events.at(-1).kind, "completed", events.at(-1).detail);
  assert.equal(events.at(-1).remoteConversationId, "B");
  const sameNav = navigations;
  events = await run("B", "continue B");
  assert.equal(events.at(-1).kind, "completed", events.at(-1).detail);
  assert.equal(navigations, sameNav);
  events = await run("A", "continue historical A");
  assert.equal(events.at(-1).kind, "completed", events.at(-1).detail);
  const historyInputMs =
    events.find((e) => e.kind === "progress" && e.phase === "submitting")
      .elapsedMs -
    events.find((e) => e.kind === "progress" && e.phase === "input").elapsedMs;
  assert.ok(
    historyInputMs < 1500,
    `Qianwen history restoration waited ${historyInputMs}ms`,
  );
  console.log(
    JSON.stringify({ kind: "qianwen", historyInputRecoveryMs: historyInputMs }),
  );
  assert.equal(events.at(-1).remoteConversationId, "A");
  assert.equal(await provider.page.evaluate(() => window.resetCount), 1);
  assert.ok(events.some((e) => e.kind === "submitted"));
  assert.equal(records.A.length, 2);
  events = await run("B", "return to B");
  assert.equal(events.at(-1).kind, "completed", events.at(-1).detail);
  assert.deepEqual(
    posts.map((p) => p.session),
    ["B", "B", "A", "B"],
  );
  assert.deepEqual(records.B, ["new B", "continue B", "return to B"]);
  events = await run("C", "cannot submit");
  assert.equal(events.at(-1).kind, "error");
  assert.equal(events.at(-1).status, "not_sent");
  assert.match(events.at(-1).detail, /未发送/);
  assert.equal(posts.length, 4);
  assert.ok(!events.some((e) => e.kind === "submitted"));
  console.log(
    "QIANWEN_SWITCH_OK: new/current/history/back navigation, delayed Slate reset recovery, one POST per turn, preserved session context and accurate not-sent state. No provider requests.",
  );
} finally {
  await context?.close();
  await browser?.close();
  assert.equal(dirname(resolve(profile)), resolve(tmpdir()));
  await rm(profile, { recursive: true, force: true });
}
