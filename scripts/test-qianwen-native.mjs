// Explicit live acceptance only: one continuation of the already-created test
// session. Default npm tests never visit a provider or use a logged-in account.
if (process.env.QUICKASK_ALLOW_QIANWEN_LIVE !== "1")
  throw new Error(
    "Set QUICKASK_ALLOW_QIANWEN_LIVE=1 for the explicit one-message acceptance test.",
  );
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { readFile, writeFile, access } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const exec = promisify(execFile);
const submittedFile = ".artifacts/qianwen-second-submitted.json";
try {
  const previous = JSON.parse(await readFile(submittedFile, "utf8"));
  if (!previous.confirmedNotSent)
    throw new Error(
      "Second test already submitted; do not resend automatically.",
    );
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const first = JSON.parse(
  await readFile(".artifacts/qianwen-first-session.json", "utf8"),
);
const browser = await chromium.connectOverCDP("http://127.0.0.1:9332");
let upstream;
try {
  const page = browser
    .contexts()[0]
    .pages()
    .find((p) => p.url().startsWith("http://tauri.localhost"));
  assert.ok(page);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const invoke = (name, args = {}) =>
    page.evaluate(
      ({ name, args }) => window.__TAURI_INTERNALS__.invoke(name, args),
      { name, args },
    );
  await page.getByLabel("提问输入框").waitFor();
  const conversation = {
    id: "qianwen-acceptance-" + first.remoteConversationId,
    provider: "qianwen",
    title: "千问接入验证 · 蓝桔42",
    updatedAt: Date.now(),
    remoteConversationId: first.remoteConversationId,
    messages: [
      { id: crypto.randomUUID(), role: "user", content: first.prompt },
      {
        id: crypto.randomUUID(),
        role: "assistant",
        content: first.content,
        status: "complete",
      },
    ],
    draft: "",
    draftAttachments: [],
    status: "complete",
  };
  await invoke("save_conversation", { conversation });
  await page.reload();
  await page.locator(`[data-history-id="${conversation.id}"]`).click();
  await page.getByRole("button", { name: "千问", exact: true }).waitFor();
  assert.equal(
    (
      await invoke("engine_call", {
        method: "check",
        params: { provider: "qianwen" },
      })
    ).connected,
    true,
  );
  const processInfo = await exec(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Get-CimInstance Win32_Process | Where-Object { $_.Name -in @('msedge.exe','chrome.exe') -and $_.CommandLine -like '*ai.quickask.desktop*providers*qianwen*browser-profile*' -and $_.CommandLine -like '*--remote-debugging-port=*' } | Select-Object -ExpandProperty CommandLine",
    ],
    { windowsHide: true },
  );
  const port = processInfo.stdout.match(/--remote-debugging-port=(\d+)/)?.[1];
  assert.ok(port);
  upstream = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  let livePosts = 0;
  const captures = [];
  for (const p of upstream.contexts()[0].pages()) {
    p.on("request", (r) => {
      if (new URL(r.url()).pathname === "/api/v2/chat" && r.method() === "POST")
        livePosts++;
    });
    p.on("response", (r) => {
      if (new URL(r.url()).pathname === "/api/v2/chat")
        captures.push(
          r
            .text()
            .then((body) =>
              writeFile(".artifacts/qianwen-second-stream.txt", body),
            )
            .catch(() => {}),
        );
    });
  }
  await page
    .getByLabel("提问输入框")
    .fill(
      "上一轮让你记住的测试词是什么？请先原样写出，再用三段简短文字解释这个测试如何验证上下文记忆，总共不超过100字。",
    );
  await writeFile(
    submittedFile,
    JSON.stringify({
      conversationId: conversation.id,
      remoteId: first.remoteConversationId,
      at: Date.now(),
    }),
  );
  await page.getByLabel("发送消息", { exact: true }).click();
  let result;
  const end = Date.now() + 120000;
  while (Date.now() < end) {
    result = await invoke("get_conversation", { id: conversation.id });
    if (
      result.messages.length >= 4 &&
      ["complete", "error", "uncertain", "interrupted"].includes(result.status)
    )
      break;
    await new Promise((r) => setTimeout(r, 200));
  }
  await Promise.all(captures);
  await writeFile(
    ".artifacts/qianwen-native-result.json",
    JSON.stringify(result, null, 2),
  );
  await writeFile(
    submittedFile,
    JSON.stringify({
      conversationId: conversation.id,
      remoteId: first.remoteConversationId,
      upstreamPosts: livePosts,
      confirmedNotSent: livePosts === 0 && result.status === "error",
      at: Date.now(),
    }),
  );
  assert.equal(result.status, "complete", result.messages.at(-1)?.detail);
  assert.equal(result.remoteConversationId, first.remoteConversationId);
  assert.match(result.messages.at(-1).content, /蓝桔42/);
  assert.equal(result.provider, "qianwen");
  assert.equal(livePosts, 1);
  assert.ok(result.messages.at(-1).reasoning);
  assert.deepEqual(errors, []);
  await page.screenshot({ path: ".artifacts/qianwen-native-0.1.2.png" });
  const output =
    process.cwd().replace(/\\/g, "/") + "/.artifacts/qianwen-export.md";
  await invoke("engine_call", {
    method: "export",
    params: {
      conversation: result,
      path: output,
      format: "md",
      includeReasoning: true,
    },
  });
  assert.match(await readFile(output, "utf8"), /千问/);
  // Reopen the same local row and verify persistence without another send.
  await page.reload();
  await page.locator(`[data-history-id="${conversation.id}"]`).click();
  await page
    .locator(".message-role")
    .filter({ hasText: "千问" })
    .first()
    .waitFor();
  await page.getByRole("button", { name: "千问", exact: true }).click();
  await page.getByRole("menuitem", { name: "DeepSeek", exact: true }).waitFor();
  await page.screenshot({ path: ".artifacts/qianwen-provider-menu.png" });
  await page.keyboard.press("Escape");
  console.log(
    "QIANWEN_NATIVE_OK: persisted login, one live continuation, correct remote context, text/reasoning stream, SQLite, provider label and Markdown export. No DeepSeek request.",
  );
} finally {
  await upstream?.close();
  await browser.close();
}
