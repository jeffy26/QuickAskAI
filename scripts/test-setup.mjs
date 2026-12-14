import { createServer } from "vite";
import { chromium } from "playwright-core";
import { findBrowsers } from "../engine/browser.mjs";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";

await mkdir(".artifacts", { recursive: true });
const server = await createServer({
  server: { host: "127.0.0.1", port: 1456, strictPort: true },
});
await server.listen();
const browser = await chromium.launch({
  executablePath: findBrowsers()[0].path,
  headless: true,
});
try {
  const page = await browser.newPage({
    viewport: { width: 540, height: 410 },
    deviceScaleFactor: 2,
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    const q = new URLSearchParams(location.search);
    window.calls = [];
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd) => {
        window.calls.push(cmd);
        switch (cmd) {
          case "setup_plan":
            return {
              previous: q.get("previous"),
              portable: q.has("portable"),
              destination: "C:\\Users\\User\\AppData\\Local\\QuickAskAI",
              locale: q.get("lang"),
            };
          case "setup_pick":
            return "D:\\Applications\\QuickAskAI";
          case "setup_install":
            await new Promise((r) => setTimeout(r, 300));
            if (q.has("error")) throw "backup";
        }
      },
    };
  });
  const open = async (suffix) => {
    await page.goto("http://127.0.0.1:1456/setup.html?" + suffix);
    await page.locator("button.primary:enabled").waitFor();
    await page.evaluate(() => document.fonts.ready);
  };
  const shot = async (name) =>
    page.screenshot({
      path: ".artifacts/installer-" + name + ".png",
      omitBackground: true,
    });
  await open("lang=zh-CN");
  await shot("install");
  await page.getByText("自定义安装").click();
  await page.getByText("更改").click();
  await page.getByText("D:\\Applications\\QuickAskAI").waitFor();
  await page.waitForTimeout(330);
  await shot("custom");
  await page.getByText("立即安装").click();
  await page.getByText("正在安装…").waitFor();
  await page.getByText("立即体验").click();
  assert.deepEqual((await page.evaluate(() => window.calls)).slice(-3), [
    "setup_pick",
    "setup_install",
    "setup_launch",
  ]);
  await open("lang=zh-CN&previous=0.1.41&error");
  await shot("update");
  await page.getByText("立即更新").click();
  await page.getByRole("alert").waitFor();
  assert.equal(await page.locator("button.primary:enabled").count(), 1);
  await page.waitForTimeout(300);
  await shot("error");
  for (const lang of [
    "zh-CN",
    "zh-TW",
    "ja",
    "ko",
    "fr",
    "ru",
    "es",
    "en",
    "de",
  ]) {
    for (const state of ["", "&previous=0.1.41"]) {
      await open("lang=" + lang + "&portable" + state);
      if (!state) await page.locator("button[aria-expanded]").click();
      await page.waitForTimeout(310);
      if (lang === "fr" && state) await shot("portable");
      const overflows = await page.evaluate(() =>
        [...document.querySelectorAll("main,button,h1,.actions,.secondary")]
          .filter(
            (e) =>
              e.scrollHeight > e.clientHeight + 1 ||
              e.scrollWidth > e.clientWidth + 1,
          )
          .map((e) => e.className),
      );
      assert.deepEqual(overflows, [], lang + state);
      await page.locator(".portable").click();
      assert.equal(
        await page.evaluate(() => window.calls.at(-1)),
        "setup_launch",
      );
    }
  }
  assert.deepEqual(errors, []);
  console.log(
    "Setup UI passed: install, path selection, error/retry, existing data, portable launch and localized layouts.",
  );
} finally {
  await browser.close();
  await server.close();
}
