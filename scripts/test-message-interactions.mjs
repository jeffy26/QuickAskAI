// Local headless UI; clipboard APIs are mocked so the user's clipboard is untouched.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { findBrowsers } from "../engine/browser.mjs";
await mkdir(".artifacts", { recursive: true });
await writeFile(
  ".artifacts/messages.html",
  '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>.message-scroll{height:550px!important}</style><div id="root"></div><script type="module" src="/.artifacts/messages.tsx"></script></html>',
);
await writeFile(
  ".artifacts/messages.tsx",
  `
import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {mockIPC} from '@tauri-apps/api/mocks';import '/src/style.css';
window.isTauri=true;window.nativeLinks=[];window.closedPreviews=0;mockIPC(async(cmd,args)=>{if(cmd==='open_reference_preview')window.nativeLinks.push(args);if(cmd==='close_reference_preview')window.closedPreviews++;return null;});
const {ConversationPane}=await import('/src/ConversationPane');const {copyMessage}=await import('/src/messageClipboard');
window.writes=[];window.clipboardMode='normal';
Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{if(window.clipboardMode!=='normal')throw Error('denied');window.writes.push(text);},write:async items=>{const blob=await items[0].getType('image/png');window.imageCopy={type:blob.type,size:blob.size};}}});
document.execCommand=()=>{if(window.clipboardMode==='fail')return false;window.fallbackCopy=document.activeElement.value;return true;};
const answer='**回答**\\n\\n'+String.fromCharCode(96).repeat(3)+'js\\nconst x = 1;\\n'+String.fromCharCode(96).repeat(3)+'\\n\\n- **户外活动：** 适合散步和骑行[6](<https://example.com/activity> "活动建议")[1](<https://example.com/article?x=1&y=2> "示例原文")。\\n- **出门前：** 留意天气变化[1](<https://example.com/article?x=1&y=2> "示例原文")。\\n\\n普通链接：[2024](https://example.com/archive "年份归档")';
function Demo(){const [messages,setMessages]=useState([
 {id:'u1',role:'user',content:'第一条用户消息',createdAt:new Date(2026,10,4,7,5).getTime()},
 {id:'a1',role:'assistant',content:'第一条回复',reasoning:'第一条思考',status:'complete'},
 {id:'u2',role:'user',content:'第二条用户消息',createdAt:new Date(2026,10,4,16,9).getTime()},
 {id:'a2',role:'assistant',content:answer,reasoning:'第二条思考',status:'complete',createdAt:new Date(2026,10,4,16,10).getTime()}
]);const [collapse,setCollapse]=useState();
window.fixture={answer,update(){setMessages(ms=>ms.map(m=>m.id==='a2'?{...m,reasoning:m.reasoning+'，继续思考'}:m));},next(){flushSync(()=>setCollapse('a2'));window.closedBeforeAppend=!document.querySelector('.reasoning[open]');setMessages(ms=>[...ms,{id:'u3',role:'user',content:'第三条用户消息',createdAt:Date.now()},{id:'a3',role:'assistant',content:'',reasoning:'第三条思考',status:'generating',createdAt:Date.now()}]);},async copyImage(){const canvas=document.createElement('canvas');canvas.width=canvas.height=2;canvas.getContext('2d').fillRect(0,0,2,2);await copyMessage({id:'image',role:'user',content:'',attachments:[{id:'image',name:'image.jpg',mime:'image/jpeg',path:'unused',preview:canvas.toDataURL('image/jpeg')}]});},async fallback(){const field=document.querySelector('#draft');field.focus();field.setSelectionRange(2,4);await copyMessage({id:'f',role:'user',content:'回退复制内容'});return {focused:document.activeElement===field,start:field.selectionStart,end:field.selectionEnd};}};
return <main style={{padding:12}}><ConversationPane messages={messages} provider="deepseek" collapseThroughMessageId={collapse} onRangeChange={()=>{}}/><input id="draft" defaultValue="abcdef" aria-label="测试草稿"/></main>}
const {ReferencePreview}=await import('/src/ReferencePreview');
createRoot(document.getElementById('root')).render(location.search ? <ReferencePreview host="example.com" title="示例原文"/> : <Demo/>);
`,
);
const server = await createServer({
  server: { host: "127.0.0.1", port: 1424, strictPort: true },
});
await server.listen();
const browser = await chromium.launch({
  executablePath: findBrowsers()[0].path,
  headless: true,
});
try {
  const page = await browser.newPage({
    locale: "zh-CN",
    viewport: { width: 744, height: 640 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("http://127.0.0.1:1424/.artifacts/messages.html");
  const message = (id) => page.locator(`[data-message-id="${id}"]`);
  await message("a2").waitFor();
  assert.equal(
    await message("a1").locator(".reasoning").getAttribute("open"),
    null,
  );
  assert.equal(
    await message("a2").locator(".reasoning").getAttribute("open"),
    null,
    "An existing answer starts with reasoning collapsed",
  );
  const user = await message("u2").boundingBox(),
    assistant = await message("a2").boundingBox();
  assert.ok(user.x > assistant.x + 50, "User messages must align to the right");
  assert.ok(user.x + user.width <= 744 && assistant.x >= 0);
  assert.equal(await message("u2").locator(".message-role").count(), 0);
  const bubble = await message("u2").locator(".message-bubble").boundingBox();
  const userTools = await message("u2").locator(".message-tools").boundingBox();
  assert.ok(userTools.y >= bubble.y + bubble.height);
  assert.ok(
    Math.abs(userTools.x + userTools.width - bubble.x - bubble.width) < 1,
  );
  const answerContent = await message("a2").locator(".markdown").boundingBox();
  const answerTools = await message("a2")
    .locator(".message-tools")
    .boundingBox();
  assert.ok(answerTools.y >= answerContent.y + answerContent.height);
  assert.ok(Math.abs(answerTools.x - answerContent.x) < 1);
  await page.mouse.move(0, 0);
  await page.waitForTimeout(180);
  assert.equal(
    await message("u1")
      .locator(".message-tools")
      .evaluate((e) => getComputedStyle(e).opacity),
    "0",
  );
  await message("u1").hover();
  await message("u1").locator("time").waitFor();
  assert.equal(await message("u1").locator("time").innerText(), "07:05");
  await message("u1")
    .getByRole("button", { name: "复制消息", exact: true })
    .click();
  await message("u1")
    .getByRole("button", { name: "已复制", exact: true })
    .waitFor();
  assert.equal(
    await page.evaluate(() => window.writes.at(-1)),
    "第一条用户消息",
  );
  await message("a1").hover();
  assert.equal(await message("a1").locator("time").innerText(), "--:--");
  await message("a2").hover();
  await message("a2")
    .getByRole("button", { name: "复制消息", exact: true })
    .click();
  assert.equal(
    await page.evaluate(() => window.writes.at(-1)),
    await page.evaluate(() => window.fixture.answer),
  );
  const groups = message("a2").locator(".citation-run");
  assert.equal(await groups.count(), 2);
  const adjacentBadges = groups.first().locator(".citation-badge");
  assert.deepEqual(await adjacentBadges.allTextContents(), ["6", "1"]);
  const [six, one] = await Promise.all([
    adjacentBadges.nth(0).boundingBox(),
    adjacentBadges.nth(1).boundingBox(),
  ]);
  assert.ok(
    one.x - (six.x + six.width) >= 2,
    "Adjacent citations need a visible gap",
  );
  assert.equal(
    await groups.first().evaluate((el) => el.previousSibling.textContent),
    "。",
  );
  const ordinary = message("a2").getByRole("link", {
    name: "2024",
    exact: true,
  });
  assert.equal(
    await ordinary.evaluate((el) => el.classList.contains("citation-badge")),
    false,
  );
  const citation = groups
    .first()
    .getByRole("link", { name: "引用 1 · 示例原文", exact: true });
  assert.equal(await citation.getAttribute("title"), "示例原文");
  await citation.click();
  assert.deepEqual(await page.evaluate(() => window.nativeLinks), [
    { url: "https://example.com/article?x=1&y=2", title: "示例原文" },
  ]);
  assert.ok(
    page.url().includes("messages.html"),
    "Source links must not navigate the chat",
  );
  await page.evaluate(() => window.fixture.copyImage());
  assert.ok(
    await page.evaluate(
      () => window.imageCopy.type === "image/png" && window.imageCopy.size > 0,
    ),
  );
  await page.evaluate(() => (window.clipboardMode = "fallback"));
  assert.deepEqual(await page.evaluate(() => window.fixture.fallback()), {
    focused: true,
    start: 2,
    end: 4,
  });
  assert.equal(await page.evaluate(() => window.fallbackCopy), "回退复制内容");
  await page.evaluate(() => (window.clipboardMode = "fail"));
  await message("a1").hover();
  await message("a1")
    .getByRole("button", { name: "复制消息", exact: true })
    .click();
  await message("a1")
    .getByRole("button", { name: "复制失败，点击重试", exact: true })
    .waitFor();
  await page.evaluate(() => (window.clipboardMode = "normal"));
  await message("a1").locator(".reasoning summary").click();
  await message("a2").locator(".reasoning summary").click();
  await page.evaluate(() => window.fixture.update());
  assert.equal(
    await message("a1").locator(".reasoning").getAttribute("open"),
    "",
  );
  assert.equal(
    await message("a2").locator(".reasoning").getAttribute("open"),
    "",
    "Updating an answer keeps manually reopened reasoning visible",
  );
  await message("a2").locator(".message-copy").hover();
  await page.screenshot({ path: ".artifacts/citation-badges-0.1.24.png" });
  await page.evaluate(() => window.fixture.next());
  await message("a3").waitFor();
  assert.equal(await page.evaluate(() => window.closedBeforeAppend), true);
  assert.equal(
    await message("a3").locator(".reasoning").getAttribute("open"),
    "",
  );
  assert.equal(await page.locator(".reasoning[open]").count(), 1);
  const preview = await browser.newPage({
    locale: "zh-CN",
    viewport: { width: 900, height: 50 },
  });
  await preview.goto(
    "http://127.0.0.1:1424/.artifacts/messages.html?preview=1",
  );
  const dismiss = preview.getByRole("button", { name: "关闭引用预览" });
  await dismiss.waitFor();
  assert.ok((await dismiss.boundingBox()).x > 830);
  await dismiss.click();
  assert.equal(await preview.evaluate(() => window.closedPreviews), 1);
  await preview.close();
  assert.deepEqual(errors, []);
  console.log(
    "MESSAGE_INTERACTIONS_OK: unlabeled user bubble, bottom-right and bottom-left tools, hover-only timestamps/copy, Markdown and image clipboard, reasoning controls. Clipboard mocked; local/headless only.",
  );
} finally {
  await browser.close();
  await server.close();
}
