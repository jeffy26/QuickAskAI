import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { findBrowsers } from "../engine/browser.mjs";
import {
  clickSendButton,
  clickWebsiteControl,
} from "../engine/send-button.mjs";
const browser = await chromium.launch({
  executablePath: findBrowsers()[0].path,
  headless: true,
});
try {
  let page = await browser.newPage();
  // Doubao's enabled model button and menu options explicitly carry
  // data-disabled="false"; presence alone must not block them.
  await page.setContent(`
    <button id="mode" data-disabled="false" onclick="document.querySelector('#menu').hidden=false">快速</button>
    <div id="menu" role="menu" hidden>
      <button role="menuitem" data-disabled="false" onclick="window.modeChanges=(window.modeChanges||0)+1;document.querySelector('#mode').textContent='专家';document.querySelector('#menu').hidden=true">专家</button>
    </div>`);
  await clickWebsiteControl(page, { locator: page.locator("#mode") });
  await clickWebsiteControl(page, {
    locator: page.getByRole("menuitem", { name: "专家", exact: true }),
  });
  assert.equal(await page.locator("#mode").innerText(), "专家");
  assert.equal(await page.evaluate(() => window.modeChanges), 1);
  for (const value of ["", "true"]) {
    await page.locator("#mode").evaluate((node, v) => {
      node.setAttribute("data-disabled", v);
    }, value);
    await assert.rejects(() =>
      clickWebsiteControl(page, {
        locator: page.locator("#mode"),
        timeout: 100,
      }),
    );
    assert.equal(await page.locator("#menu").isVisible(), false);
  }
  await page.setContent(
    '<fieldset disabled><button id="inherited" data-disabled="false" onclick="window.inheritedClicked=true">禁用</button></fieldset>',
  );
  await assert.rejects(() =>
    clickWebsiteControl(page, {
      locator: page.locator("#inherited"),
      timeout: 100,
    }),
  );
  assert.notEqual(await page.evaluate(() => window.inheritedClicked), true);
  // Use a fresh utility world so the frame test can suppress RAF before
  // Playwright's injected action script captures it.
  await page.close();
  page = await browser.newPage();
  await page.setContent(
    '<textarea>问题</textarea><button id="send" data-disabled="false" onclick="window.sends=(window.sends||0)+1;window.trusted=event.isTrusted">发送</button>',
  );
  const cdp = await page.context().newCDPSession(page);
  const worlds = [];
  cdp.on("Runtime.executionContextCreated", (e) => worlds.push(e.context));
  await cdp.send("Runtime.enable");
  const utility = worlds.find((world) => world.name.includes("utility"));
  assert.ok(utility, "Playwright isolated execution context must exist");
  await cdp.send("Runtime.evaluate", {
    contextId: utility.id,
    expression:
      "globalThis.__fixtureOriginalRAF=requestAnimationFrame;globalThis.requestAnimationFrame=()=>0",
  });
  const original = Date.now();
  await assert.rejects(
    () => page.locator("#send").click({ timeout: 350 }),
    /Timeout/,
  );
  const previousWait = Date.now() - original;
  const started = Date.now();
  await clickSendButton(page, {
    button: "#send",
    input: "textarea",
    text: "问题",
  });
  const newWait = Date.now() - started;
  assert.ok(newWait < 250, `guarded click still waits ${newWait}ms`);
  assert.equal(await page.evaluate(() => window.sends), 1);
  assert.equal(await page.evaluate(() => window.trusted), true);
  await page.evaluate(() => (document.querySelector("#send").disabled = true));
  await assert.rejects(
    () =>
      clickSendButton(page, {
        button: "#send",
        input: "textarea",
        text: "问题",
      }),
    /未发送/,
  );
  await page.evaluate(() => {
    document.querySelector("#send").disabled = false;
    const mask = document.createElement("div");
    mask.id = "mask";
    Object.assign(mask.style, {
      position: "fixed",
      inset: "0",
      zIndex: "1000",
    });
    document.body.append(mask);
  });
  await assert.rejects(
    () =>
      clickSendButton(page, {
        button: "#send",
        input: "textarea",
        text: "问题",
      }),
    /未发送/,
  );
  await page.evaluate(() => document.querySelector("#mask").remove());
  await assert.rejects(
    () =>
      clickSendButton(page, {
        button: "#send",
        input: "textarea",
        text: "内容变化",
      }),
    /未发送/,
  );
  assert.equal(await page.evaluate(() => window.sends), 1);
  await cdp.send("Runtime.evaluate", {
    contextId: utility.id,
    expression:
      "globalThis.requestAnimationFrame=globalThis.__fixtureOriginalRAF",
  });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(
    await page.evaluate(() => window.sends),
    1,
    "Timed-out original click must not later submit again",
  );
  console.log(
    JSON.stringify({
      utilityAnimationFramesSuppressed: true,
      ordinaryLocatorClickTimeoutMs: previousWait,
      guardedTrustedClickMs: newWait,
    }),
  );
  console.log(
    "SEND_BUTTON_OK: no animation-frame dependency, trusted pointer input, disabled/overlay/editor-change guards and no duplicate send. Local/headless only.",
  );
} finally {
  await browser.close();
}
