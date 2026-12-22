import { chromium } from "playwright-core";
import { findBrowsers } from "../engine/browser.mjs";
import { mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
import { createServer } from "vite";
let server;
try {
  await fetch("http://127.0.0.1:1420");
} catch {
  server = await createServer({
    server: { host: "127.0.0.1", port: 1420, strictPort: true },
  });
  await server.listen();
}
await mkdir(".artifacts", { recursive: true });
const browser = await chromium.launch({
  executablePath: findBrowsers()[0].path,
  headless: true,
});
try {
  const page = await browser.newPage({
    locale: "zh-CN",
    viewport: { width: 744, height: 820 },
    deviceScaleFactor: 1,
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("http://127.0.0.1:1420");
  await page.getByLabel("提问输入框").waitFor();
  assert.equal(await page.getByRole("option").count(), 0);
  await page.screenshot({ path: ".artifacts/launcher-empty.png" });
  await page.evaluate(() => {
    const messages = [
      {
        id: "u",
        role: "user",
        content: "解释一下 React 中的 useMemo 和 useCallback 有什么区别？",
      },
      {
        id: "a",
        role: "assistant",
        content:
          "它们都用于缓存，但缓存的对象不同。\n\n| Hook | 缓存内容 | 使用场景 |\n| --- | --- | --- |\n| `useMemo` | 计算结果 | 昂贵计算、稳定对象引用 |\n| `useCallback` | 函数引用 | 向子组件传递回调 |\n\n```tsx\nconst total = useMemo(() => items.reduce((n, i) => n + i.price, 0), [items]);\n```\n\n先让代码清晰，再通过测量决定是否需要优化。",
      },
    ];
    const titles = [
      "React 中的 useMemo 和 useCallback",
      "帮我梳理一下今天的工作安排",
      "解释 Transformer 的注意力机制",
      "把这段话翻译成自然的英文",
      "设计一个简洁的个人主页",
    ];
    const chats = Object.fromEntries(
      titles.map((title, i) => [
        "c" + i,
        {
          id: "c" + i,
          title,
          provider: "deepseek",
          updatedAt: Date.now() - i * 1000000,
          messages,
          draft: "",
          draftAttachments: [],
          status: "complete",
        },
      ]),
    );
    localStorage.setItem("quickask-preview", JSON.stringify({ chats }));
  });
  await page.reload();
  await page.getByRole("option").first().waitFor();
  assert.equal(await page.locator('[aria-selected="true"]').count(), 0);
  await page.getByLabel("提问输入框").fill("这是一个新问题");
  assert.equal(await page.getByRole("option").count(), 5);
  await page.keyboard.press("ArrowDown");
  assert.equal(await page.locator('[aria-selected="true"]').count(), 0);
  assert.equal(
    await page.getByLabel("提问输入框").inputValue(),
    "这是一个新问题",
  );
  await page.getByRole("option").first().click();
  await page.getByText("先让代码清晰", { exact: false }).waitFor();
  assert.equal(await page.locator('[aria-selected="true"]').count(), 1);
  assert.equal(await page.getByLabel("提问输入框").inputValue(), "");
  await page.screenshot({ path: ".artifacts/launcher-conversation.png" });
  await page.getByLabel("提问输入框").fill("继续解释一下");
  await page.keyboard.press("Control+n");
  assert.equal(await page.locator('[aria-selected="true"]').count(), 0);
  assert.equal(await page.getByLabel("提问输入框").inputValue(), "");
  await page.getByRole("option").filter({ hasText: "React 中的" }).click();
  assert.equal(
    await page.getByLabel("提问输入框").inputValue(),
    "继续解释一下",
  );
  await page.getByLabel("设置", { exact: true }).click();
  const settings = page.getByRole("dialog", { name: "设置" });
  await settings.waitFor();
  assert.equal(
    await settings.getByText("本机浏览器", { exact: true }).count(),
    0,
  );
  assert.equal(
    await settings.getByRole("button", { name: "保存设置" }).count(),
    0,
  );
  await page.screenshot({ path: ".artifacts/launcher-settings.png" });
  await page.getByRole("dialog").getByRole("button").first().click();
  await page.evaluate(() => {
    const d = JSON.parse(localStorage.getItem("quickask-preview"));
    d.chats.long = {
      id: "long",
      title: "长会话性能验证",
      provider: "deepseek",
      updatedAt: Date.now() + 1,
      messages: Array.from({ length: 2000 }, (_, i) => ({
        id: "m" + i,
        role: i % 2 ? "assistant" : "user",
        content: "消息 " + i + "：用于验证长会话的虚拟滚动。",
      })),
      draft: "",
      draftAttachments: [],
      status: "complete",
    };
    for (let i = 0; i < 1000; i++)
      d.chats["perf" + i] = {
        ...d.chats.long,
        id: "perf" + i,
        title: "历史 " + i,
        updatedAt: Date.now() - i * 1000,
        messages: [],
      };
    localStorage.setItem("quickask-preview", JSON.stringify(d));
  });
  await page.reload();
  const start = Date.now();
  await page.getByRole("option").filter({ hasText: "长会话性能验证" }).click();
  await page
    .getByText("消息 1999：用于验证长会话的虚拟滚动。", { exact: true })
    .waitFor();
  console.log(
    JSON.stringify(
      {
        longConversationMs: Date.now() - start,
        renderedMessageCount: await page.locator(".message").count(),
        errors,
      },
      null,
      2,
    ),
  );
  assert.ok((await page.locator(".message").count()) < 100);
  const preferences = await browser.newPage({
    locale: "ja-JP",
    viewport: { width: 760, height: 640 },
  });
  preferences.on("pageerror", (e) => errors.push(e.message));
  preferences.setDefaultTimeout(6000);
  await preferences.goto("http://127.0.0.1:1420");
  await preferences.getByPlaceholder("What would you like to ask?").waitFor();
  const openPreferences = async () => {
    await preferences.locator("footer .icon-button").click();
    await preferences.locator("#language").waitFor();
  };
  const closePreferences = async () => {
    assert.ok(await preferences.locator(".settings-dialog").isVisible());
    await preferences.locator(".settings-dialog header button").click();
    await preferences
      .locator(".settings-dialog")
      .waitFor({ state: "detached" });
  };
  const tabs = preferences.locator(".settings-tabs button");
  const switches = preferences.getByRole("switch");
  await openPreferences();
  assert.equal(await preferences.locator("#language").inputValue(), "en");
  await tabs.nth(1).click();
  assert.equal(
    await preferences.locator(".shade-picker [aria-pressed=true]").innerText(),
    "System",
  );
  assert.equal(await preferences.locator(".ambient button").count(), 6);
  assert.equal(await preferences.locator(".stills button").count(), 4);
  await tabs.nth(2).click();
  assert.ok(
    (await switches.first().isChecked()) && (await switches.last().isChecked()),
  );
  await switches.first().uncheck();
  await closePreferences();
  for (const code of ["zh", "ja", "ko", "ru", "fr", "es", "en"]) {
    await openPreferences();
    await preferences.locator("#language").selectOption(code);
    await closePreferences();
    await preferences.reload();
    await preferences.waitForFunction(
      (code) => document.documentElement.lang === code,
      code,
    );
    await openPreferences();
    assert.equal(await preferences.locator("#language").inputValue(), code);
    for (let i = 0; i < 3; i++) {
      await tabs.nth(i).click();
      assert.ok(
        await preferences
          .locator(".dialog-body")
          .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      );
      if (code === "zh")
        await preferences.screenshot({
          path: ".artifacts/preferences-" + i + ".png",
        });
    }
    assert.ok(
      !(await switches.first().isChecked()) &&
        (await switches.last().isChecked()),
    );
    await preferences.keyboard.press("Escape");
  }
  await openPreferences();
  await tabs.nth(2).click();
  await switches.first().check();
  await switches.last().uncheck();
  await tabs.nth(1).click();
  await preferences.getByRole("button", { name: "Dark", exact: true }).click();
  await preferences.getByRole("button", { name: "Aurora" }).click();
  await preferences
    .locator('.settings-dialog [data-wallpaper="aurora"] canvas')
    .waitFor();
  await closePreferences();
  await preferences.reload();
  await preferences
    .locator('[data-theme="dark"] [data-wallpaper="aurora"]')
    .waitFor();
  await openPreferences();
  await tabs.nth(1).click();
  await preferences.locator('[data-choice="tide"]').click();
  assert.equal(
    await preferences.locator('[data-wallpaper="tide"] img').count(),
    2,
  );
  const upload = preferences.locator(".settings-dialog input[type=file]");
  await upload.setInputFiles("src/assets/wallpapers/ridge.webp");
  await preferences
    .locator('.settings-dialog [data-wallpaper="custom"] img')
    .waitFor();
  await closePreferences();
  await preferences.reload();
  await preferences.locator('[data-wallpaper="custom"] img').waitFor();
  await openPreferences();
  await tabs.nth(1).click();
  await preferences.getByRole("button", { name: "Remove background" }).click();
  // The main view and the open settings panel each have a wallpaper.
  await preferences.waitForFunction(
    () => !document.querySelector('[data-wallpaper="custom"]'),
  );
  await closePreferences();
  await preferences.reload();
  await openPreferences();
  await tabs.nth(1).click();
  assert.equal(
    await preferences.locator(".shade-picker [aria-pressed=true]").innerText(),
    "Dark",
  );
  await tabs.nth(2).click();
  assert.ok(
    (await switches.first().isChecked()) &&
      !(await switches.last().isChecked()),
  );
  await preferences.close();
  assert.deepEqual(errors, []);
  console.log(
    "UI checks passed: unselected entry, mouse-only history, draft isolation, settings, virtualized 2,000 messages.",
  );
} finally {
  await browser.close();
  await server?.close();
}
