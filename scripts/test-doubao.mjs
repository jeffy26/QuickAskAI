// Exercise the real adapter against a headless fixture. All requests are
// fulfilled locally or aborted; no provider account, upload or chat is used.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join, dirname, resolve } from "node:path";
import { tmpdir } from "node:os";
import { findBrowsers } from "../engine/browser.mjs";
import { Doubao } from "../engine/doubao.mjs";
import { waitDoubaoAttachments } from "../engine/doubao-attachments.mjs";

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j5XkAAAAASUVORK5CYII=",
  "base64",
);
const dir = await mkdtemp(join(tmpdir(), "quickask-doubao-"));
const browser = await chromium.launch({
  executablePath: findBrowsers()[0].path,
  headless: true,
});
const context = await browser.newContext();
const posts = [],
  uploads = [],
  records = { A: ["original A"], B: [], C: ["original C"] };
let mode = "normal",
  chooserOnly = false,
  richEditor = false,
  modernAttachments = false,
  loggedIn = true,
  uploadFailed = false,
  lateOffer = false,
  navigations = 0,
  provider;
const frame = (name, data) => `event:${name}\ndata:${JSON.stringify(data)}\n\n`;
const body = (id) =>
  frame("SSE_ACK", { ack_client_meta: { conversation_id: id } }) +
  frame("STREAM_CHUNK", {
    content: { content_block: [{ block_id: "thinking", block_type: 10040 }] },
  }) +
  frame("CHUNK_DELTA", { text: "先分析问题，再检查上下文。" }) +
  frame("STREAM_CHUNK", {
    content: {
      content_block: [
        { block_id: "thinking", block_type: 10040, is_finish: true },
        {
          block_id: "answer",
          block_type: 10000,
          content: { text_block: { text: "" } },
        },
      ],
    },
  }) +
  frame("CHUNK_DELTA", { text: `回答 ${id}:${records[id]?.length || 1}` }) +
  frame("SSE_REPLY_END", {});
