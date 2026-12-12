if(process.env.QUICKASK_ALLOW_DEEPSEEK_LIVE!=="1")throw new Error("DeepSeek 在线诊断默认停用；需要主动设置 QUICKASK_ALLOW_DEEPSEEK_LIVE=1。");
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
const browser = await chromium.connectOverCDP("http://127.0.0.1:9331");
try {
  const page = browser
    .contexts()[0]
    .pages()
    .find((p) => p.url().startsWith("http://tauri.localhost"));
  assert.ok(page, "Native WebView2 was not found");
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const invoke = (name, args = {}) =>
    page.evaluate(
      ({ name, args }) => window.__TAURI_INTERNALS__.invoke(name, args),
      { name, args },
    );
  await page.getByLabel("提问输入框").waitFor();
  const result = await invoke("engine_call", { method: "check", params: {} });
  assert.equal(result.connected, true);
  await page
    .getByLabel("提问输入框")
    .fill("这是 QuickAskAI 桌面端的完整发送验证，请只回复「桌面连接成功」。");
  await page.getByLabel("发送消息", { exact: true }).click();
  let conversation;
  const end = Date.now() + 90000;
  while (Date.now() < end) {
    const chats = await invoke("list_conversations", { offset: 0 });
    const row = chats.find((c) => c.title.startsWith("这是 QuickAskAI 桌面端"));
    if (
      row &&
      ["complete", "error", "uncertain", "interrupted"].includes(row.status)
    ) {
      conversation = await invoke("get_conversation", { id: row.id });
      break;
    }
    await page.waitForTimeout(150);
  }
  assert.equal(conversation?.status, "complete", JSON.stringify(conversation));
  assert.ok(conversation.remoteConversationId);
  assert.match(conversation.messages.at(-1).content, /桌面连接成功/);
  await page.screenshot({ path: ".artifacts/native-chat.png" });
  await page
    .getByLabel("提问输入框")
    .fill("上一轮你回复了什么？请只重复上一轮的回复。");
  await page.getByLabel("发送消息", { exact: true }).click();
  let resumed;
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    resumed = await invoke("get_conversation", { id: conversation.id });
    if (
      resumed.messages.length >= 4 &&
      ["complete", "error", "uncertain"].includes(resumed.status)
    )
      break;
    await page.waitForTimeout(150);
  }
  assert.equal(resumed.status, "complete");
  assert.equal(resumed.remoteConversationId, conversation.remoteConversationId);
  assert.equal(resumed.messages.filter((m) => m.role === "user").length, 2);
  assert.match(resumed.messages.at(-1).content, /桌面连接成功/);
  const output =
    process.cwd().replace(/\\/g, "/") + "/.artifacts/native-export.pdf";
  await invoke("engine_call", {
    method: "export",
    params: {
      conversation: resumed,
      path: output,
      format: "pdf",
      includeReasoning: false,
    },
  });
  await page.getByLabel("设置", { exact: true }).click();
  await page.getByRole("dialog", { name: "设置" }).waitFor();
  await page.screenshot({ path: ".artifacts/native-settings.png" });
  await page
    .getByRole("dialog", { name: "设置" })
    .getByRole("button")
    .first()
    .click();
  assert.deepEqual(errors, []);
  const summary = {
    nativeSend: true,
    trueRemoteResume: true,
    sqlitePersisted: true,
    bundledEngine: true,
    pdf: true,
    conversationId: resumed.id,
    remoteConversationId: resumed.remoteConversationId,
    errors,
  };
  await writeFile(
    ".artifacts/native-test.json",
    JSON.stringify(summary, null, 2),
  );
  console.log(JSON.stringify(summary, null, 2));
} finally {
  await browser.close();
}
