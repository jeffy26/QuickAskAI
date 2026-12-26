// Isolated fixture: every upload and chat URL is fulfilled locally.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join, dirname, resolve } from "node:path";
import { tmpdir } from "node:os";
import { Qianwen } from "../engine/qianwen.mjs";
import { TaskRunner } from "../engine/task-runner.mjs";
import { findBrowsers } from "../engine/browser.mjs";
import {
  uploadQianwenImages,
  qianwenAttachmentState,
} from "../engine/qianwen-attachments.mjs";
import { readQianwenRound, qianwenRoundIds } from "../engine/qianwen-page.mjs";

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j5XkAAAAASUVORK5CYII=",
  "base64",
);
const dir = await mkdtemp(join(tmpdir(), "quickask-images-"));
const managed = process.argv.includes("--managed");
const provider = new Qianwen(dir, () => {});
let browser, context;
let failed = false,
  slow = false,
  multiple = true,
  bodyMissing = false;
const posts = [],
  uploads = [];
const html = () => `<!doctype html><meta charset="utf-8">
<style>[role=textbox]{min-height:32px}.imageBoxWrapper-test{display:inline-block;width:60px;height:64px}.closeIcon-test{display:block;width:20px;height:20px}img{width:30px;height:30px}</style>
<div class="chat-round" data-chat="old"><div class="question-text-card"></div><img src="https://images.invalid/old"><div class="qk-markdown qk-markdown-complete">OLD ANSWER</div></div>
<section data-qw-chat-input-position="session"><div id="cards"></div><div role="textbox" contenteditable="true" data-slate-editor="true"></div><button aria-label="添加附件">+</button><button aria-label="发送消息" disabled>发送</button><button id="mode" aria-label="思考研究">思考研究</button></section>
<script>
const editor=document.querySelector('[role=textbox]'),send=document.querySelector('[aria-label="发送消息"]'),cards=document.querySelector('#cards');let seq=0;
window.uploading=0;window.uploaded=0;window.removed=0;window.choosers=0;
const mode=document.querySelector('#mode');
const toggle = location.pathname === '/chat/A';
if (toggle) mode.setAttribute('aria-pressed','false');
function setMode(name){
  if(toggle) mode.setAttribute('aria-pressed',String(name==='思考研究'));
  else {mode.setAttribute('aria-label',name);mode.textContent=name;}
}
function currentMode(){
  return toggle && mode.getAttribute('aria-pressed')==='false' ? '快速' : mode.textContent;
}
mode.onclick=()=>{
  if(toggle){
    if(!window.freezeMode)setMode(currentMode()==='快速'?'思考研究':'快速');
    return;
  }
  const menu=document.createElement('div');menu.setAttribute('role','menu');
  for(const name of ['快速','思考研究']){
    const option=document.createElement('button');
    option.setAttribute('role','menuitemcheckbox');
    option.setAttribute('aria-checked',String(mode.textContent===name));
    option.textContent=name;option.onclick=()=>{setMode(name);menu.remove();};menu.append(option);
  }
  document.body.append(menu);
};
// An attachment can reset the website mode after it was first selected.
cards.addEventListener('upload-finished',()=>setMode('快速'));
function readText(){const clone=editor.cloneNode(true);clone.querySelectorAll('[data-slate-placeholder]').forEach(e=>e.remove());return clone.textContent.replace(/\\ufeff/g,'');}
function render(text){editor.replaceChildren();const p=document.createElement('p');p.dataset.slateNode='element';const leaf=document.createElement('span');if(text){leaf.dataset.slateString='true';leaf.textContent=text;}else{leaf.dataset.slateZeroWidth='n';leaf.textContent=String.fromCharCode(65279);leaf.append(document.createElement('br'));}p.append(leaf);if(!text){const placeholder=document.createElement('span');placeholder.dataset.slatePlaceholder='true';placeholder.textContent='向千问提问';placeholder.style.pointerEvents='none';p.append(placeholder);}editor.append(p);const range=document.createRange();range.setStart(leaf.firstChild,leaf.firstChild.textContent.length);range.collapse(true);getSelection().removeAllRanges();getSelection().addRange(range);}
function update(){send.disabled=!readText().trim()&&!cards.children.length;}
render('');editor.oninput=()=>{const text=readText();render(text);update();};
window.stale=()=>{const card=document.createElement('div');card.className='imageBoxWrapper-test';card.innerHTML='<div data-component="ImageBox"><img alt="avatar" src="https://images.invalid/stale"></div><span class="closeIcon-test">x</span>';card.querySelector('span').onclick=()=>{window.removed++;card.remove();update();};cards.append(card);update();};
document.querySelector('[aria-label="添加附件"]').onclick=()=>{const menu=document.createElement('div');menu.setAttribute('role','menu');const item=document.createElement('button');item.setAttribute('role','menuitem');item.textContent='上传图片';menu.append(item);document.body.append(menu);item.onclick=()=>{const input=document.createElement('input');input.type='file';input.accept='image/*';input.multiple=${multiple};input.hidden=true;document.body.append(input);input.onchange=async()=>{window.choosers++;const files=[...input.files];input.remove();menu.remove();await Promise.all(files.map(async file=>{const card=document.createElement('div');card.className='imageBoxWrapper-test';card.innerHTML='<div data-component="ImageBox"><span class="loadingIcon-test">等待</span></div><span class="closeIcon-test">x</span>';const box=card.firstChild;let active=true;card.lastChild.onclick=()=>{active=false;window.removed++;card.remove();update();};cards.append(card);update();window.uploading++;const response=await fetch('https://upload.invalid/image?name='+encodeURIComponent(file.name),{method:'POST',body:file});window.uploading--;if(!active)return;if(!response.ok){box.setAttribute('aria-label','图片上传失败');box.textContent='上传失败';}else{window.uploaded++;box.replaceChildren();const img=document.createElement('img');img.alt='avatar';img.src='https://images.invalid/'+file.name+'?record='+window.uploaded;box.append(img);cards.dispatchEvent(new Event('upload-finished'));}update();}));};input.click();};};
send.onclick=async()=>{
  const text=readText(),images=[...cards.querySelectorAll('[data-component="ImageBox"] img')].map(i=>i.src),model=currentMode();
  if(window.uploading)throw Error('submitted before upload complete');
  const id=location.pathname.split('/').pop()||'B';
  history.replaceState(null,'','/chat/'+id);
  const round=document.createElement('div');round.className='chat-round';round.dataset.chat='new-'+(++seq);
  const q=document.createElement('div');q.className='question-text-card';q.textContent=text;round.append(q);
  for(const src of images){const img=document.createElement('img');img.src=src;round.append(img);}
  const answer=document.createElement('div');answer.className='qk-markdown';round.append(answer);document.body.append(round);
  send.setAttribute('aria-label','停止生成');
  const response=await fetch('https://chat2.qianwen.com/api/v2/chat',{method:'POST',body:JSON.stringify({text,images,session:id,uploading:window.uploading,model})});
  await response.text();
  if(window.verifyAfterPost){
    answer.className='answer-common-card answer-receiving-card';
    setTimeout(()=>{
      const frame=document.createElement('iframe');
      frame.id='baxia-dialog-content';
      frame.style.cssText='position:fixed;inset:10px;background:white;width:420px;height:320px';
      frame.srcdoc='<p>安全验证</p>';
      document.body.append(frame);
    },250);
    return;
  }
  answer.textContent='IMAGE ANSWER '+images.length;answer.classList.add('qk-markdown-complete');cards.replaceChildren();render('');send.setAttribute('aria-label','发送消息');update();
  if(model==='思考研究'&&text==='看看这两张图片')setTimeout(()=>{
    const thought=document.createElement('div');thought.className='overflow-hidden thinkingContent-u_jpDq';thought.style.height='0px';thought.innerHTML='<div class="qk-markdown"><p>正在比较两张图片。</p></div>';
    answer.before(thought);
  },300);
};
</script>`;
try {
  if (managed) {
    const name = process.argv.includes("--edge") ? "Edge" : "Chrome";
    const browserPath = findBrowsers().find(
      (entry) => entry.name === name,
    )?.path;
    assert.ok(browserPath);
    await provider.configure({ browserPath });
    await provider.open(false);
    context = provider.context;
    assert.equal(context.managedVisible, false);
    assert.ok(context.setVisible);
    provider.createContext = async () =>
      assert.fail("Unexpected browser restart");
    // Keep the test off the desktop. Native restore is independently exercised
    // by test-browser-window with an off-screen window.
    if (!process.argv.includes("--window-cycle")) {
      const apply = context.setVisible;
      context.setVisible = async (visible) => {
        if (!visible) await apply(false);
      };
      provider.page.bringToFront = async () => {};
    }
  } else {
    browser = await chromium.launch({
      executablePath: findBrowsers()[0].path,
      headless: true,
    });
    context = await browser.newContext();
    provider.context = context;
    provider.page = await context.newPage();
    provider.open = async () => {
      assert.equal(provider.context, context);
      assert.ok(context.browser().isConnected());
      provider.page.setDefaultTimeout(3000);
    };
  }
  await context.route("**/*", async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    if (url.origin === "https://www.qianwen.com")
      return route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: html(),
      });
    if (url.origin === "https://images.invalid")
      return route.fulfill({ contentType: "image/png", body: png });
    if (url.origin === "https://upload.invalid") {
      uploads.push({
        name: url.searchParams.get("name"),
        size: request.postDataBuffer()?.length,
      });
      await new Promise((r) => setTimeout(r, slow ? 3000 : 650));
      return route.fulfill({
        status: failed ? 500 : 200,
        headers: { "access-control-allow-origin": "*" },
        body: "uploaded",
      });
    }
    if (url.origin === "https://chat2.qianwen.com") {
      const body = JSON.parse(request.postData());
      posts.push(body);
      return route.fulfill({
        contentType: bodyMissing
          ? "text/plain"
          : "text/event-stream; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: bodyMissing
          ? "BODY UNAVAILABLE"
          : "data:" +
            JSON.stringify({
              error_code: 0,
              communication: { sessionid: body.session, resid: 0 },
              data: {
                messages: [
                  {
                    mime_type: "multi_load/iframe",
                    content:
                      (body.model === "思考研究"
                        ? "[(multimodal_chat_think_1)]"
                        : "") +
                      "IMAGE ANSWER " +
                      body.images.length,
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
  const page = provider.page,
    errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const images = [];
  for (const [i, name] of ["截图一.png", "截图二.png"].entries()) {
    const path = join(dir, `${i}.png`);
    await writeFile(path, png);
    images.push({ id: String(i), name, mime: "image/png", path });
  }
  const run = async (
    text,
    attachments,
    remoteConversationId = "B",
    thinking = true,
  ) => {
    const events = [];
    await provider.generate(
      {
        requestId: crypto.randomUUID(),
        text,
        attachments,
        thinking,
        remoteConversationId,
      },
      (e) => events.push(e),
    );
    return events;
  };
  let events = await run("看看这两张图片", images);
  assert.equal(events.at(-1).kind, "completed", JSON.stringify(events.at(-1)));
  assert.equal(posts.length, 1);
  assert.equal(posts[0].images.length, 2);
  assert.equal(posts[0].uploading, 0);
  assert.equal(posts[0].model, "思考研究");
  assert.equal(
    events.findLast((e) => e.kind === "delta").content,
    "IMAGE ANSWER 2",
  );
  assert.ok(events.every((e) => !e.content?.includes("multimodal_chat_think")));
  assert.equal(
    events.findLast((e) => e.kind === "delta").reasoning,
    "正在比较两张图片。",
  );
  assert.doesNotMatch(events.at(-1).detail || "", /思考过程/);
  assert.deepEqual(
    uploads.map((u) => u.name),
    images.map((i) => i.name),
  );
  assert.ok(uploads.every((u) => u.size === png.length));
  assert.ok(
    events.findIndex((e) => e.kind === "prepared") <
      events.findIndex((e) => e.kind === "submitted"),
  );
  assert.ok(events.some((e) => e.kind === "uploading"));

  // An old composer draft must not leak into the next text-only question.
  await page.evaluate(() => window.stale());
  events = await run("只有文字", [], "B", false);
  assert.equal(events.at(-1).kind, "completed", events.at(-1).detail);
  assert.deepEqual(posts.at(-1).images, []);
  assert.equal(posts.at(-1).model, "快速");
  assert.doesNotMatch(events.at(-1).detail || "", /思考过程/);
  assert.equal(await page.evaluate(() => window.removed), 1);

  // An already warm session must still check the whole composer after the
  // final mode selection. Simulate a delayed replacement of the preview.
  const setThinking = provider.setThinking.bind(provider);
  const sentBeforeSwap = posts.length;
  let modeChecks = 0;
  provider.setThinking = async (...args) => {
    const mode = await setThinking(...args);
    if (++modeChecks === 2) {
      await page.evaluate(() => {
        const item = document.querySelector("#cards img");
        setTimeout(() => {
          item.src = "https://images.invalid/replaced";
        }, 90);
      });
    }
    return mode;
  };
  events = await run("", [images[0]], "B", false);
  provider.setThinking = setThinking;
  assert.equal(events.at(-1).status, "not_sent");
  assert.match(events.at(-1).detail, /图片.*未发送/);
  assert.equal(posts.length, sentBeforeSwap);

  // Image-only historical continuation, single-file chooser and DOM fallback.
  multiple = false;
  bodyMissing = true;
  events = await run("", images, "A");
  assert.equal(events.at(-1).kind, "completed", events.at(-1).detail);
  assert.equal(events.at(-1).remoteConversationId, "A");
  assert.equal(posts.at(-1).text, "");
  assert.equal(posts.at(-1).images.length, 2);
  assert.equal(await page.evaluate(() => window.choosers), 2);
  assert.equal(posts.at(-1).session, "A");
  assert.equal(posts.at(-1).model, "思考研究");
  assert.ok(events.at(-1).detail?.includes("同步"));
  assert.equal(events.at(-1).detail, "已从官网同步回复。");
  const beforeIds = (await qianwenRoundIds(page)).filter((id) => id === "old");
  assert.equal(
    await readQianwenRound(page, {
      question: "",
      beforeIds,
      expectedSources: ["https://images.invalid/wrong"],
    }),
    null,
  );

  // A promotion hides the composer from role queries until its exit animation ends.
  bodyMissing = false;
  const openDialog = (heading) => {
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.dataset.state = "open";
    dialog.style.cssText =
      "position:fixed;inset:0;z-index:10;background:white;";
    dialog.innerHTML =
      '<h2></h2><button aria-label="关闭">×</button><button>立即体验</button>';
    dialog.querySelector("h2").textContent = heading;
    const composer = document.querySelector("[data-qw-chat-input-position]");
    composer.setAttribute("aria-hidden", "true");
    dialog.querySelector("button").onclick = () => {
      dialog.dataset.state = "closed";
      setTimeout(() => {
        composer.removeAttribute("aria-hidden");
        dialog.remove();
      }, 160);
    };
    document.body.append(dialog);
  };
  await page.evaluate(openDialog, "全网都在夸，会员限时大优惠");
  const beforePopup = posts.length;
  events = await run("继续提问", [], "A", false);
  assert.equal(events.at(-1).kind, "completed", events.at(-1).detail);
  assert.equal(posts.length, beforePopup + 1);
  assert.equal(posts.at(-1).model, "快速");
  assert.equal(await page.getByRole("dialog").count(), 0);
  await page.evaluate(() => {
    window.freezeMode = true;
  });
  events = await run("开关未生效", [], "A");
  assert.equal(events.at(-1).status, "not_sent");
  assert.match(events.at(-1).detail, /思考研究/);
  assert.equal(posts.length, beforePopup + 1);
  await page.evaluate(() => {
    window.freezeMode = false;
  });
  await page.evaluate(openDialog, "请登录验证");
  events = await run("保留其他弹窗", [], "A");
  assert.equal(events.at(-1).status, "not_sent");
  assert.equal(await page.getByRole("dialog").count(), 1);
  assert.equal(posts.length, beforePopup + 1);
  await page.getByRole("button", { name: "关闭" }).click();
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  // Failed upload stays unsent, then a fresh preparation removes its stale card.
  failed = true;
  const before = posts.length;
  events = await run("上传失败的图片", [images[0]], "A");
  assert.equal(events.at(-1).status, "not_sent");
  assert.match(events.at(-1).detail, /图片上传失败/);
  assert.equal(posts.length, before);
  assert.ok(
    !events.some((e) => e.kind === "submitted" || e.kind === "prepared"),
  );
  failed = false;
  events = await run("重新选择图片", [images[1]], "A");
  assert.equal(events.at(-1).kind, "completed", events.at(-1).detail);
  assert.equal(events.at(-1).detail, undefined);
  assert.equal(
    events.findLast((e) => e.kind === "delta").content,
    "IMAGE ANSWER 1",
  );
  assert.equal(posts.length, before + 1);
  assert.equal(posts.at(-1).images.length, 1);
  assert.ok(posts.at(-1).images[0].includes(encodeURI(images[1].name)));

  // An image appears in the round, but a verification frame replaces the
  // answer after an empty HTTP 200. Neither the POST nor the upload may repeat.
  bodyMissing = true;
  await page.evaluate(() => {
    window.verifyAfterPost = true;
  });
  const beforeVerification = posts.length;
  const beforeUpload = uploads.length;
  events = await run("", [images[0]], "A", false);
  const verification = events.at(-1);
  assert.equal(verification.status, "uncertain");
  assert.match(verification.detail, /安全验证/);
  assert.doesNotMatch(verification.detail, /已保留部分内容|未发送消息/);
  assert.ok(verification.pageIssue?.image);
  assert.equal(events.filter((e) => e.kind === "submitted").length, 1);
  assert.ok(!events.some((e) => e.kind === "completed"));
  assert.ok(provider.blocked);
  const runner = new TaskRunner({ qianwen: provider }, () => {});
  const liveFrame = page.locator("#baxia-dialog-content");
  await liveFrame.evaluate((frame) => {
    frame.dataset.fixture = "same-document";
  });
  await runner.control("qianwen", "showPage", "another-chat");
  assert.equal(provider.context, context);
  assert.equal(provider.page, page);
  if (managed) assert.equal(context.managedVisible, true);
  assert.equal(await liveFrame.getAttribute("data-fixture"), "same-document");
  assert.equal(new URL(page.url()).pathname, "/chat/A");
  await assert.rejects(() => provider.check(), /安全验证/);
  assert.equal(await page.locator("#baxia-dialog-content").count(), 1);
  assert.equal(posts.length, beforeVerification + 1);
  assert.equal(uploads.length, beforeUpload + 1);
  await page.evaluate(() => {
    document.querySelector("#baxia-dialog-content").remove();
    window.verifyAfterPost = false;
    document
      .querySelector('[aria-label="停止生成"]')
      .setAttribute("aria-label", "发送消息");
  });
  assert.ok((await provider.check()).connected);
  assert.equal(provider.blocked, null);
  if (managed) {
    assert.equal(context.managedVisible, false);
    assert.equal(provider.page, page);
    assert.equal(await page.evaluate(() => window.verifyAfterPost), false);
  }
  assert.equal(posts.length, beforeVerification + 1);
  bodyMissing = false;

  // A saved uncertain turn may be opened after the original tab has changed.
  // Resolve only valid Qianwen chat identifiers, never supplied URLs.
  await runner.control("qianwen", "showPage", "B");
  assert.equal(page.url(), "https://www.qianwen.com/chat/B");
  await runner.control("qianwen", "showPage", "https://other.invalid/");
  assert.equal(page.url(), "https://www.qianwen.com/chat/B");
  await runner.control("qianwen", "showPage", "A");
  assert.equal(page.url(), "https://www.qianwen.com/chat/A");

  // A challenge already present before upload must keep the draft unsent,
  // even if the next chat is different. Hidden frames must not block sending.
  await page.evaluate(() => {
    const frame = document.createElement("iframe");
    frame.id = "baxia-dialog-content";
    document.body.append(frame);
  });
  events = await run("保留草稿", images, "B", false);
  assert.equal(events.at(-1).status, "not_sent");
  assert.match(events.at(-1).detail, /安全验证/);
  assert.ok(events.at(-1).pageIssue?.image);
  assert.equal(posts.length, beforeVerification + 1);
  assert.equal(uploads.length, beforeUpload + 1);
  assert.equal(page.url(), "https://www.qianwen.com/chat/A");
  await page.locator("#baxia-dialog-content").evaluate((frame) => {
    frame.hidden = true;
  });
  assert.ok((await provider.check()).connected);
  assert.equal(provider.blocked, null);

  // Timeout/cancellation never clicks send, even when the website enables it early.
  slow = true;
  await assert.rejects(
    () => uploadQianwenImages(page, [images[0]], { timeout: 200 }),
    /未发送/,
  );
  assert.equal(posts.length, beforeVerification + 1);
  await assert.rejects(
    () => uploadQianwenImages(page, [images[0]], { cancelled: () => true }),
    /已取消/,
  );
  assert.equal(posts.length, beforeVerification + 1);
  await page.waitForTimeout(3200);
  assert.equal((await qianwenAttachmentState(page, true)).count, 1);
  const cancelled = [];
  const pending = provider.generate(
    {
      requestId: "cancel-upload",
      text: "取消上传",
      attachments: [images[0]],
      thinking: true,
      remoteConversationId: "A",
    },
    (e) => cancelled.push(e),
  );
  await page.waitForFunction(() => window.uploading > 0);
  await provider.cancel();
  await pending;
  assert.equal(cancelled.at(-1).kind, "interrupted");
  assert.match(cancelled.at(-1).detail, /未发送/);
  assert.equal(posts.length, beforeVerification + 1);
  assert.deepEqual(errors, []);
  console.log(
    "QIANWEN_IMAGES_OK: multi-image/text, image-only, single/multiple chooser, history continuation, completed-upload gating, DOM fallback isolation, stale draft cleanup, failed upload/retry/cancel/timeout, pre/post-submit verification, scoped review and exactly one POST per send. All network fulfilled locally; no desktop window or provider request.",
  );
} finally {
  if (managed) await provider.close();
  else await browser?.close();
  assert.equal(dirname(resolve(dir)), resolve(tmpdir()));
  await rm(dir, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 200,
  });
}