const html = (
  id,
  offerAfterReply,
) => `<!doctype html><meta charset="utf-8"><style>textarea{width:400px;height:36px}[contenteditable=true]{min-height:36px;min-width:400px}#draft{min-height:24px}[hidden]{display:none!important}img{width:28px;height:28px}[data-testid="attachment-delete-btn"]{visibility:hidden;width:18px;height:18px}[data-kind=image]:hover [data-testid="attachment-delete-btn"]{visibility:visible}[data-slot="dialog-overlay"]{position:fixed;inset:0;z-index:10;background:#0003}[role="dialog"]{position:fixed;top:220px;left:150px;z-index:11;background:white;padding:24px}</style>
${loggedIn ? '<button data-testid="chat_header_avatar_button">账号</button>' : '<button data-testid="to_login_button">登录</button>'}
<main id="messages"><div data-message-id="old-user" class="inner-item-test"><div class="bg-g-send-msg-bubble"><div data-testid="message_text_content">重复问题</div></div></div><div data-message-id="old-answer" class="inner-item-test"><div class="flow-markdown-body">OLD STALE ANSWER</div><div data-testid="control_bar_action_list"><button>复制</button></div></div></main>
<section data-testid="chat_input">${richEditor ? '<div contenteditable="true"><div id="cards" contenteditable="false"></div><p id="draft"><br></p></div>' : '<div id="cards"></div><textarea data-testid="chat_input_input"></textarea>'}<button data-testid="chat_input_send_button" disabled>发送</button><button data-testid="chat_input_local_break_button" hidden>停止</button><button data-testid="chat_input_action_model" data-disabled="false">快速</button>${chooserOnly ? '<button data-testid="upload_file_button">+</button>' : '<input type="file" multiple accept="image/*">'}</section>
<script>
const editor=document.querySelector('textarea,[contenteditable="true"]'),send=document.querySelector('[data-testid="chat_input_send_button"]'),stop=document.querySelector('[data-testid="chat_input_local_break_button"]'),cards=document.querySelector('#cards');let seq=0,restore=false;
window.uploading=0;window.removed=0;window.resetCount=0;window.choosers=0;
window.erasedImages=0;
window.offerDismissals=0;window.otherDismissals=0;
window.openDialog=(isOffer)=>{
  const backdrop=document.createElement('div');backdrop.dataset.slot='dialog-overlay';
  const dialog=document.createElement('div');dialog.dataset.slot='dialog-content';dialog.setAttribute('role','dialog');
  dialog.innerHTML=isOffer?'<button data-testid="desktop_download_guide_popup_btn">下载电脑版</button><button>下次提醒我</button>':'<p>请确认当前提示</p>';
  const close=document.createElement('button');close.setAttribute('aria-label','关闭');close.textContent='×';
  close.onclick=()=>{if(isOffer)window.offerDismissals++;else window.otherDismissals++;dialog.remove();backdrop.remove();};
  dialog.append(close);document.body.append(backdrop,dialog);
};
if(${richEditor}){
 Object.defineProperty(editor,'value',{get(){return document.querySelector('#draft')?.textContent||'';},set(text){let draft=document.querySelector('#draft');if(!draft){draft=document.createElement('p');draft.id='draft';editor.append(draft);}draft.textContent=text;}});
 editor.addEventListener('keydown',event=>{if(event.key==='Backspace'&&cards.children.length){window.erasedImages+=cards.children.length;cards.replaceChildren();}});
 editor.addEventListener('input',()=>{const clone=editor.cloneNode(true);clone.querySelector('#cards')?.remove();const text=clone.textContent;editor.replaceChildren(cards);const p=document.createElement('p');p.id='draft';p.textContent=text;editor.append(p);const range=document.createRange();range.selectNodeContents(p);range.collapse(false);getSelection().removeAllRanges();getSelection().addRange(range);});
}

function update(){send.disabled=(!editor.value.trim()&&!cards.children.length)||${id === "C"};}
editor.oninput=()=>{update();if(editor.value&&!restore&&${id === "A"}){restore=true;setTimeout(()=>{editor.value='';window.resetCount++;update();},150);}};
const model=document.querySelector('[data-testid="chat_input_action_model"]');model.onclick=()=>{const menu=document.createElement('div');menu.setAttribute('role','menu');for(const text of ['快速','专家']){const option=document.createElement('button');option.setAttribute('role','menuitem');option.setAttribute('data-disabled','false');option.textContent=text;option.onclick=()=>{model.textContent=text;menu.remove();};menu.append(option);}document.body.append(menu);};
function card(name){
  const wrap=document.createElement('div');
  let remove;
  if(${modernAttachments}){
    cards.dataset.testid='attachment_area';
    wrap.innerHTML='<div role="button" data-testid="attachment-image-card" data-kind="image"><div data-testid="mdbox_image"><img aria-hidden="true" src="https://images.invalid/placeholder"><img data-preview></div><div role="progressbar">上传中</div><svg role="button" data-testid="attachment-delete-btn" aria-label="Remove"><rect width="18" height="18"></rect></svg></div>';
    wrap.firstChild.setAttribute('aria-label',name);
    remove=wrap.querySelector('[data-testid="attachment-delete-btn"]');
  }else{
    wrap.innerHTML='<button data-testid="attachment_file_item" data-kind="image"><img data-preview src="https://images.invalid/preview"><span class="file-overlay-test">上传中</span></button><button data-testid="message_nested_content_file_delete">删除</button>';
    wrap.firstChild.title=name;
    remove=wrap.lastChild;
  }
  remove.onclick=()=>{window.removed++;wrap.remove();update();};
  cards.append(wrap);update();return wrap.firstChild;
}
function progress(card){return card.querySelector('[role="progressbar"],.file-overlay-test');}
function finish(card,src){progress(card).remove();card.querySelector('[data-preview]').src=src;}
window.stale=()=>finish(card('旧图片.png'),'https://images.invalid/stale');
const upload=async e=>{await Promise.all([...e.target.files].map(async file=>{const c=card(file.name);window.uploading++;const res=await fetch('https://upload.invalid/file?name='+encodeURIComponent(file.name),{method:'POST',body:file});window.uploading--;if(!c.isConnected)return;if(res.ok){finish(c,${modernAttachments}?URL.createObjectURL(file):'https://images.invalid/'+encodeURIComponent(file.name));}else{const indicator=progress(c);indicator.className='retry-test';indicator.textContent='上传失败';}update();}));};
const fileInput=document.querySelector('input[type=file]');if(fileInput)fileInput.onchange=upload;
const uploadButton=document.querySelector('[data-testid="upload_file_button"]');if(uploadButton)uploadButton.onclick=()=>{const menu=document.createElement('div');menu.setAttribute('role','menu');const item=document.createElement('button');item.setAttribute('role','menuitem');item.textContent='上传本地文件';item.onclick=()=>{const input=document.createElement('input');input.type='file';input.hidden=true;input.onchange=async e=>{window.choosers++;await upload(e);input.remove();menu.remove();};document.querySelector('[data-testid="chat_input"]').append(input);input.click();};menu.append(item);document.body.append(menu);};
stop.onclick=()=>{window.stopped=true;stop.hidden=true;send.hidden=false;};
send.onclick=async()=>{const text=editor.value,images=[...cards.querySelectorAll('[data-kind="image"]')].map(c=>({name:c.title||c.getAttribute('aria-label'),src:c.querySelector('[data-preview]').src}));if(window.uploading)throw Error('sent before upload completion');history.replaceState(null,'','/chat/${mode === "early-navigation" ? "local_1234567890123456" : id}');const u=document.createElement('div');u.className='inner-item-test';u.dataset.messageId='user-'+(++seq);u.innerHTML='<div class="bg-g-send-msg-bubble"><div data-testid="message_text_content"></div></div>';u.querySelector('[data-testid="message_text_content"]').textContent=text;for(const img of images){const box=document.createElement('div');box.dataset.testid='message_image_content';const node=document.createElement('img');node.src=img.src;box.append(node);u.append(box);}document.querySelector('#messages').append(u);const a=document.createElement('div');a.className='inner-item-test';a.dataset.messageId='answer-'+seq;a.innerHTML='<div class="thinking-content"><div class="flow-markdown-body"></div></div><div class="flow-markdown-body answer"></div>';document.querySelector('#messages').append(a);stop.hidden=false;send.hidden=true;const response=await fetch('https://www.doubao.com/chat/completion',{method:'POST',body:JSON.stringify({text,images,session:'${id}',uploading:window.uploading,model:model.textContent})});await response.text();if(!response.ok)return;const thinking=a.querySelector('.thinking-content .flow-markdown-body');thinking.textContent='先分析';window.firstRenderedAt=Date.now();await new Promise(r=>setTimeout(r,350));thinking.textContent='先分析，再检查上下文';await new Promise(r=>setTimeout(r,350));a.querySelector('.answer').innerHTML='<p>**本轮** '+${JSON.stringify(id)}+' 的回答</p><pre><code class="language-js">const x = 1;</code></pre>';const actions=document.createElement('div');actions.dataset.testid='control_bar_action_list';actions.innerHTML='<button>复制</button>';a.append(actions);cards.replaceChildren();editor.value='';update();stop.hidden=true;send.hidden=false;if(${offerAfterReply}&&seq===1)window.openDialog(true);};
</script>`;
try {
  await context.route("**/*", async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    if (request.method() === "GET" && url.origin === "https://www.doubao.com") {
      navigations++;
      if (url.searchParams.has("resumed")) {
        if (mode === "normal")
          return route.fulfill({ contentType: "text/html", body: "<main></main>" });
        return route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: `<main>
            <div data-message-id="user-new"><div data-testid="message_text_content">你好</div></div>
            <div data-message-id="reply-new"><div class="flow-markdown-body">跳转后的回答</div>
            <div data-testid="control_bar_action_list"></div></div>
          </main><button data-testid="chat_input_send_button">发送</button>`,
        });
      }
      const id =
        url.pathname.startsWith("/chat/new-thread/") ||
        url.pathname === "/chat/"
          ? "B"
          : url.pathname.split("/").filter(Boolean).at(-1);
      return route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: html(id, url.pathname.startsWith("/chat/new-thread/")),
      });
    }
    if (url.origin === "https://images.invalid")
      return route.fulfill({ contentType: "image/png", body: png });
    if (url.origin === "https://upload.invalid") {
      uploads.push(url.searchParams.get("name"));
      await new Promise((r) => setTimeout(r, 650));
      return route.fulfill({
        status: uploadFailed ? 500 : 200,
        headers: { "access-control-allow-origin": "*" },
        body: "uploaded",
      });
    }
    if (
      url.origin === "https://www.doubao.com" &&
      url.pathname === "/chat/completion" &&
      request.method() === "POST"
    ) {
      const data = JSON.parse(request.postData());
      posts.push(data);
      records[data.session].push(data.text);
      if (mode === "early-navigation") {
        // No response headers reach the original tab before the redirect.
        await page.evaluate(() => {
          setTimeout(() => location.replace("/chat/B?resumed=1"), 120);
        });
        await page.waitForURL("**/chat/B?resumed=1");
        return route.abort();
      }
      if (mode === "cancel") await new Promise((r) => setTimeout(r, 1300));
      return route.fulfill({
        status: mode === "denied" ? 429 : 200,
        contentType: "text/event-stream; charset=utf-8",
        body: body(mode === "wrong-session" ? "WRONG" : data.session),
      });
    }
    return route.abort();
  });
  const page = await context.newPage(),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const realSession = context.newCDPSession.bind(context);
  context.newCDPSession = async (page) => {
    if (lateOffer) {
      lateOffer = false;
      await page.evaluate(() => window.openDialog(true));
    }
    const session = await realSession(page),
      send = session.send.bind(session);
    session.send = (method, params) =>
      mode === "missing-body" &&
      ["Network.streamResourceContent", "Network.getResponseBody"].includes(
        method,
      )
        ? Promise.reject(new Error("No resource with given identifier found"))
        : send(method, params);
    return session;
  };
  const connections = [];
  provider = new Doubao(dir, (event) => connections.push(event.status));
  provider.context = context;
  provider.page = page;
  provider.open = async () => {
    assert.equal(provider.context, context);
    assert.ok(context.browser().isConnected());
    page.setDefaultTimeout(3000);
  };
  const images = [];
  for (let i = 0; i < 2; i++) {
    const path = join(dir, i + ".png");
    await writeFile(path, png);
    images.push({
      id: String(i),
      name: `图片${i}.png`,
      mime: "image/png",
      path,
    });
  }
  const run = async (
    remoteConversationId,
    text,
    attachments = [],
    thinking = true,
  ) => {
    const events = [];
    await provider.generate(
      {
        remoteConversationId,
        text,
        attachments,
        thinking,
        requestId: crypto.randomUUID(),
      },
      (e) => events.push({ ...e, observedAt: Date.now() }),
    );
    return events;
  };
  let events = await run(undefined, "新对话");
  assert.equal(events.at(-1).kind, "completed", JSON.stringify(events));
  assert.equal(events.at(-1).remoteConversationId, "B");
  assert.equal(posts[0].model, "专家");
  assert.ok(events.find((e) => e.kind === "delta").reasoning);
  const live = events.filter((e) => e.kind === "delta");
  const firstAnswer = live.findIndex((e) => e.content);
  assert.ok(firstAnswer >= 0);
  assert.ok(
    live.slice(firstAnswer).every((e) => e.content),
    "Delayed website rendering must not erase a streamed answer",
  );
  const nav = navigations;
  await page.getByTestId("desktop_download_guide_popup_btn").waitFor();
  events = await run("B", "继续 B");
  assert.equal(events.at(-1).kind, "completed", JSON.stringify(events.at(-1)));
  assert.equal(navigations, nav);
  assert.equal(await page.evaluate(() => window.offerDismissals), 1);
  assert.deepEqual(
    posts.map((post) => post.text),
    ["新对话", "继续 B"],
  );
  lateOffer = true;
  events = await run("B", "推广出现时切换后的续聊", [], false);
  assert.equal(events.at(-1).kind, "completed", JSON.stringify(events.at(-1)));
  assert.equal(await page.evaluate(() => window.offerDismissals), 2);
  assert.equal(posts.at(-1).model, "快速");
  assert.equal(posts.length, 3);
  await page.evaluate(() => window.openDialog(false));
  events = await run("B", "未知弹窗挡住时保留草稿", [], false);
  assert.equal(events.at(-1).status, "not_sent");
  assert.ok(events.at(-1).pageIssue?.image?.startsWith("/9j/"));
  assert.equal(connections.at(-1), "page_error");
  assert.equal(await page.evaluate(() => window.otherDismissals), 0);
  assert.equal(posts.length, 3);
  await page.evaluate(() => {
    const dialog = document.querySelector('[role="dialog"]');
    dialog.querySelector("p").textContent = "下载电脑版 使用完整功能 下次提醒我";
  });
  await provider.ensureEditor();
  assert.equal(await page.evaluate(() => window.otherDismissals), 1);
  assert.equal(posts.length, 3);
  await page.evaluate(() => {
    window.openDialog(true);
    document.querySelector('[role="dialog"]').prepend("请先登录验证");
  });
  await assert.rejects(provider.ensureEditor(), /弹窗/);
  assert.equal(await page.evaluate(() => window.offerDismissals), 2);
  await page.evaluate(() => {
    const dialog = document.querySelector('[role="dialog"]');
    dialog.firstChild.remove();
    dialog.querySelector('[aria-label="关闭"]').remove();
    dialog.querySelector("button:last-child").onclick = () => {
      document.querySelector('[data-slot="dialog-overlay"]').remove();
      dialog.remove();
    };
  });
  await provider.ensureEditor();
  assert.equal(posts.length, 3);
  await context.setOffline(true);
  events = await run("B", "断网时不能使用旧的登录检测结果", [], false);
  assert.equal(events.at(-1).status, "not_sent");
  assert.equal(connections.at(-1), "network_error");
  assert.equal(posts.length, 3);
  await context.setOffline(false);
  console.log(
    "Doubao promotion regression passed: same-conversation follow-up, late promotion, one POST per turn, unknown dialog left intact.",
  );
  events = await run("A", "继续历史 A");
  const historyInputMs =
    events.find((e) => e.kind === "progress" && e.phase === "submitting")
      .elapsedMs -
    events.find((e) => e.kind === "progress" && e.phase === "input").elapsedMs;
  assert.ok(
    historyInputMs < 1500,
    `Doubao history restoration waited ${historyInputMs}ms`,
  );
  console.log(
    JSON.stringify({ kind: "doubao", historyInputRecoveryMs: historyInputMs }),
  );
  assert.equal(events.at(-1).kind, "completed", JSON.stringify(events.at(-1)));
  assert.equal(await page.evaluate(() => window.resetCount), 1);
  assert.equal(posts.at(-1).session, "A");
  richEditor = true;
  events = await run("B", "带图片继续", images);
  assert.equal(events.at(-1).kind, "completed", JSON.stringify(events.at(-1)));
  assert.equal(posts.at(-1).images.length, 2);
  assert.equal(posts.at(-1).uploading, 0);
  assert.equal(await page.evaluate(() => window.erasedImages), 0);
  assert.deepEqual(
    uploads,
    images.map((i) => i.name),
  );

  // Match a fresh same-question user round, not an earlier identical question.
  mode = "missing-body";
  events = await run("B", "重复问题");
  assert.equal(events.at(-1).kind, "completed", JSON.stringify(events.at(-1)));
  const deltas = events.filter((e) => e.kind === "delta");
  assert.ok(deltas.filter((e) => !e.content && e.reasoning).length >= 2);
  const firstThought = deltas.find((e) => e.reasoning);
  const renderedAt = await page.evaluate(() => window.firstRenderedAt);
  const lag = firstThought.observedAt - renderedAt;
  assert.ok(lag >= 0 && lag < 500, `Doubao DOM fallback lag: ${lag}ms`);
  console.log(JSON.stringify({ kind: "doubao", domFallbackLagMs: lag }));
  assert.match(deltas.at(-1).content, /本轮/);
  assert.match(deltas.at(-1).content, /```js/);
  assert.doesNotMatch(deltas.at(-1).content, /OLD STALE/);
  events = await run("A", "", images);
  assert.equal(events.at(-1).kind, "completed", JSON.stringify(events.at(-1)));
  assert.equal(posts.at(-1).images.length, 2);
  assert.equal(posts.at(-1).text, "");
  chooserOnly = true;
  await page.goto("https://www.doubao.com/chat/A");
  events = await run("A", "临时单文件选择器", images);
  assert.equal(events.at(-1).kind, "completed", JSON.stringify(events.at(-1)));
  assert.equal(await page.evaluate(() => window.choosers), 2);
  assert.equal(posts.at(-1).images.length, 2);
  await page.evaluate(() => window.stale());
  events = await run("A", "移除旧附件");
  assert.equal(events.at(-1).kind, "completed", JSON.stringify(events.at(-1)));
  assert.deepEqual(posts.at(-1).images, []);
  assert.equal(await page.evaluate(() => window.removed), 1);
  const beforeLegacyFailure = posts.length;
  uploadFailed = true;
  events = await run("A", "上传失败不发送", [images[0]]);
  assert.equal(events.at(-1).status, "not_sent");
  assert.match(events.at(-1).detail, /上传失败/);
  assert.equal(posts.length, beforeLegacyFailure);
  uploadFailed = false;

  chooserOnly = false;
  richEditor = false;
  modernAttachments = true;
  await page.goto("https://www.doubao.com/chat/A");
  await page.evaluate(() => window.stale());
  await waitDoubaoAttachments(page, [{ name: "旧图片.png" }], {
    timeout: 1500,
  });
  const currentCard = page.getByTestId("attachment-image-card");
  await currentCard.evaluate((card) => {
    card.dataset.testid = "updated-attachment-card";
    card.querySelector("[data-preview]").removeAttribute("src");
  });
  await assert.rejects(
    () =>
      waitDoubaoAttachments(page, [{ name: "旧图片.png" }], { timeout: 200 }),
    /图片尚未上传完成/,
  );
  await page.getByTestId("updated-attachment-card").evaluate((card) => {
    card.querySelector("[data-preview]").src = "https://images.invalid/stale";
  });
  await assert.rejects(
    () => waitDoubaoAttachments(page, [images[0]], { timeout: 200 }),
    /附件与待发送图片不一致/,
  );
  events = await run("A", "", [images[0]], false);
  assert.equal(events.at(-1).kind, "completed", JSON.stringify(events.at(-1)));
  assert.equal(posts.at(-1).text, "");
  assert.deepEqual(
    posts.at(-1).images.map((image) => image.name),
    [images[0].name],
  );
  assert.equal(await page.evaluate(() => window.removed), 1);
  events = await run("A", "带两张图续聊", images);
  assert.equal(events.at(-1).kind, "completed", JSON.stringify(events.at(-1)));
  assert.deepEqual(
    posts.at(-1).images.map((image) => image.name),
    images.map((image) => image.name),
  );
  assert.equal(posts.at(-1).session, "A");
  assert.equal(posts.length, beforeLegacyFailure + 2);
  mode = "early-navigation";
  const priorPosts = posts.length;
  const timeout = setTimeout(() => provider.cancel(), 10000);
  try {
    events = await run(undefined, "你好");
  } finally {
    clearTimeout(timeout);
  }
  assert.equal(posts.length, priorPosts + 1);
  assert.deepEqual(
    events
      .filter((e) => e.kind === "remote")
      .map((e) => e.remoteConversationId),
    ["B"],
  );
  assert.equal(events.at(-1).kind, "completed", JSON.stringify(events.at(-1)));
  assert.equal(
    events.filter((e) => e.kind === "delta").at(-1).content,
    "跳转后的回答",
  );

  // Destroy a real execution context during the first post-send read. No
  // second send is allowed, even if a different chat shows the same question.
  const evaluate = page.evaluate.bind(page);
  for (const [destination, transport] of [
    ["B", "normal"],
    ["B", "missing-body"],
    ["A", "missing-body"],
  ]) {
    mode = transport;
    const count = posts.length;
    let navigated = false;
    page.evaluate = async (fn, arg) => {
      if (!navigated && arg?.question === "你好") {
        navigated = true;
        await page.waitForFunction(() => window.firstRenderedAt);
        return evaluate(
          (target) => {
            location.replace(target);
            return new Promise(() => {});
          },
          "/chat/" + destination + "?resumed=1",
        );
      }
      return evaluate(fn, arg);
    };
    try {
      events = await run(undefined, "你好");
    } finally {
      page.evaluate = evaluate;
    }
    assert.ok(navigated);
    assert.equal(posts.length, count + 1);
    assert.equal(events.filter((e) => e.kind === "submitted").length, 1);
    assert.equal(
      events.find((e) => e.kind === "remote")?.remoteConversationId,
      "B",
    );
    if (destination === "B") {
      assert.equal(
        events.at(-1).kind,
        "completed",
        JSON.stringify(events.at(-1)),
      );
      assert.equal(events.at(-1).remoteConversationId, "B");
      const reply = events.filter((e) => e.kind === "delta").at(-1).content;
      if (mode === "normal") assert.match(reply, /^回答 B:/);
      else assert.equal(reply, "跳转后的回答");
    } else {
      assert.equal(events.at(-1).status, "uncertain");
      assert.match(events.at(-1).detail, /会话/);
      assert.ok(
        !events.some((e) => e.remoteConversationId === "A" || e.content),
      );
    }
  }
  console.log(
    "DOUBAO_NAVIGATION_OK: temporary ID, early redirect, surviving stream, recovered DOM, unrelated chat and one POST per turn.",
  );
  mode = "normal";
  const before = posts.length;
  uploadFailed = true;
  events = await run("A", "新版附件上传失败", [images[0]]);
  assert.equal(events.at(-1).status, "not_sent");
  assert.match(events.at(-1).detail, /上传失败/);
  assert.equal(posts.length, before);
  uploadFailed = false;
  events = await run("C", "发送按钮未启用");
  assert.equal(events.at(-1).status, "not_sent");
  assert.equal(posts.length, before);
  loggedIn = false;
  events = await run(undefined, "未登录不发送");
  assert.equal(events.at(-1).status, "not_sent");
  assert.equal(connections.at(-1), "needs_login");
  assert.equal(posts.length, before);
  loggedIn = true;
  mode = "cancel";
  const cancelled = [];
  const task = provider.generate(
    {
      text: "取消生成",
      remoteConversationId: "A",
      attachments: [],
      thinking: true,
    },
    (e) => cancelled.push(e),
  );
  await page.waitForFunction(
    () =>
      document.querySelector('[data-testid="chat_input_local_break_button"]')
        ?.hidden === false,
    undefined,
    { timeout: 12000 },
  );
  await provider.cancel();
  await task;
  assert.equal(cancelled.at(-1).kind, "interrupted");
  await page.waitForTimeout(1800);
  mode = "wrong-session";
  events = await run("A", "错误会话标识");
  assert.equal(events.at(-1).status, "uncertain");
  assert.equal(events.at(-1).pageIssue, undefined);
  assert.ok(!events.some((e) => e.remoteConversationId === "WRONG"));
  assert.ok(!events.some((e) => e.kind === "delta" && e.content));
  mode = "denied";
  events = await run("A", "服务限制");
  assert.equal(events.at(-1).kind, "error");
  assert.equal(events.at(-1).status, "uncertain");
  assert.ok(provider.blocked);
  assert.ok(!events.some((e) => e.kind === "completed"));
  assert.deepEqual(errors, []);
  assert.equal(
    posts.length,
    before + 3,
    "Each submitted turn must produce exactly one POST",
  );
  console.log(
    "DOUBAO_OK: new/current/history/back, thinking mode, SSE reasoning/text, delayed input reset, multi-image/image-only, upload gating/failure, stale attachments, strict DOM recovery, login failure, disabled submit, stop, wrong-session protection and HTTP limits. No desktop window or provider send.",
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
