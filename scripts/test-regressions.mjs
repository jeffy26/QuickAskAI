import { createServer } from "vite";
import { chromium } from "playwright-core";
import { findBrowsers } from "../engine/browser.mjs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
await mkdir(".artifacts", { recursive: true });
// Only this ignored test fixture mocks desktop IPC. The production app has no test hooks.
await writeFile(
  ".artifacts/regression.html",
  '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><div id="root"></div><script type="module" src="/temp-fixture-entry.tsx"></script></html>',
);
const fixture = `
import React from 'react';import {createRoot} from 'react-dom/client';
import {mockIPC,mockWindows,mockConvertFileSrc} from '@tauri-apps/api/mocks';import {emit} from '@tauri-apps/api/event';
import {defaults} from '/src/types';import {applyEvent} from '/src/state';import '/src/style.css';import 'katex/dist/katex.min.css';
window.isTauri=true;mockWindows('main');mockConvertFileSrc('windows');let settings={...defaults};let position={x:50,y:100};let factor=2;let workHeight=1700;let workWidth=1920;
let currentTask;let conversationWait=null;let releaseConversation;let activation=1;let windowVisible=true;let draftWait=null;let releaseDraft;let attachmentWait=null;let releaseAttachment;let loginWait=null;let releaseLogin;const attachmentData=new Map();const calls=[];const chats={};
for(let i=0;i<8;i++)chats['c'+i]={id:'c'+i,title:'历史对话 '+i,provider:'deepseek',updatedAt:Date.now()-i*1000,messages:[{id:'u'+i,role:'user',content:'问题 '+i},{id:'a'+i,role:'assistant',content:'回答 '+i+'\\n\\n'+Array.from({length:12},(_,j)=>'第 '+j+' 段说明。').join('\\n\\n')}],draft:'',draftAttachments:[],status:'complete'};
async function event(payload){if(payload.conversationId&&chats[payload.conversationId])chats[payload.conversationId]=applyEvent(chats[payload.conversationId],payload);await emit('engine-event',payload);}
mockIPC(async(cmd,args={})=>{calls.push({cmd,args:JSON.parse(JSON.stringify(args))});switch(cmd){
case 'engine_call':{
  if(args.method==='summarize'){
    const consumed=window.fixture.summaryCut || args.params.transcript.length;
    window.fixture.summaryCut=0;
    await event({kind:'handoff', requestId:args.params.requestId, consumed});
    if(window.fixture.pauseBeforeSummary) {
      window.fixture.pauseBeforeSummary=false;
      await event({kind:'handoff', requestId:args.params.requestId,reasoning:'内部思考内容',content:''});
      await new Promise(r=>window.fixture.startSummary=r);
    }
    await event({kind:'handoff', requestId:args.params.requestId,reasoning:'内部思考内容',content:'## 对话背景\\n讨论电商系统的设计。'});
    await new Promise(r=>window.fixture.finishSummary=r);
    return {summary:consumed<args.params.transcript.length?'第一段摘要':'## 对话背景\\n讨论电商系统的设计。',consumed};
  }
  if(args.method==='check'||args.method==='login'){
    if(args.method==='login'){
      await event({kind:'connection',provider:args.params.provider,status:'login',detail:'请在浏览器中完成登录。'});
      if(loginWait) {
        const error=await loginWait;
        if(error) throw Error(error);
      }
    }
    await event({kind:'connection',provider:args.params.provider,status:'ready',detail:'已连接 '+{deepseek:'DeepSeek',qianwen:'千问',doubao:'豆包'}[args.params.provider]});
    return {connected:true};
  }
  if(args.method==='send'){currentTask=args.params;await event({kind:'generating',conversationId:currentTask.conversationId,requestId:currentTask.requestId});return {accepted:true};}return {};
}
case 'load_settings':return {...settings,interactiveArtifacts:sessionStorage.getItem('artifacts')==='on'};

case 'check_update':return window.fixture.nextRelease ?? null;
case 'install_update':throw 'download';
case 'storage_notice':return location.search.includes('recovery=1')?'本地数据库已重建，恢复 29 条对话。原文件备份：C:/Users/Test/AppData/Local/ai.quickask.desktop/recovery/test/original':null;
case 'list_conversations':return Object.values(chats).sort((a,b)=>b.updatedAt-a.updatedAt).slice(args.offset,args.offset+50).map(c=>({...c,messages:[]}));
case 'get_conversation':return structuredClone(chats[args.id]);
case 'save_conversation':if(conversationWait)await conversationWait;chats[args.conversation.id]=structuredClone(args.conversation);return;
case 'save_attachment':attachmentData.set(args.name,args.data);return {id:'image-'+calls.length,name:args.name,mime:args.mime,path:args.name};
case 'read_attachment':if(attachmentWait&&args.path==='延迟加载的图片.png')await attachmentWait;return attachmentData.get(args.path)||'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j5XkAAAAASUVORK5CYII=';
case 'save_draft':if(draftWait)await draftWait;if(chats[args.id])Object.assign(chats[args.id],{draft:args.draft,draftAttachments:args.attachments});return;
case 'save_settings':settings=args.value;sessionStorage.setItem('artifacts',settings.interactiveArtifacts?'on':'off');return;
case 'set_hotkey_recording':return;
case 'frontend_ready':await emit('app-shown',{reset:false,activation});return activation;
case 'hide_window':windowVisible=false;return;
case 'plugin:window|start_dragging':return;
case 'plugin:window|inner_size':return {width:innerWidth*factor,height:innerHeight*factor};
case 'plugin:window|scale_factor':return factor;
case 'plugin:window|current_monitor':return {name:'Test monitor',size:{width:workWidth,height:workHeight},position:{x:0,y:0},workArea:{position:{x:0,y:0},size:{width:workWidth,height:workHeight}},scaleFactor:factor};
case 'plugin:window|outer_position':return position;
case 'plugin:window|set_position':position=JSON.parse(JSON.stringify(args.value)).Physical;return;
case 'plugin:window|set_size':{const size=JSON.parse(JSON.stringify(args.value)).Logical;await window.resizeNativeFixture(size);return;}
default:return null;
}},{shouldMockEvents:true});
window.fixture={calls,event,position:()=>position,holdConversation(){conversationWait=new Promise(r=>releaseConversation=r);},releaseConversation(){conversationWait=null;releaseConversation();},shortcut(){if(windowVisible)return emit('request-hide');windowVisible=true;return emit('app-shown',{reset:false,activation:++activation});},visible:()=>windowVisible,holdDraft(){draftWait=new Promise(r=>releaseDraft=r);},releaseDraft(){draftWait=null;releaseDraft();},blur(){return emit('tauri://blur');},show(){windowVisible=true;return emit('app-shown',{reset:false,activation:++activation});},async stream(content,seq,reasoning=''){await event({kind:'delta',conversationId:currentTask.conversationId,requestId:currentTask.requestId,seq,content,reasoning});},task:()=>currentTask,smallScreen(){workHeight=1080;window.dispatchEvent(new Event('resize'));},normalScreen(){workHeight=1700;window.dispatchEvent(new Event('resize'));}};
const {default:App}=await import('/src/App.tsx');createRoot(document.getElementById('root')).render(<App/>);
window.fixture.holdImage=()=>{attachmentWait=new Promise(resolve=>releaseAttachment=resolve);};
window.fixture.releaseImage=()=>{attachmentWait=null;releaseAttachment();};
window.fixture.holdLogin=()=>{loginWait=new Promise(resolve=>releaseLogin=resolve);};
window.fixture.releaseLogin=(error)=>{loginWait=null;releaseLogin(error);};
window.fixture.openReply=(conversationId)=>emit('app-shown',{reset:false,activation:++activation,conversationId});
`;
const server = await createServer({
  server: { port: 1422, host: "127.0.0.1", strictPort: true },
  plugins: [
    {
      name: "regression-entry",
      resolveId(source) {
        if (source === "/temp-fixture-entry.tsx")
          return "\0regression-entry.tsx";
      },
      load(id) {
        if (id === "\0regression-entry.tsx") return fixture;
      },
    },
  ],
});
// Vite's React transform needs a real source path for TSX and package resolution.
await writeFile(".artifacts/regression-entry.tsx", fixture);
await writeFile(
  ".artifacts/regression.html",
  '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><div id="root"></div><script type="module" src="/.artifacts/regression-entry.tsx"></script></html>',
);
await server.listen();
const browser = await chromium.launch({
  executablePath: findBrowsers()[0].path,
  headless: true,
});
let page;
try {
  page = await browser.newPage({
    locale: "zh-CN",
    viewport: { width: 744, height: 500 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.exposeFunction("resizeNativeFixture", async (size) => {
    await page.setViewportSize({
      width: Math.round(size.width),
      height: Math.round(size.height),
    });
  });
  await page.goto("http://127.0.0.1:1422/.artifacts/regression.html");
  await page.getByLabel("提问输入框").waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem("quickask-provider")), null);
  assert.ok(await page.getByRole("button", { name: "DeepSeek", exact: true }).isVisible());
  assert.ok(await page.getByRole("checkbox", { name: "深度思考" }).isChecked());
  assert.equal(await page.locator("[aria-selected=true]").count(), 0);
  await page.getByLabel("提问输入框").fill("第一行\n第二行");
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowUp");
  assert.ok(
    await page.getByLabel("提问输入框").evaluate((e) => e.selectionStart < 4),
  );
  await page.keyboard.press("ArrowDown");
  assert.equal(await page.locator("[aria-selected=true]").count(), 0);
  await page.getByLabel("提问输入框").fill("");
  assert.ok((await page.getByLabel("提问输入框").boundingBox()).height <= 32);
  assert.ok((await page.locator(".history-list").boundingBox()).height >= 150);
  const dragCount = () =>
    page.evaluate(
      () =>
        window.fixture.calls.filter(
          (c) => c.cmd === "plugin:window|start_dragging",
        ).length,
    );
  const hideCount = () =>
    page.evaluate(
      () =>
        window.fixture.calls.filter(
          (c) => c.cmd === "hide_window" || c.cmd === "hide_on_blur",
        ).length,
    );
  assert.equal(
    await page.getByRole("button", { name: "收起窗口", exact: true }).count(),
    1,
  );
  await page
    .locator(".app-name span")
    .first()
    .dispatchEvent("mousedown", { button: 0 });
  assert.equal(
    await dragCount(),
    1,
    "Nested logo/title elements should initiate native dragging",
  );
  await page.locator(".brand-line").dispatchEvent("mousedown", { button: 2 });
  assert.equal(await dragCount(), 1, "Right click must not start dragging");
  await page.evaluate(() => window.fixture.blur());
  assert.equal(
    await hideCount(),
    0,
    "Clicking outside a new conversation must keep the panel open",
  );
  await page.getByRole("button", { name: "收起窗口", exact: true }).click();
  await page.waitForFunction(() => !window.fixture.visible());
  assert.equal(await hideCount(), 1);
  assert.equal(
    await dragCount(),
    1,
    "The close button must not initiate dragging",
  );
  await page.evaluate(() => window.fixture.show());
  // Start the measured history expansion after the preceding show has settled.
  await page.waitForTimeout(350);
  await page.evaluate(() => {
    window.transitionStart = window.fixture.calls.length;
    window.transitionFrames = [];
    const start = performance.now();
    const sample = () => {
      window.transitionFrames.push({
        time: performance.now() - start,
        y: document.querySelector(".composer").getBoundingClientRect().y,
        bottom: document.querySelector(".shell").getBoundingClientRect().bottom,
        composerHeight: document
          .querySelector(".composer")
          .getBoundingClientRect().height,
        history: document
          .querySelector(".history-region")
          ?.getBoundingClientRect().height,
        regions: [...document.querySelectorAll(".animated-region")].map(
          (e) => ({
            height: e.getBoundingClientRect().height,
            target: e.dataset.regionHeight,
            open: e.dataset.regionOpen,
          }),
        ),
      });
      if (performance.now() - start < 650) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await page.getByRole("option").first().click();
  await page.locator(".conversation-panel .message").last().waitFor();
  await page.waitForTimeout(700);
  assert.equal(
    await page
      .getByRole("button", { name: "最近对话", exact: true })
      .getAttribute("aria-expanded"),
    "false",
  );
  assert.equal(await page.getByRole("option").count(), 0);
  const motion = await page.evaluate(() => ({
    frames: window.transitionFrames,
    sizes: window.fixture.calls
      .slice(window.transitionStart)
      .filter((c) => c.cmd === "plugin:window|set_size").length,
    moves: window.fixture.calls
      .slice(window.transitionStart)
      .filter((c) => c.cmd === "plugin:window|set_position").length,
  }));
  assert.ok(
    motion.sizes <= 3,
    "Native resize should reserve space once, rather than track animation frames: " +
      motion.sizes,
  );
  assert.equal(
    motion.moves,
    0,
    "Top edge should stay fixed within the monitor",
  );
  assert.ok(
    new Set(motion.frames.map((f) => Math.round(f.y))).size > 4,
    "Content should animate through intermediate positions",
  );
  for (let i = 1; i < motion.frames.length; i++)
    assert.ok(
      motion.frames[i].y >= motion.frames[i - 1].y - 1,
      "Expansion must move downward without bouncing",
    );
  for (let i = 1; i < motion.frames.length; i++)
    assert.ok(
      motion.frames[i].bottom >= motion.frames[i - 1].bottom - 1,
      "Panel bottom must expand without first collapsing: " +
        JSON.stringify({
          previous: motion.frames[i - 1],
          next: motion.frames[i],
        }),
    );
  assert.ok(
    (await page.locator(".message-scroll").boundingBox()).height >= 350,
  );
  await page.screenshot({ path: ".artifacts/focus-conversation.png" });
  // Preserve the alpha channel to inspect the shadow against the window bounds.
  await page.screenshot({
    path: ".artifacts/window-shadow-0.1.22.png",
    omitBackground: true,
  });
  assert.equal(
    await page.getByRole("button", { name: "收起窗口", exact: true }).count(),
    1,
  );
  const topClose = page
    .locator(".conversation-header")
    .getByRole("button", { name: "收起窗口", exact: true });
  await topClose.waitFor();
  await page
    .locator(".conversation-title")
    .dispatchEvent("mousedown", { button: 0 });
  assert.equal(
    await dragCount(),
    2,
    "Conversation title should initiate native dragging",
  );
  await page
    .locator(".conversation-header")
    .dispatchEvent("mousedown", { button: 0 });
  assert.equal(
    await dragCount(),
    3,
    "Blank conversation header should initiate native dragging",
  );
  await page.getByTitle("导出对话", { exact: true }).click();
  assert.equal(
    await dragCount(),
    3,
    "Export action must not initiate dragging",
  );
  await page
    .getByRole("dialog", { name: "导出对话", exact: true })
    .locator("header button")
    .click();
  await page.getByLabel("提问输入框").fill("外部点击时保留的草稿");
  const hiddenBeforeBlur = await hideCount();
  await page.evaluate(async () => {
    window.fixture.holdDraft();
    await window.fixture.blur();
    await window.fixture.show();
    window.fixture.releaseDraft();
  });
  await page.waitForFunction(() =>
    window.fixture.calls.some(
      (c) => c.cmd === "save_draft" && c.args.draft === "外部点击时保留的草稿",
    ),
  );
  assert.equal(
    await hideCount(),
    hiddenBeforeBlur,
    "Blur and delayed draft persistence must never hide the conversation panel",
  );
  assert.ok(await page.evaluate(() => window.fixture.visible()));
  await topClose.click();
  await page.waitForFunction(() => !window.fixture.visible());
  assert.equal(
    await dragCount(),
    3,
    "Expanded close button must not initiate dragging",
  );
  await page.evaluate(() => window.fixture.show());
  await page.getByLabel("提问输入框").focus();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !window.fixture.visible());
  assert.equal(
    await hideCount(),
    hiddenBeforeBlur + 2,
    "Expanded X and Escape each hide once",
  );
  await page.evaluate(() => window.fixture.show());
  await page.getByLabel("提问输入框").fill("快捷键收起时保存草稿");
  await page.evaluate(() => window.fixture.shortcut());
  await page.waitForFunction(() => !window.fixture.visible());
  assert.ok(
    await page.evaluate(() =>
      window.fixture.calls.some(
        (c) =>
          c.cmd === "save_draft" && c.args.draft === "快捷键收起时保存草稿",
      ),
    ),
  );
  await page.evaluate(() => window.fixture.shortcut());
  await page.waitForFunction(() => window.fixture.visible());
  assert.equal(
    await page.getByLabel("提问输入框").inputValue(),
    "快捷键收起时保存草稿",
  );
  const chosenBeforeEditing = await page
    .locator(".history-row[aria-selected=true]")
    .getAttribute("data-history-id");
  await page.getByLabel("提问输入框").fill("第一行\n第二行");
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowUp");
  assert.ok(
    await page.getByLabel("提问输入框").evaluate((e) => e.selectionStart < 4),
    "Collapsed history must leave input arrow keys available",
  );
  assert.equal(
    await page
      .locator(".history-row[aria-selected=true]")
      .getAttribute("data-history-id"),
    chosenBeforeEditing,
  );
  await page.getByLabel("提问输入框").fill("");
  await page.getByRole("button", { name: "最近对话", exact: true }).click();
  await page.locator("[data-history-id=c0][aria-selected=true]").waitFor();
  await page.keyboard.press("ArrowDown");
  assert.equal(
    await page.locator("[data-history-id=c0]").getAttribute("aria-selected"),
    "true",
  );
  await page.locator("[data-history-id=c1]").click();
  await page.locator("[data-history-id=c1][aria-selected=true]").waitFor();
  await page.keyboard.press("ArrowUp");
  assert.equal(
    await page.locator("[data-history-id=c1]").getAttribute("aria-selected"),
    "true",
  );
  await page.locator("[data-history-id=c0]").click();
  await page.locator("[data-history-id=c0][aria-selected=true]").waitFor();
  await page.locator(".message").last().waitFor();
  await page.waitForFunction(() => {
    const footer = document.querySelector("footer")?.getBoundingClientRect();
    return footer && footer.bottom <= innerHeight && footer.top >= 0;
  });
  await page.waitForTimeout(200);
  assert.ok((await page.locator(".history-list").boundingBox()).height >= 100);
  await page.screenshot({ path: ".artifacts/fix-layout.png" });
  await page.getByRole("button", { name: "DeepSeek", exact: true }).click();
  const providerMenu = page.getByRole("menu");
  await providerMenu.waitFor();
  assert.deepEqual(await providerMenu.getByRole("menuitem").allTextContents(), [
    "DeepSeek",
    "千问",
    "豆包",
  ]);
  await page.keyboard.press("Escape");
  await providerMenu.waitFor({ state: "hidden" });
  const footer = page.locator("footer");
  await page.evaluate(() =>
    window.fixture.event({
      kind: "connection",
      provider: "deepseek",
      status: "restricted",
    }),
  );
  assert.ok(
    await footer.getByRole("button", { name: "登录 DeepSeek" }).isVisible(),
  );
  await footer.getByRole("button", { name: "重新检查" }).click();
  await footer.getByText("已登录", { exact: true }).waitFor();
  assert.equal(await page.locator(".notice").count(), 0);
  const probes = () => page.evaluate(() => window.fixture.calls.filter(c =>
    c.args.method === "warm" && c.args.params.provider === "deepseek" &&
    c.args.params.loginOnly).length);
  const beforeWake = await probes();
  await page.evaluate(() => window.fixture.show());
  await page.waitForTimeout(280);
  assert.equal(await probes(), beforeWake, "fresh login skips a wake probe");
  await page.evaluate(() => {
    localStorage.setItem("quickask-login-checked-deepseek", String(Date.now() - 14_400_000));
    return window.fixture.show();
  });
  await page.waitForTimeout(280);
  assert.equal(await probes(), beforeWake, "four-hour browser idle cutoff preserves login cache");
  await page.evaluate(() => {
    localStorage.setItem("quickask-login-checked-deepseek", String(Date.now() - 28_800_000));
    return window.fixture.show();
  });
  await page.waitForFunction(previous => window.fixture.calls.filter(c =>
    c.args.method === "warm" && c.args.params.provider === "deepseek" &&
    c.args.params.loginOnly).length === previous + 1, beforeWake);
  for (const [status, label] of [["network_error","网络异常"],["page_error","网页异常"]]) {
    await page.evaluate(status => window.fixture.event({kind:"connection", provider:"deepseek", status}),status);
    await footer.getByText(label,{exact:true}).waitFor();
    assert.equal(await footer.getByRole("button",{name:"登录 DeepSeek"}).count(),0);
    assert.equal(await page.evaluate(()=>localStorage.getItem("quickask-login-checked-deepseek")),null);
    await footer.getByRole("button",{name:"重新检查"}).click();
    await footer.getByText("已登录", { exact: true }).waitFor();
  }
  console.log("Login cache passed: wake at four and eight hours and distinct page/network recovery.");
  await page.getByLabel("设置", { exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "设置" });
  await dialog.waitFor();
  await dialog.getByText("省内存模式空闲 4 小时后关闭浏览器").waitFor();
  assert.equal(await dialog.getByRole("button", { name: /登录/ }).count(), 0);
  const recorder = page.getByLabel("唤起快捷键", { exact: true });
  const mac = await page.evaluate(() => /^Mac/.test(navigator.platform));
  assert.equal(
    await recorder.inputValue(),
    mac ? "Control+Option+Space" : "Ctrl+Alt+Space",
  );
  await recorder.click();
  await page.keyboard.press("Control+Alt+k");
  assert.equal(
    await recorder.inputValue(),
    mac ? "Control+Option+K" : "Ctrl+Alt+K",
  );
  assert.ok(
    await page.evaluate(() =>
      window.fixture.calls.some(
        (c) => c.cmd === "set_hotkey_recording" && c.args.recording === true,
      ),
    ),
  );
  const newRecorder = page.getByLabel("新建对话快捷键", { exact: true });
  await newRecorder.click();
  await page.keyboard.press("Control+Shift+n");
  assert.equal(
    await newRecorder.inputValue(),
    mac ? "Control+Shift+N" : "Ctrl+Shift+N",
  );
  await page.evaluate(() => window.fixture.smallScreen());
  await page.waitForFunction(() => innerHeight <= 432);
  await page.waitForTimeout(100);
  const box = await dialog.boundingBox();
  assert.ok(box.y >= 0 && box.y + box.height <= page.viewportSize().height + 1);
  const close = await page.getByLabel("关闭设置").boundingBox();
  assert.ok(close.y >= 0);
  assert.equal(
    await dialog.getByRole("button", { name: "保存设置" }).count(),
    0,
  );
  assert.ok(
    await page.evaluate(() =>
      window.fixture.calls.some(
        (c) =>
          c.cmd === "save_settings" &&
          c.args.value.hotkey === "Ctrl+Alt+K" &&
          c.args.value.newHotkey === "Ctrl+Shift+N",
      ),
    ),
  );
  assert.ok(
    await page
      .locator(".dialog-body")
      .evaluate((el) => el.scrollHeight > el.clientHeight),
  );
  await page.screenshot({ path: ".artifacts/fix-settings-small-screen.png" });
  const settingButton = (name) => dialog.getByRole("button", { name, exact: true });
  await settingButton("更新").click();
  assert.equal(await dialog.getByText(/GitHub CLI/).count(), 0);
  await page.screenshot({ path: ".artifacts/updates-0.1.43.png" });
  await settingButton("检查更新").click();
  await dialog.getByText("已是最新版本").waitFor();
  await page.evaluate(() => {window.fixture.nextRelease={version:"9.9.9",notes:"Test release"};});
  await settingButton("检查更新").click();
  await dialog.getByText("Test release").waitFor();
  const installations = () => page.evaluate(() =>
    window.fixture.calls.filter((c) => c.cmd === "install_update").map((c) => c.args.version),
  );
  assert.deepEqual(await installations(), []);
  await settingButton("安装并重启").click();
  await dialog.getByText("下载或签名验证失败，已取消安装。").waitFor();
  assert.deepEqual(await installations(), ["9.9.9"]);
  console.log("Update checks passed: single button, current, available, explicit installation, signature failure.");
  await page.getByLabel("关闭设置").click();
  await dialog.waitFor({ state: "hidden" });
  await page.locator(".notice").waitFor({ state: "hidden", timeout: 5000 });
  await page.waitForFunction(() => {
    const footer = document.querySelector("footer").getBoundingClientRect();
    return footer.bottom <= innerHeight;
  });
  await page.evaluate(() => window.fixture.normalScreen());
  await page.keyboard.press("Control+Shift+n");
  await page.getByLabel("提问输入框").fill("流式滚动测试");
  await page.getByLabel("发送消息", { exact: true }).click();
  assert.equal(await page.evaluate(() => window.fixture.task().thinking), true);
  await page
    .getByRole("listbox", { name: "最近对话" })
    .waitFor({ state: "hidden" });
  await page.evaluate(() => window.fixture.stream("", 1, "先分析问题。"));
  await page.locator(".reasoning[open]").waitFor();
  await page.getByText("先分析问题。", { exact: true }).waitFor();
  assert.equal(await page.locator(".markdown .response-loading").count(), 0);
  await page.evaluate(() =>
    window.fixture.stream("", 2, "先分析问题。然后比较方案。"),
  );
  await page.getByText("先分析问题。然后比较方案。", { exact: true }).waitFor();
  await page.locator(".reasoning summary").click();
  const generatingHideCount = await hideCount();
  await page.evaluate(() => window.fixture.blur());
  assert.equal(
    await hideCount(),
    generatingHideCount,
    "Streaming generation should stay visible after focus loss",
  );
  await page.evaluate(() =>
    window.fixture.stream("", 3, "先分析问题。然后比较方案。最后检查结果。"),
  );
  assert.equal(
    await page.locator(".reasoning").getAttribute("open"),
    null,
    "Streaming must preserve manual collapse",
  );
  const scroller = page.locator(".message-scroll [data-virtuoso-scroller]");
  await scroller.waitFor();
  for (let i = 1; i <= 30; i++) {
    await page.evaluate(
      (i) =>
        window.fixture.stream(
          Array.from(
            { length: i * 3 },
            (_, j) => "流式段落 " + j + "：这是同一条消息不断增加的内容。",
          ).join("\n\n"),
          i,
        ),
      i,
    );
    await page.waitForTimeout(20);
  }
  await page.waitForFunction(() => {
    const e = document.querySelector(
      ".message-scroll [data-virtuoso-scroller]",
    );
    return e && e.scrollHeight - e.clientHeight - e.scrollTop < 5;
  });
  await scroller.hover();
  await page.mouse.wheel(0, -400);
  await page.getByRole("button", { name: "回到底部" }).waitFor();
  await page.waitForTimeout(100);
  const top = await scroller.evaluate((el) => el.scrollTop);
  await page.evaluate(() =>
    window.fixture.stream(
      Array.from(
        { length: 150 },
        (_, j) => "流式段落 " + j + "：用户向上阅读时不应被拉回底部。",
      ).join("\n\n"),
      31,
    ),
  );
  await page.waitForTimeout(150);
  assert.ok(
    Math.abs((await scroller.evaluate((el) => el.scrollTop)) - top) < 10,
  );
  await page.getByRole("button", { name: "回到底部" }).click();
  await page.waitForFunction(() => {
    const e = document.querySelector(
      ".message-scroll [data-virtuoso-scroller]",
    );
    return e.scrollHeight - e.clientHeight - e.scrollTop < 5;
  });
  await page.evaluate(() =>
    window.fixture.stream(
      Array.from(
        { length: 200 },
        (_, j) => "流式段落 " + j + "：回到底部之后继续跟随。",
      ).join("\n\n"),
      32,
    ),
  );
  await page.waitForFunction(() => {
    const e = document.querySelector(
      ".message-scroll [data-virtuoso-scroller]",
    );
    return e.scrollHeight - e.clientHeight - e.scrollTop < 5;
  });
  const { frames: streamMotion, content: streamedText } =
    await scroller.evaluate(async (el) => {
      let sampling = true;
      const frames = [];
      const sample = () => {
        frames.push({
          top: el.scrollTop,
          bottom: el.scrollHeight - el.clientHeight,
        });
        if (sampling) requestAnimationFrame(sample);
      };
      sample();
      let content = Array.from(
        { length: 200 },
        (_, j) => "流式段落 " + j + "：回到底部之后继续跟随。",
      ).join("\n\n");
      for (let seq = 33; seq <= 36; seq++) {
        content += "\n\n新增正文第一段。\n\n新增正文第二段。";
        await window.fixture.stream(content, seq);
        await new Promise((resolve) => setTimeout(resolve, 80));
      }
      await new Promise((resolve) => setTimeout(resolve, 520));
      sampling = false;
      return { frames, content };
    });
  const motionSteps = streamMotion
    .slice(1)
    .map((frame, index) => frame.top - streamMotion[index].top);
  const largestGrowth = Math.max(
    ...streamMotion
      .slice(1)
      .map((frame, index) => frame.bottom - streamMotion[index].bottom),
  );
  assert.ok(largestGrowth > 20, "Replay must grow the real scroll region");
  assert.ok(
    motionSteps.every((step) => step >= -1),
    "Append-only streaming must not bounce upward",
  );
  assert.ok(
    motionSteps.filter((step) => step > 0).length > 8,
    "Streaming movement must span multiple paint frames",
  );
  assert.ok(
    Math.max(...motionSteps) < largestGrowth * 0.8,
    `Scroll must not jump by an entire chunk: ${Math.max(...motionSteps)} of ${largestGrowth}px`,
  );
  assert.ok(
    streamMotion.at(-1).bottom - streamMotion.at(-1).top < 2,
    "Smooth following must reach the true bottom",
  );
  await scroller.hover();
  await page.mouse.wheel(0, -14);
  await page.getByRole("button", { name: "回到底部" }).waitFor();
  await page.waitForFunction(() => {
    const el = document.querySelector("[data-virtuoso-scroller]");
    return el.scrollHeight - el.clientHeight - el.scrollTop > 5;
  });
  const pausedNearBottom = await scroller.evaluate((el) => el.scrollTop);
  await page.evaluate(
    (previous) =>
      window.fixture.stream(previous + "\n\n往上阅读期间新增一段回答。", 37),
    streamedText,
  );
  await page.waitForTimeout(160);
  assert.ok(
    Math.abs(
      (await scroller.evaluate((el) => el.scrollTop)) - pausedNearBottom,
    ) <= 2,
    "A small upward scroll must pause automatic following too",
  );
  await page.mouse.wheel(0, 500);
  await page
    .getByRole("button", { name: "回到底部" })
    .waitFor({ state: "hidden" });
  console.log(
    `Smooth stream: ${motionSteps.filter((step) => step > 0).length} moving frames, largest scroll step ${Math.max(...motionSteps)}px for a ${largestGrowth}px chunk.`,
  );
  await page.screenshot({ path: ".artifacts/fix-stream-bottom.png" });
  await page.evaluate(() => {
    const t = window.fixture.task();
    return window.fixture.event({
      kind: "completed",
      provider: t.provider,
      conversationId: t.conversationId,
      requestId: t.requestId,
    });
  });
  const delayedImageData = await page.evaluate(() => {
    window.fixture.holdImage();
    const canvas = document.createElement("canvas");
    canvas.width = 480;
    canvas.height = 360;
    const context = canvas.getContext("2d");
    context.fillStyle = "#556baa";
    context.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  const delayedImageName = "延迟加载的图片.png";
  await page.getByLabel("添加图片", { exact: true }).setInputFiles({
    name: delayedImageName,
    mimeType: "image/png",
    buffer: Buffer.from(delayedImageData, "base64"),
  });
  await page.locator(".attachment-strip img").waitFor();
  await page.getByLabel("发送消息", { exact: true }).click();
  await page.waitForFunction(
    (name) =>
      window.fixture.calls.some(
        (call) => call.cmd === "read_attachment" && call.args.path === name,
      ),
    delayedImageName,
  );
  await page.waitForFunction(() => {
    const el = document.querySelector("[data-virtuoso-scroller]");
    return (
      el.scrollHeight - el.clientHeight - el.scrollTop < 2 ||
      !!document.querySelector(".bottom-button")
    );
  });
  assert.equal(
    await page.locator(".bottom-button").count(),
    0,
    "Sending an image should start following immediately",
  );
  await scroller.evaluate((el) => {
    // Reproduce the virtualizer writing an earlier offset during row remeasurement.
    el.scrollTop -= 80;
    window.fixture.releaseImage();
  });
  await page.locator(".message-image").waitFor();
  await page.waitForFunction(
    () => document.querySelector(".message-image")?.naturalHeight === 360,
  );
  const sentImage = page.getByRole("img", { name: delayedImageName });
  await page.waitForFunction((name) => {
    const view = document.querySelector("[data-virtuoso-scroller]");
    const img = [...view.querySelectorAll(".message-image")].find(
      (image) => image.alt === name,
    );
    if (!img) return false;
    const box = img.getBoundingClientRect();
    const viewport = view.getBoundingClientRect();
    return box.top >= viewport.top && box.bottom <= viewport.bottom;
  }, delayedImageName);
  assert.ok(
    await sentImage.isVisible(),
    "The sent image must be visible before a reply arrives",
  );
  assert.equal(await page.locator(".bottom-button").count(), 0);
  await page.evaluate(() => window.fixture.stream("已看到了这张图片。", 1));
  await page.waitForFunction(() => {
    const el = document.querySelector("[data-virtuoso-scroller]");
    return (
      el.scrollHeight - el.clientHeight - el.scrollTop < 2 ||
      !!document.querySelector(".bottom-button")
    );
  });
  assert.equal(
    await page.locator(".bottom-button").count(),
    0,
    "A resize correction during image loading must not pause following",
  );
  const imageReply = page.getByText("已看到了这张图片。", { exact: true });
  assert.equal(
    await imageReply.evaluate((reply) => {
      const view = reply
        .closest("[data-virtuoso-scroller]")
        .getBoundingClientRect();
      const box = reply.getBoundingClientRect();
      return box.top >= view.top && box.bottom <= view.bottom;
    }),
    true,
    "The response to the image must be visible inside the scroll area",
  );
  await page.evaluate(() => {
    const t = window.fixture.task();
    return window.fixture.event({ ...t, kind: "completed" });
  });
  await page.getByLabel("提问输入框").fill("思考流排版回归");
  await page.getByLabel("发送消息", { exact: true }).click();
  const thoughts = Array.from(
    { length: 14 },
    (_, index) =>
      `${index + 1}. **分析步骤 ${index + 1}**：检查前提、细节与可能的例外。\n   - 先确认当前记录，再继续推导。`,
  ).join("\n");
  const unfinishedThought = `${thoughts}\n\n[核对来源](https://example.com/${"streaming-path/".repeat(42)}`;
  await page.evaluate(
    (text) => window.fixture.stream("", 1, text),
    unfinishedThought,
  );
  await page.getByText(/\[核对来源\]\(https:\/\/example\.com/).waitFor();
  await page.waitForFunction(() => {
    const el = document.querySelector("[data-virtuoso-scroller]");
    return el.scrollHeight - el.clientHeight - el.scrollTop < 2;
  });
  const completedThought = unfinishedThought + ")。";
  const thoughtMotion = await scroller.evaluate(async (el, text) => {
    const frames = [];
    const measure = () =>
      frames.push({ top: el.scrollTop, extent: el.scrollHeight });
    measure();
    await window.fixture.stream("", 2, text);
    const end = performance.now() + 350;
    while (performance.now() < end) {
      await new Promise(requestAnimationFrame);
      measure();
    }
    return frames;
  }, completedThought);
  await page.getByRole("link", { name: "核对来源", exact: true }).waitFor();
  const largestThoughtRetreat = Math.max(
    ...thoughtMotion
      .slice(1)
      .map((frame, index) => thoughtMotion[index].top - frame.top),
  );
  assert.ok(
    largestThoughtRetreat < 2,
    `Completing a Markdown fragment in thinking must not scroll upward ${largestThoughtRetreat}px`,
  );
  assert.ok(
    thoughtMotion.every((frame) => frame.extent >= thoughtMotion[0].extent - 1),
    "During thinking, a more compact Markdown layout must not shorten the scroll area",
  );
  assert.equal(await page.locator(".bottom-button").count(), 0);
  const currentThought = page.locator(".reasoning").filter({ hasText: "核对来源" });
  await page.evaluate(
    (text) => window.fixture.stream("  \n", 3, text),
    completedThought,
  );
  assert.equal(await currentThought.getAttribute("open"), "", "Whitespace is not answer text");
  await page.evaluate(
    (text) => window.fixture.stream("开始展示正文。", 4, text),
    completedThought,
  );
  const thoughtReply = page.getByText("开始展示正文。", { exact: true });
  await thoughtReply.waitFor();
  assert.equal(await currentThought.getAttribute("open"), null);
  // Shrinking the footer brings older virtual rows back into view. Allow
  // their measurements and the existing scroll-follow animation to settle.
  await page.waitForFunction(() => {
    const el = document.querySelector("[data-virtuoso-scroller]");
    return el.scrollHeight - el.clientHeight - el.scrollTop < 2;
  }, undefined, { timeout: 1500 });
  assert.ok(
    await thoughtReply.evaluate((reply) => {
      const viewport = reply
        .closest("[data-virtuoso-scroller]")
        .getBoundingClientRect();
      const text = reply.getBoundingClientRect();
      return text.top >= viewport.top && text.bottom <= viewport.bottom;
    }),
    "The first answer text must stay visible after thinking compacts",
  );
  assert.equal(
    await currentThought.evaluate((node) => node.closest(".message").style.minHeight),
    "",
    "Auto-collapse must remove reserved thinking height",
  );
  await currentThought.locator("summary").click();
  await page.getByRole("link", { name: "核对来源", exact: true }).waitFor();
  await page.evaluate(
    (text) => window.fixture.stream("开始展示正文。继续输出。", 5, text),
    completedThought,
  );
  await page.getByText("开始展示正文。继续输出。", { exact: true }).waitFor();
  assert.equal(await currentThought.getAttribute("open"), "", "A manual reopen survives later tokens");
  await page.evaluate(() => {
    const t = window.fixture.task();
    return window.fixture.event({ ...t, kind: "completed" });
  });
  await page.waitForFunction(() => {
    const source = [...document.querySelectorAll(".reasoning a")].find(
      (link) => link.textContent === "核对来源",
    );
    const card = source?.closest(".message");
    return card?.style.minHeight === "" && card.getAnimations().length === 0;
  });
  assert.equal(await currentThought.getAttribute("open"), "", "Completion keeps a manual reopen");
  console.log(
    `Thinking stream: nested Markdown completed with a ${largestThoughtRetreat}px maximum backward step.`,
  );
  await page.getByLabel("提问输入框").fill("保留在 DeepSeek 的草稿");
  await page.getByRole("button", { name: "DeepSeek", exact: true }).click();
  await page.getByRole("menuitem", { name: "千问", exact: true }).click();
  await page.getByRole("button", { name: "千问", exact: true }).waitFor();
  assert.equal(await page.locator("[aria-selected=true]").count(), 0);
  assert.equal(await page.getByLabel("提问输入框").inputValue(), "");
  await page.evaluate(() =>
    window.fixture.event({
      kind: "connection",
      provider: "deepseek",
      status: "restricted",
      detail: "测试：DeepSeek 已暂停",
    }),
  );
  assert.equal(
    (await page.locator("footer .connection").innerText()).trim(),
    "登录状态待确认",
  );
  assert.ok(await page.getByLabel("添加图片", { exact: true }).isEnabled());
  const image = {
    name: "千问图片.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j5XkAAAAASUVORK5CYII=",
      "base64",
    ),
  };
  await page.getByLabel("添加图片", { exact: true }).setInputFiles(image);
  await page.locator(".attachment-strip img").first().waitFor();
  await page.getByLabel("提问输入框").evaluate((input, data) => {
    const clipboard = new DataTransfer();
    clipboard.items.add(
      new File(
        [Uint8Array.from(atob(data), (c) => c.charCodeAt(0))],
        "粘贴图片.png",
        { type: "image/png" },
      ),
    );
    input.dispatchEvent(
      new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: clipboard,
      }),
    );
  }, image.buffer.toString("base64"));
  await page.waitForFunction(
    () => document.querySelectorAll(".attachment-strip img").length === 2,
  );
  await page.getByLabel("提问输入框").fill("千问路由测试");
  const before = await page.evaluate(
    () =>
      window.fixture.calls.filter(
        (c) => c.cmd === "engine_call" && c.args.method === "send",
      ).length,
  );
  await page.getByLabel("发送消息", { exact: true }).evaluate((b) => {
    b.click();
    b.click();
  });
  await page.waitForFunction(
    () => window.fixture.task()?.provider === "qianwen",
  );
  const task = await page.evaluate(() => window.fixture.task());
  assert.equal(task.provider, "qianwen");
  assert.equal(task.attachments.length, 2);
  assert.equal(task.attachments[0].name, image.name);
  assert.ok(
    !task.attachments[0].preview,
    "IPC sends the local attachment path rather than a duplicate base64 payload",
  );
  assert.ok(!task.remoteConversationId);
  assert.equal(
    await page.evaluate(
      () =>
        window.fixture.calls.filter(
          (c) => c.cmd === "engine_call" && c.args.method === "send",
        ).length,
    ),
    before + 1,
  );
  await page
    .locator(".message.user .delivery-status")
    .filter({ hasText: "发送中" })
    .waitFor();
  for (const phase of [
    "connecting",
    "navigating",
    "mode",
    "input",
    "submitting",
  ]) {
    await page.evaluate(
      (phase) =>
        window.fixture.event({
          ...window.fixture.task(),
          kind: "progress",
          phase,
        }),
      phase,
    );
    assert.equal(
      (await page.locator(".message.user .delivery-status").innerText()).trim(),
      "发送中",
    );
    assert.equal(
      await page.locator(".delivery-status svg.loading-indicator").count(),
      1,
    );
    assert.equal(
      (await page.locator(".response-loading").innerText()).trim(),
      "",
    );
    assert.equal(
      await page.locator(".response-loading svg.loading-indicator").count(),
      1,
    );
  }
  await page.evaluate(async () => {
    const task = window.fixture.task();
    await window.fixture.event({ ...task, kind: "submitted" });
    await window.fixture.event({ ...task, kind: "progress", phase: "waiting" });
  });
  assert.equal(await page.locator(".message.user .delivery-status").count(), 0);
  assert.equal(
    (await page.locator(".response-loading").innerText()).trim(),
    "",
  );
  assert.equal(
    await page.locator(".response-loading svg.loading-indicator").count(),
    1,
  );
  assert.ok(
    !(
      (await page.locator(".app-shell").count())
        ? await page.locator(".app-shell").innerText()
        : await page.locator("body").innerText()
    ).includes("等待官网响应"),
  );
  await page.evaluate(() => {
    const t = window.fixture.task();
    return window.fixture.event({
      kind: "error",
      provider: "qianwen",
      conversationId: t.conversationId,
      requestId: t.requestId,
      status: "not_sent",
      detail: "官网输入框未就绪，未发送。",
    });
  });
  await page.waitForFunction(
    () => document.querySelector("textarea").value === "千问路由测试",
  );
  await page.locator(".attachment-strip img").first().waitFor();
  assert.equal(await page.locator(".attachment-strip img").count(), 2);
  await page
    .locator(".message.user .delivery-status")
    .filter({ hasText: "未发送" })
    .waitFor();
  await page.getByLabel("发送消息", { exact: true }).click();
  await page.waitForFunction(
    () =>
      window.fixture.calls.filter(
        (c) => c.cmd === "engine_call" && c.args.method === "send",
      ).length >= 3,
  );
  assert.equal(
    await page.locator(".message.user").count(),
    1,
    "Retrying an unsent question should reuse its bubble",
  );
  assert.equal(
    (await page.evaluate(() => window.fixture.task())).attachments[0].id,
    task.attachments[0].id,
  );
  await page.evaluate(() => {
    const t = window.fixture.task();
    return window.fixture.event({
      kind: "submitted",
      provider: "qianwen",
      conversationId: t.conversationId,
      requestId: t.requestId,
    });
  });
  await page
    .locator(".message.user .delivery-status")
    .waitFor({ state: "hidden" });
  await page.evaluate(() => {
    const t = window.fixture.task();
    return window.fixture.event({
      kind: "delta",
      provider: "qianwen",
      conversationId: t.conversationId,
      requestId: t.requestId,
      seq: 1,
      content: "千问测试回答",
    });
  });
  await page.locator(".message-role").filter({ hasText: "千问" }).waitFor();
  await page.evaluate(() =>
    window.fixture.event({ ...window.fixture.task(), kind: "completed" }),
  );
  await page
    .getByLabel("停止生成", { exact: true })
    .waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "最近对话", exact: true }).click();
  await page.getByRole("option").filter({ hasText: "流式滚动测试" }).click();
  await page.getByRole("button", { name: "DeepSeek", exact: true }).waitFor();
  assert.equal(
    await page.getByLabel("提问输入框").inputValue(),
    "保留在 DeepSeek 的草稿",
  );
  console.log(
    "Provider UI passed: Qianwen selection, draft isolation, provider-scoped connection events, request routing and double-submit protection.",
  );
  await page.getByRole("button", { name: "DeepSeek", exact: true }).click();
  await page.getByRole("menuitem", { name: "豆包", exact: true }).click();
  await page.getByRole("button", { name: "豆包", exact: true }).waitFor();
  await page.waitForFunction(() =>
    window.fixture.calls.some(
      (c) =>
        c.cmd === "engine_call" &&
        c.args.method === "warm" &&
        c.args.params.provider === "doubao",
    ),
  );
  assert.equal(await page.getByLabel("提问输入框").inputValue(), "");
  assert.ok(
    await page
      .locator('.provider-button .provider-logo[data-provider="doubao"]')
      .isVisible(),
  );
  assert.ok(await page.getByTitle("对应豆包官网的专家模式").isVisible());
  await page.evaluate(() =>
    window.fixture.event({
      kind: "connection",
      provider: "doubao",
      status: "needs_login",
      detail: "请连接豆包并完成网页登录。",
    }),
  );
  await footer.getByText("未登录", { exact: true }).waitFor();
  assert.equal(await page.locator(".notice").count(), 0);
  const prompt = page.getByLabel("提问输入框");
  await prompt.fill("豆包接入测试");
  assert.ok(await page.getByLabel("发送消息", { exact: true }).isEnabled());
  await page.evaluate(() => window.fixture.holdLogin());
  const login = footer.getByRole("button", { name: "登录 豆包", exact: true });
  await login.click();
  await footer.getByText("请在浏览器完成登录", { exact: true }).waitFor();
  assert.equal(await page.locator(".notice").count(), 0);
  assert.equal(await login.count(), 0);
  await page.evaluate(() => window.fixture.releaseLogin());
  await footer.getByText("已登录", { exact: true }).waitFor();
  assert.equal(await login.count(), 0);
  assert.equal(await page.locator(".notice").count(), 0);
  assert.equal(await prompt.inputValue(), "豆包接入测试");
  assert.notEqual(await page.evaluate(() => window.fixture.task()?.provider), "doubao",
    "Signing in from the footer alone must not send the draft");
  await page.evaluate(() => {
    window.fixture.holdLogin();
    return window.fixture.event({kind:"connection", provider:"doubao", status:"needs_login"});
  });
  await footer.getByText("未登录", { exact: true }).waitFor();
  await page
    .getByLabel("添加图片", { exact: true })
    .setInputFiles({ ...image, name: "豆包图片.png" });
  await page.locator(".attachment-strip img").waitFor();
  await page.getByLabel("提问输入框").fill("豆包接入测试");
  await page.getByLabel("发送消息", { exact: true }).click();
  await footer.getByText("请在浏览器登录，成功后自动发送").waitFor();
  await page.evaluate(() => window.fixture.blur());
  await prompt.press("Enter");
  assert.notEqual(await page.evaluate(() => window.fixture.task()?.provider), "doubao");
  await page.evaluate(() => window.fixture.releaseLogin());
  await page.waitForFunction(
    () => window.fixture.task()?.provider === "doubao",
  );
  const doubaoTurn = await page.evaluate(() => window.fixture.task());
  assert.equal(doubaoTurn.text, "豆包接入测试");
  assert.equal(doubaoTurn.loginIfNeeded, false);
  assert.equal(await page.evaluate(() => window.fixture.calls.filter(
    c => c.args.method === "send" && c.args.params.provider === "doubao").length), 1);
  const savedDraftIds = await page.evaluate(() => window.fixture.calls
    .filter(c => c.cmd === "save_conversation" && c.args.conversation.draft === "豆包接入测试")
    .map(c => c.args.conversation.id));
  assert.deepEqual(savedDraftIds, [doubaoTurn.conversationId]);
  assert.equal(
    (await page.evaluate(() => window.fixture.task())).attachments[0].name,
    "豆包图片.png",
  );
  await page
    .locator(".message.user .delivery-status")
    .filter({ hasText: "发送中" })
    .waitFor();
  await page.evaluate(() =>
    window.fixture.event({
      ...window.fixture.task(),
      kind: "progress",
      phase: "submitting",
    }),
  );
  await page
    .locator(".message.user .delivery-status")
    .filter({ hasText: "发送中" })
    .waitFor();
  await page.evaluate(async () => {
    const task = window.fixture.task();
    await window.fixture.event({
      kind: "connection",
      provider: "qianwen",
      status: "restricted",
    });
    await window.fixture.event({
      kind: "connection",
      provider: "doubao",
      status: "ready",
    });
    await window.fixture.event({ ...task, kind: "submitted" });
    await window.fixture.event({
      ...task,
      kind: "delta",
      seq: 1,
      content: "",
      reasoning: "",
      reasoningTitle: "正在思考",
    });
  });
  assert.equal(
    (await page.locator("footer .connection").innerText()).trim(),
    "已登录",
  );
  await page.locator(".message-role").filter({ hasText: "豆包" }).waitFor();
  assert.equal(
    await page
      .locator('.message.assistant .provider-logo[data-provider="doubao"]')
      .count(),
    1,
  );
  assert.ok(
    await page
      .locator(".provider-logo")
      .evaluateAll((nodes) =>
        nodes.every((img) => img.complete && img.naturalWidth > 0),
      ),
  );
  assert.equal(await page.locator(".reasoning").getAttribute("open"), "");
  await page
    .locator(".reasoning summary")
    .filter({ hasText: "正在思考" })
    .waitFor();
  await page.locator(".reasoning summary").click();
  await page.locator(".reasoning:not([open])").waitFor();
  await page.locator(".reasoning summary").click();
  await page.locator(".reasoning[open]").waitFor();
  await page.evaluate(async () => {
    const task = window.fixture.task();
    await window.fixture.event({
      ...task,
      kind: "delta",
      seq: 2,
      content: "豆包回复正文",
      reasoning:
        "豆包正在思考。\n\n> 搜索 1 个关键词，参考 6 篇资料\n>\n> 关键词：示例天气\n>\n> [天气来源](https://weather.example/forecast)",
      reasoningTitle: "已完成思考，参考 6 篇资料",
    });
    await window.fixture.event({
      ...task,
      kind: "completed",
      remoteConversationId: "doubao-A",
    });
  });
  await page.getByText("豆包回复正文", { exact: true }).waitFor();
  assert.equal(await page.locator(".reasoning[open]").count(), 0,
    "A manual reopen while thinking still collapses at answer start");
  await page.locator(".reasoning summary").click();
  await page
    .locator(".reasoning blockquote")
    .filter({ hasText: "搜索 1 个关键词，参考 6 篇资料" })
    .waitFor();
  await page
    .locator(".reasoning summary")
    .filter({ hasText: "已完成思考，参考 6 篇资料" })
    .waitFor();
  await page.getByLabel("提问输入框").fill("豆包继续对话");
  const userRowsBeforeSend = await page.locator(".message.user").count();
  await page.evaluate(() => window.fixture.holdConversation());
  await page.getByLabel("发送消息", { exact: true }).click();
  assert.equal(
    await page.locator(".reasoning[open]").count(),
    0,
    "Previous thinking must close before the pending save/new user row",
  );
  assert.equal(await page.locator(".message.user").count(), userRowsBeforeSend);
  await page.evaluate(() => window.fixture.releaseConversation());
  await page.waitForFunction(
    () => window.fixture.task()?.text === "豆包继续对话",
  );
  assert.equal(
    (await page.evaluate(() => window.fixture.task())).remoteConversationId,
    "doubao-A",
  );
  await page.evaluate(() =>
    window.fixture.event({
      ...window.fixture.task(),
      kind: "delta",
      seq: 1,
      content: "",
      reasoning: "新一轮思考内容",
    }),
  );
  await page
    .locator(".reasoning[open]")
    .filter({ hasText: "新一轮思考内容" })
    .waitFor();
  assert.equal(await page.locator(".reasoning[open]").count(), 1);
  const timestamps = await page.evaluate(() => {
    const c = window.fixture.calls
      .filter((c) => c.cmd === "save_conversation")
      .at(-1).args.conversation;
    return c.messages.slice(-2).map((m) => m.createdAt);
  });
  assert.ok(
    timestamps.every(
      (t) => Number.isFinite(t) && Math.abs(t - Date.now()) < 30000,
    ),
  );
  await page.evaluate(async () => {
    const task = window.fixture.task();
    await window.fixture.event({
      ...task,
      kind: "error",
      status: "not_sent",
      detail: "测试未发送",
      pageIssue: {
        image: document
          .createElement("canvas")
          .toDataURL("image/jpeg")
          .split(",")[1],
      },
    });
  });
  await page.waitForFunction(
    () => document.querySelector("textarea").value === "豆包继续对话",
  );
  await page.locator(".page-thumbnail").click();
  await page.locator(".page-recovery dialog[open] img").waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".page-recovery dialog").waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "打开网页处理" }).click();
  await page.waitForFunction(() =>
    window.fixture.calls.some(
      (c) =>
        c.args.method === "showPage" && c.args.params.provider === "doubao",
    ),
  );
  await page
    .locator(".page-recovery")
    .getByRole("button", { name: "重新检查" })
    .click();
  await page.locator(".page-recovery").waitFor({ state: "hidden" });
  assert.equal(
    await page.getByLabel("提问输入框").inputValue(),
    "豆包继续对话",
  );
  await page.reload();
  await page.getByRole("button", { name: "豆包", exact: true }).waitFor();
  console.log(
    "Doubao UI passed: provider selection/persistence, draft isolation, images, pending delivery, reasoning/answer stream, provider-scoped status and remote conversation continuation.",
  );
  // The Windows reduced-motion setting previously froze the canvas and skipped the fade.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const closeAnimation = page.getByRole("button", {
    name: "关闭动画",
    exact: true,
  });
  assert.equal(await closeAnimation.count(), 0);
  await prompt.fill("明天成都天气怎么样？");
  await prompt.press("Enter");
  await page.waitForFunction(
    () => window.fixture.task()?.text === "明天成都天气怎么样？",
  );
  const scene = page.locator(".scene-sky");
  await page.evaluate(() => window.fixture.stream("", 1, "可能有雷雨。"));
  await page.locator(".reasoning").filter({ hasText: "可能有雷雨" }).waitFor();
  assert.equal(await scene.count(), 0);
  await page.evaluate(() => window.fixture.stream("明天成都有小雨。", 2));
  await page.locator('[data-scene="rain"][data-ready]').waitFor();
  const bars = page.locator(".conversation-header, .history-panel, footer");
  const assertTransparentBars = async () => {
    const styles = await bars.evaluateAll((nodes) =>
      nodes.map((node) => {
        const css = getComputedStyle(node);
        return [
          css.backgroundColor,
          css.backgroundImage,
          getComputedStyle(node, "::before").backgroundImage,
          node.matches("header") ? css.borderBottomWidth : css.borderTopWidth,
        ];
      }),
    );
    assert.equal(styles.length, 3);
    for (const style of styles)
      assert.deepEqual(style, ["rgba(0, 0, 0, 0)", "none", "none", "1px"]);
  };
  await assertTransparentBars();
  await page.waitForFunction(
    () => {
      const opacity = Number(
        getComputedStyle(document.querySelector(".scene-sky")).opacity,
      );
      return opacity > 0.05 && opacity < 0.9;
    },
    undefined,
    { timeout: 2500 },
  );
  const frame = () =>
    scene.evaluate((canvas) => {
      const ctx = canvas.getContext("2d");
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let hash = 0;
      for (let i = 0; i < pixels.length; i += 64)
        hash = (hash * 31 + pixels[i]) | 0;
      return hash;
    });
  const firstFrame = await frame();
  await page.evaluate(() =>
    window.fixture.stream("明天成都有小雨。后天有雪。", 3),
  );
  await prompt.fill("下一条草稿");
  await page.waitForTimeout(350);
  assert.notEqual(await frame(), firstFrame);
  await page.waitForTimeout(10200);
  assert.equal(await scene.getAttribute("data-scene"), "rain");
  assert.equal(await scene.evaluate((c) => getComputedStyle(c).opacity), "1");
  const lateFrame = await frame();
  await page.waitForTimeout(350);
  assert.notEqual(await frame(), lateFrame);
  await closeAnimation.click();
  await page.waitForFunction(
    () => {
      const sky = document.querySelector(".scene-sky");
      return sky && Number(getComputedStyle(sky).opacity) < 0.95;
    },
    undefined,
    { timeout: 1200 },
  );
  await scene.waitFor({ state: "detached", timeout: 1500 });
  assert.equal(await closeAnimation.count(), 0);
  await page.evaluate(async () => {
    await window.fixture.stream("明天成都有小雨。后天有雪。注意保暖。", 4);
    await window.fixture.event({ ...window.fixture.task(), kind: "completed" });
  });
  await page.getByLabel("发送消息", { exact: true }).waitFor();
  assert.equal(await scene.count(), 0);
  assert.equal(await prompt.inputValue(), "下一条草稿");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await prompt.fill("春节快乐！");
  await prompt.press("Enter");
  await page.waitForFunction(
    () => window.fixture.task()?.text === "春节快乐！",
  );
  await page.evaluate(() => window.fixture.stream("新春快乐！", 1));
  await page.locator('[data-scene="spring-festival"]').waitFor();
  await page.evaluate(() =>
    window.fixture.event({ ...window.fixture.task(), kind: "completed" }),
  );
  await prompt.fill("继续聊聊");
  await prompt.press("Enter");
  await page.waitForFunction(() => window.fixture.task()?.text === "继续聊聊");
  await page.evaluate(() => window.fixture.stream("好的。", 1));
  await page.waitForTimeout(500);
  assert.equal(await scene.getAttribute("data-scene"), "spring-festival");
  await page.getByRole("button", { name: "收起窗口", exact: true }).click();
  await scene.waitFor({ state: "detached" });
  await page.evaluate(() => window.fixture.show());
  await page.locator('[data-scene="spring-festival"]').waitFor();
  await page.getByRole("button", { name: /^新建对话 / }).click();
  await scene.waitFor({ state: "detached" });
  await page.evaluate(() => window.fixture.openReply("c1"));
  await page
    .locator(".conversation-title")
    .filter({ hasText: "历史对话 1" })
    .waitFor();
  await page.locator("[data-virtuoso-scroller]").first().waitFor();
  const scrollStyle = await page
    .locator("[data-virtuoso-scroller]")
    .first()
    .evaluate((el) => ({
      button: getComputedStyle(el, "::-webkit-scrollbar-button").display,
      track: getComputedStyle(el, "::-webkit-scrollbar-track").backgroundColor,
      thumb: getComputedStyle(el, "::-webkit-scrollbar-thumb").backgroundColor,
    }));
  assert.equal(scrollStyle.button, "none");
  assert.equal(scrollStyle.track, "rgba(0, 0, 0, 0)");
  assert.notEqual(scrollStyle.thumb, scrollStyle.track);
  console.log(
    "Scene UI passed: reduced-motion rain, fade-in/out, continued motion beyond 10 seconds, manual close, no replay, follow-up, hide/resume and new chat.",
  );
  const recoveredPage = await browser.newPage({
    locale: "zh-CN",
    viewport: { width: 744, height: 500 },
  });
  try {
    await recoveredPage.exposeFunction("resizeNativeFixture", async (size) =>
      recoveredPage.setViewportSize({
        width: Math.round(size.width),
        height: Math.round(size.height),
      }),
    );
    await recoveredPage.goto(
      "http://127.0.0.1:1422/.artifacts/regression.html?recovery=1",
    );
    await recoveredPage
      .locator(".notice.error")
      .filter({ hasText: "恢复 29 条对话" })
      .waitFor();
    assert.ok(
      (await recoveredPage.locator(".notice").innerText()).includes(
        "/recovery/test/original",
      ),
    );
    await recoveredPage.waitForFunction(
      () =>
        document.querySelector("footer").getBoundingClientRect().bottom <=
        innerHeight,
    );
  } finally {
    await recoveredPage.close();
  }
  await page.reload();
  await page.locator("[data-history-id=c0]").click();
  await page.getByLabel("提问输入框").fill("原来的草稿");
  await page.getByLabel("深度思考").uncheck();
  const transfer=page.getByRole("button",{name:"交接对话"});
  await transfer.click();
  const modal=page.locator(".handoff-dialog");
  assert.equal(await modal.locator(".handoff-targets button").count(),2);
  assert.equal(await modal.locator(".handoff-intents button").count(),5);
  await modal.getByText("豆包",{exact:true}).click();
  await modal.getByText("自定义要求",{exact:true}).click();
  await modal.locator("textarea").fill("只检查接口设计");
  await page.screenshot({path:".artifacts/handoff-picker.png"});
  await page.evaluate(() => {
    window.fixture.pauseBeforeSummary = true;
    window.fixture.summaryCut = 30;
  });
  await modal.getByText("开始交接").click();
  await modal.locator("details:not([open]) summary").click();
  await modal.locator("details[open]").waitFor();
  await page.evaluate(() => window.fixture.startSummary());
  await modal.locator(".markdown h2").waitFor();
  assert.equal(await modal.locator("details[open]").count(),0);
  await modal.locator("summary").click();
  assert.equal(await modal.locator("details[open]").count(),1);
  const req = await page.evaluate(()=>window.fixture.calls.find(c=>c.args.method==="summarize").args.params);
  assert.equal(req.thinking,false);
  assert.ok(!req.transcript.includes("原来的草稿"));
  assert.ok(req.transcript.includes("问题 0"));
  assert.equal(req.provider, "deepseek");
  await modal.locator(".handoff-status").filter({hasText:"0–"}).waitFor();
  await page.evaluate(() => window.fixture.finishSummary());
  await modal.locator(".handoff-status").filter({hasText:"–100%"}).waitFor();
  await modal.locator(".markdown h2").waitFor();
  const nextSummary = await page.evaluate(() => window.fixture.calls
    .filter(c => c.args.method === "summarize")[1].args.params);
  assert.equal(nextSummary.transcript, req.transcript.slice(30));
  assert.ok(nextSummary.text.includes("第一段摘要"));
  assert.equal(nextSummary.provider, req.provider);
  assert.equal(nextSummary.thinking, req.thinking);
  assert.equal(await page.evaluate(() => window.fixture.task()), undefined);
  await page.screenshot({path:".artifacts/handoff-stream.png"});
  await page.evaluate(()=>window.fixture.finishSummary());
  await page.waitForFunction(()=>window.fixture.task()?.provider==="doubao");
  const sent=await page.evaluate(()=>window.fixture.task());
  assert.equal(sent.freshHandoff,true);
  assert.equal(sent.thinking,false);
  assert.ok(!sent.remoteConversationId && sent.conversationId!=="c0");
  assert.ok(sent.text.includes("只检查接口设计") && !sent.text.includes("内部思考内容"));
  assert.ok(sent.text.includes("讨论电商系统的设计") && !sent.text.includes("第一段摘要"));
  await page.evaluate(async()=>{
    const task=window.fixture.task();
    await window.fixture.stream("建议采用版本化接口。",1);
    await window.fixture.event({...task,kind:"completed"});
  });
  await page.locator(".handoff-card").waitFor();
  await page.screenshot({path:".artifacts/handoff-card.png"});
  await page.getByText("查看原对话").click();
  await page.waitForFunction(()=>document.querySelector(".composer textarea").value==="原来的草稿");
  assert.equal(await page.locator(".handoff-card").count(),0);
  await transfer.click();
  await modal.getByText("开始交接").click();
  await modal.locator(".markdown h2").waitFor();
  assert.equal((await modal.locator(".handoff-status").innerText()).includes("%"), false);
  await modal.getByText("取消").click();
  await page.evaluate(()=>window.fixture.finishSummary());
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(()=>window.fixture.calls.filter(c=>c.args.method==="send").length),1);
  console.log("Handoff UI passed: custom intent, draft, thinking, target message, source navigation and cancellation.");
  await page.evaluate(() => localStorage.setItem("quickask-provider", "deepseek"));
  await page.reload();
  await prompt.waitFor();
  const signInToSend = footer.getByText("请在浏览器登录，成功后自动发送");
  const markSignedOut = async () => {
    await page.evaluate(() => {
      window.fixture.holdLogin();
      return window.fixture.event({ kind:"connection", provider:"deepseek", status:"needs_login" });
    });
    await footer.getByText("未登录", { exact:true }).waitFor();
  };
  const callsFor = (method) => page.evaluate((name) => window.fixture.calls
    .filter(c => c.args.method === name).map(c => c.args.params), method);
  await markSignedOut();
  await prompt.press("Enter");
  assert.equal((await callsFor("login")).length, 0, "Empty messages do not open login");
  await prompt.fill("hello");
  await prompt.press("Shift+Enter");
  assert.equal((await callsFor("login")).length, 0);
  await prompt.fill("hello");
  await prompt.press("Enter");
  await signInToSend.waitFor();
  await prompt.press("Enter");
  assert.equal((await callsFor("login")).length, 1);
  assert.equal((await callsFor("send")).length, 0);
  await page.evaluate(() => window.fixture.releaseLogin("登录窗口已关闭。"));
  await footer.getByText("未登录", { exact:true }).waitFor();
  assert.equal(await prompt.inputValue(), "hello");
  assert.equal((await callsFor("send")).length, 0);
  await markSignedOut();
  await prompt.press("Enter");
  await signInToSend.waitFor();
  await page.evaluate(() => window.fixture.releaseLogin());
  await page.waitForFunction(() => window.fixture.task()?.text === "hello");
  assert.equal((await callsFor("send")).length, 1);
  assert.equal((await callsFor("send"))[0].provider, "deepseek");
  await page.evaluate(() => window.fixture.event({
    ...window.fixture.task(), kind:"completed", remoteConversationId:"thread-1"
  }));
  await markSignedOut();
  await prompt.fill("修改前");
  await prompt.press("Enter");
  await signInToSend.waitFor();
  await prompt.fill("修改后");
  await page.evaluate(() => window.fixture.releaseLogin());
  await page.getByText("对话或草稿已更改，已取消自动发送。").waitFor();
  assert.equal(await prompt.inputValue(), "修改后");
  assert.equal((await callsFor("send")).length, 1);
  await markSignedOut();
  await prompt.fill("");
  await page.getByLabel("添加图片", { exact: true }).setInputFiles(image);
  await page.locator(".attachment-strip img").waitFor();
  await prompt.press("Enter");
  await signInToSend.waitFor();
  await page.evaluate(() => window.fixture.releaseLogin());
  await page.waitForFunction(() => window.fixture.task()?.attachments.length === 1);
  const turns = await callsFor("send");
  assert.equal(turns.length, 2);
  assert.equal(turns[1].text, "");
  assert.equal(turns[1].attachments[0].name, image.name);
  assert.equal(turns[1].conversationId, turns[0].conversationId);
  assert.equal(turns[1].remoteConversationId, "thread-1");
  await page.evaluate(() => window.fixture.event({ ...window.fixture.task(), kind:"completed" }));
  await markSignedOut();
  await prompt.fill("保留在原对话");
  await prompt.press("Enter");
  await signInToSend.waitFor();
  await page.getByRole("button", { name: "最近对话", exact: true }).click();
  await page.locator("[data-history-id=c0]").click();
  await page.locator(".conversation-title").filter({hasText:"历史对话 0"}).waitFor();
  await page.evaluate(() => window.fixture.releaseLogin());
  await page.getByText("对话或草稿已更改，已取消自动发送。").waitFor();
  assert.equal((await callsFor("send")).length, 2);
  assert.equal(await prompt.inputValue(), "");
  console.log("Sign-in send passed: Enter, click, draft identity on blur, cancellation, edits, images and continuation.");
  await page.reload();
  await prompt.waitFor();
  const fence = "`".repeat(3);
  const host = await readFile("src-tauri/src/artifact-runner.html", "utf8");
  let mounts = 0;
  await page.route("http://qaartifact.localhost/runner", (route) => {
    mounts++;
    return route.fulfill({
      contentType: "text/html; charset=utf-8",
      headers: {
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-src 'none'; connect-src 'none'",
      },
      body: host,
    });
  });
  const html = `<!doctype html><html><title>交互演示</title><body style="margin:0;height:120px"><button onclick="this.textContent=Number(this.textContent)+1;document.body.style.height='1800px'">0</button><script>window.fixtureInjected=true</script></body></html>`;
  const artifact = fence + "quickask-artifact\n" + html + "\n" + fence;
  const artifactSwitch = dialog.getByRole("switch", { name: "Interactive Artifacts" });
  const openSettings = () => page.getByLabel("设置", { exact: true }).click();
  const dismissSettings = () => page.getByLabel("关闭设置").click();
  await openSettings();
  assert.equal(await artifactSwitch.isChecked(), false);
  await dismissSettings();
  await prompt.fill("默认设置下收到的作品");
  await prompt.press("Enter");
  await page.waitForFunction(() => !!window.fixture.task());
  assert.equal(await page.evaluate(() => window.fixture.task().interactiveArtifacts), false);
  await page.evaluate(async (content) => {
    await window.fixture.stream(content, 1);
    await window.fixture.event({ ...window.fixture.task(), kind: "completed" });
  }, artifact);
  await page.locator(".message.assistant pre").waitFor();
  assert.equal(mounts, 0, "A completed artifact must stay inert by default");
  await page.reload();
  await prompt.waitFor();
  await openSettings();
  await artifactSwitch.check();
  await page.waitForFunction(() => sessionStorage.getItem("artifacts") === "on");
  await dismissSettings();
  await page.reload();
  await prompt.waitFor();
  await openSettings();
  assert.equal(await artifactSwitch.isChecked(), true);
  await dismissSettings();
  await prompt.fill(artifact);
  await prompt.press("Enter");
  await page.waitForFunction(() => !!window.fixture.task());
  assert.equal(await page.evaluate(() => window.fixture.task().interactiveArtifacts), true);
  await page.evaluate((content) => window.fixture.stream(content, 1), artifact);
  await page.locator(".ia-building").waitFor();
  assert.equal(mounts, 0);
  await page.evaluate(
    (content) => window.fixture.stream(content, 2),
    artifact.slice(0, -3),
  );
  await page.evaluate(() =>
    window.fixture.event({ ...window.fixture.task(), kind: "completed" }),
  );
  await page.locator(".message.assistant pre").waitFor();
  assert.equal(mounts, 0, "An unfinished fence must not start a viewer");
  await prompt.fill("再做一个交互演示");
  await prompt.press("Enter");
  await page.waitForFunction(
    () => window.fixture.task()?.text === "再做一个交互演示",
  );
  await page.evaluate(
    async (content) => {
      await window.fixture.stream(content, 1);
      await window.fixture.event({
        ...window.fixture.task(),
        kind: "completed",
      });
    },
    artifact.replace("quickask-artifact", "html") + "\n\n" + artifact,
  );
  const expand = page.locator(".ia-expand:enabled");
  await expand.waitFor();
  const embedded = page.locator(".ia-slot iframe");
  const widget = page
    .frameLocator(".ia-slot iframe")
    .frameLocator("iframe")
    .locator("button");
  assert.equal(mounts, 1);
  assert.equal(await embedded.getAttribute("sandbox"), "allow-scripts");
  assert.equal(await page.evaluate(() => window.fixtureInjected), undefined);
  assert.equal(await widget.evaluate(() => window.origin), "null");
  await page.waitForFunction(
    () =>
      Math.abs(document.querySelector(".ia-slot iframe").clientHeight - 120) <
      2,
  );
  await widget.press("Enter");
  assert.equal(await widget.innerText(), "1");
  await page.waitForFunction(
    () => document.querySelector(".ia-slot iframe").clientHeight > 220,
  );
  const list = page.locator("[data-virtuoso-scroller]");
  const inlineSize = await embedded.boundingBox();
  assert.ok(
    inlineSize.height <= 560 &&
      inlineSize.height <= (await list.boundingBox()).height * 0.8 + 1,
  );
  await page.waitForFunction(() => {
    const list = document.querySelector("[data-virtuoso-scroller]");
    return list.scrollHeight - list.clientHeight - list.scrollTop < 2;
  });
  await list.evaluate(async (el) => {
    const bottom = el.scrollTop;
    for (let i = 0; i < 6; i++) {
      el.dispatchEvent(
        new WheelEvent("wheel", { deltaY: i % 2 ? -48 : 48, bubbles: true }),
      );
      el.scrollTop = bottom - (i % 2 ? 48 : 26);
      await new Promise(requestAnimationFrame);
    }
  });
  const controlsClear = await page.evaluate(() => {
    const slot = document
      .querySelector(".ia-slot iframe")
      .getBoundingClientRect();
    const bar = document.querySelector(".ia-bar").getBoundingClientRect();
    const button = document.querySelector(".bottom-button");
    const r = button.getBoundingClientRect();
    return (
      slot.top >= bar.bottom &&
      button.contains(
        document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
      )
    );
  });
  assert.ok(
    controlsClear,
    "The real DOM frame respects toolbar and return-to-bottom stacking",
  );
  await page.getByRole("button", { name: "回到底部" }).click();
  await page.locator(".bottom-button").waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "查看源码" }).click();
  assert.equal(await page.locator(".ia pre").innerText(), html);
  await page.getByRole("button", { name: "显示作品" }).click();
  await page.waitForTimeout(400);
  const geometry = () =>
    page.evaluate(async () => [
      innerWidth,
      innerHeight,
      await window.fixture.position(),
    ]);
  const beforeExpand = await geometry();
  async function expandAndWait() {
    await expand.click();
    await page.waitForFunction((width) => innerWidth > width, beforeExpand[0]);
    // Wait for the host transform before computing pointer coordinates inside
    // the two nested frames. The widget itself never changes position locally.
    await expand.evaluate((el) =>
      Promise.all(
        el
          .closest(".ia")
          .getAnimations()
          .map((a) => a.finished),
      ),
    );
  }
  await expandAndWait();
  assert.ok((await embedded.boundingBox()).width > inlineSize.width);
  assert.equal(await widget.innerText(), "1");
  await widget.click();
  assert.equal(await widget.innerText(), "2");
  await widget.press("Escape");
  await page.waitForFunction((width) => innerWidth === width, beforeExpand[0]);
  await page.waitForTimeout(200);
  assert.deepEqual(await geometry(), beforeExpand);
  assert.equal(await widget.innerText(), "2");
  await expandAndWait();
  await page.getByRole("button", { name: "退出沉浸模式" }).click();
  await page.waitForFunction((width) => innerWidth === width, beforeExpand[0]);
  assert.equal(mounts, 1, "Enlarging and restoring must not reload the iframe");
  assert.equal(await widget.innerText(), "2");
  await page.getByRole("button", { name: "停止运行" }).click();
  await page.locator(".ia-placeholder button").click();
  await expand.waitFor();
  assert.equal(mounts, 2);
  assert.equal(await widget.innerText(), "0");
  await page.waitForFunction(
    () =>
      Math.abs(document.querySelector(".ia-slot iframe").clientHeight - 120) <
      2,
  );
  await widget.evaluate(() => {
    document.body.style.height = "75vh";
  });
  await page.waitForFunction(
    () => document.querySelector(".ia-slot iframe").clientHeight > 220,
  );
  const elastic = await widget.evaluate(async () => {
    for (let i = 0; i < 8; i++) await new Promise(requestAnimationFrame);
    return [innerHeight, document.body.offsetHeight];
  });
  assert.ok(
    elastic[0] > 220 && Math.abs(elastic[0] * 0.75 - elastic[1]) < 2,
    "A viewport-relative animation must not feed back into an ever smaller iframe",
  );
  await widget.evaluate(() => {
    document.body.style.height = "144px";
  });
  await page.waitForFunction(
    () =>
      Math.abs(document.querySelector(".ia-slot iframe").clientHeight - 144) <
      2,
  );
  assert.equal(await page.evaluate(() => window.fixtureInjected), undefined);
  await openSettings();
  await artifactSwitch.uncheck();
  await page.waitForFunction(() => sessionStorage.getItem("artifacts") === "off");
  await embedded.waitFor({ state: "detached" });
  await dismissSettings();
  assert.equal(await page.locator(".ia-bar, .ia-slot, [data-artifacts]").count(), 0);
  assert.ok(await page.locator(".message.assistant pre").count() >= 2);
  console.log(
    "Interactive Artifacts passed: opt-in, persistence, sandbox, natural height, scroll, immersion, stateful restoration and opt-out.",
  );
  assert.deepEqual(errors, []);
  console.log(
    "Focus UI and existing regressions passed: history collapse/open/send, smooth downward transition, bounded native resizes, reasoning stream/default-open/manual-collapse, timed notice, compact composer/history, default thinking, bounded dialog, shortcut recording, streaming follow/pause/resume, mouse-only history selection.",
  );
} catch (error) {
  console.log(
    "Regression diagnostics:",
    await page?.evaluate(() => ({
      scrollers: [...document.querySelectorAll("[data-virtuoso-scroller]")].map(
        (e) => ({
          height: e.clientHeight,
          scroll: e.scrollTop,
          total: e.scrollHeight,
        }),
      ),
      body: document.body.innerText.slice(-1600),
      bottomButton: !!document.querySelector(".bottom-button"),
    })),
  );
  await page?.screenshot({ path: ".artifacts/fix-regression-failure.png" });
  throw error;
} finally {
  await browser.close();
  await server.close();
}
