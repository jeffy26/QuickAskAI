// Read-only native UI acceptance. Does not submit messages or change login/settings.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";

const browser = await chromium.connectOverCDP("http://127.0.0.1:9332");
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
  const settings = await invoke("load_settings");
  const rows = await invoke("list_conversations", { offset: 0 });
  const chats = await Promise.all(
    rows.map((c) => invoke("get_conversation", { id: c.id })),
  );
  const chat =
    chats.find((c) => c.messages.at(-1)?.reasoning) ||
    chats.find((c) => c.messages.length);
  assert.ok(
    chat,
    "An existing conversation is required for read-only native acceptance",
  );
  const newChat = () =>
    page.keyboard.press(
      settings.newHotkey.replace(/Super/g, "Meta").replace(/Ctrl/g, "Control"),
    );
  const settled = () =>
    page.waitForFunction(() =>
      [...document.querySelectorAll(".animated-region")].every(
        (e) =>
          Math.abs(
            e.getBoundingClientRect().height - Number(e.dataset.regionHeight),
          ) < 1,
      ),
    );
  await page.getByLabel("提问输入框").waitFor();
  await newChat();
  await settled();
  await page.waitForTimeout(400);
  assert.equal(
    await page
      .getByRole("button", { name: "最近对话", exact: true })
      .getAttribute("aria-expanded"),
    "true",
  );
  await page.evaluate(() => {
    window.nativeFrames = [];
    const start = performance.now();
    const sample = () => {
      const e = document.querySelector(".composer");
      window.nativeFrames.push({
        t: performance.now() - start,
        y: e.getBoundingClientRect().y,
        bottom: document.querySelector(".shell").getBoundingClientRect().bottom,
        rootScroll: document.scrollingElement.scrollTop,
      });
      if (performance.now() - start < 700) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await page.locator(`[data-history-id="${chat.id}"]`).click();
  await page.waitForTimeout(800);
  await settled();
  assert.equal(
    await page
      .getByRole("button", { name: "最近对话", exact: true })
      .getAttribute("aria-expanded"),
    "false",
  );
  assert.equal(await page.getByRole("option").count(), 0);
  const frames = await page.evaluate(() => window.nativeFrames);
  assert.ok(
    frames.every((f) => f.rootScroll === 0),
    "Root viewport must not scroll during expansion",
  );
  assert.ok(
    new Set(frames.map((f) => Math.round(f.y))).size > 4,
    "Native content should visibly animate",
  );
  for (let i = 1; i < frames.length; i++)
    assert.ok(frames[i].y >= frames[i - 1].y - 1, "Expansion must not bounce");
  for (let i = 1; i < frames.length; i++)
    assert.ok(
      frames[i].bottom >= frames[i - 1].bottom - 1,
      "Panel bottom must not bounce during expansion: " +
        JSON.stringify(frames),
    );
  const closedHeight = (await page.locator(".message-scroll").boundingBox())
    .height;
  await mkdir(".artifacts", { recursive: true });
  await page.screenshot({ path: ".artifacts/native-focus-0.1.7.png" });
  if (chat.messages.at(-1)?.reasoning) {
    await page.locator(".reasoning").last().waitFor();
    assert.notEqual(
      await page.locator(".reasoning").last().getAttribute("open"),
      null,
    );
  }
  await page.getByRole("button", { name: "最近对话", exact: true }).click();
  await settled();
  assert.ok((await page.getByRole("option").count()) > 0);
  assert.ok(
    (await page.locator(".message-scroll").boundingBox()).height < closedHeight,
  );
  await page.getByLabel("提问输入框").focus();
  await page.getByRole("option").first().click();
  await page.waitForTimeout(400);
  assert.equal(
    await page
      .getByRole("button", { name: "最近对话", exact: true })
      .getAttribute("aria-expanded"),
    "true",
  );
  await page.getByLabel("设置", { exact: true }).click();
  await page.getByRole("dialog", { name: "设置" }).waitFor();
  await page.waitForTimeout(450);
  assert.ok(
    await page
      .getByRole("dialog")
      .evaluate(
        (e) =>
          e.getBoundingClientRect().top >= 0 &&
          e.getBoundingClientRect().bottom <= innerHeight,
      ),
  );
  await page.getByLabel("关闭设置").click();
  await newChat();
  await settled();
  assert.deepEqual(errors, []);
  const result = {
    historyCollapse: true,
    manualBrowse: true,
    smoothExpansion: true,
    rootScrollStable: true,
    closedHeight,
    reasoningDefaultOpen: !!chat.messages.at(-1)?.reasoning,
    settingsWithinWindow: true,
    providerMessagesSent: 0,
    errors,
  };
  await writeFile(
    ".artifacts/native-focus-0.1.7.json",
    JSON.stringify({ result, frames }, null, 2),
  );
  console.log(JSON.stringify(result));
} finally {
  await browser.close();
}
