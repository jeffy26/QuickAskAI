import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const browser = await chromium.connectOverCDP("http://127.0.0.1:9332");
let page, original;
const invoke = (name, args = {}) =>
  page.evaluate(
    ({ name, args }) => window.__TAURI_INTERNALS__.invoke(name, args),
    { name, args },
  );
try {
  page = browser
    .contexts()[0]
    .pages()
    .find((p) => p.url().startsWith("http://tauri.localhost"));
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.getByLabel("提问输入框").waitFor();
  original = await invoke("load_settings");
  assert.ok(await page.getByRole("checkbox", { name: "深度思考" }).isChecked());
  assert.ok((await page.getByLabel("提问输入框").boundingBox()).height <= 32);
  await page.waitForFunction(() => {
    const f = document.querySelector("footer")?.getBoundingClientRect();
    return f && f.bottom <= innerHeight;
  });
  if (await page.getByRole("option").count()) {
    await page.getByLabel("提问输入框").focus();
    await page.getByRole("option").first().click();
    await page.locator("[aria-selected=true]").waitFor();
    await page.locator(".message").first().waitFor();
  }
  await page.waitForTimeout(200);
  await page.screenshot({ path: ".artifacts/native-ui-0.1.1.png" });
  await page.getByLabel("设置", { exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "设置" });
  await dialog.waitFor();
  await page.waitForFunction(() => {
    const b = document
      .querySelector(".settings-dialog")
      ?.getBoundingClientRect();
    return b && b.y >= 0 && b.bottom <= innerHeight;
  });
  const recorder = page.getByLabel("唤起快捷键", { exact: true });
  await recorder.click();
  await page.keyboard.press("Control+Alt+Shift+k");
  assert.equal(await recorder.inputValue(), "Ctrl+Alt+Shift+K");
  await page.screenshot({ path: ".artifacts/native-settings-0.1.1.png" });
  await page.getByRole("button", { name: "保存设置" }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal((await invoke("load_settings")).hotkey, "Ctrl+Alt+Shift+K");
  await page.locator(".notice").waitFor({ state: "hidden", timeout: 5000 });
  assert.deepEqual(errors, []);
  console.log(
    "NATIVE_UI_OK: compact input, arrows, default thinking, bounded settings, native hotkey registration, timed success notice.",
  );
} finally {
  if (original) await invoke("save_settings", { value: original });
  await browser.close();
}
