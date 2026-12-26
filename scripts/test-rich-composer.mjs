// Isolated rich-editor fixtures only; no account, upload or provider request.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { findBrowsers } from "../engine/browser.mjs";
import { clickSendButton } from "../engine/send-button.mjs";
import { composerState } from "../engine/qianwen-composer.mjs";
import { doubaoComposerState } from "../engine/doubao-page.mjs";
import { Doubao } from "../engine/doubao.mjs";

const browser = await chromium.launch({
  executablePath: findBrowsers()[0].path,
  headless: true,
});
try {
  const page = await browser.newPage();
  await page.route("**/*", (route) => route.abort());
  await page.setContent(
    `<div role="textbox" contenteditable="true" data-slate-editor="true"><p data-slate-node="element"><span data-slate-node="text"><span data-slate-zero-width="n">&#xfeff;<br></span><span data-slate-placeholder="true">向千问提问</span></span></p></div><button aria-label="发送消息" onclick="window.sends=(window.sends||0)+1">发送</button>`,
  );
  assert.notEqual(
    await page.locator('[role="textbox"]').innerText(),
    "",
    "Reproduce raw innerText containing the website placeholder",
  );
  assert.deepEqual(await composerState(page), {
    ready: true,
    text: "",
    enabled: true,
  });
  await clickSendButton(page, {
    button: 'button[aria-label="发送消息"]',
    input: '[role="textbox"]',
    text: "",
  });
  assert.equal(await page.evaluate(() => window.sends), 1);
  await page.locator('[role="textbox"]').evaluate((editor) => {
    editor.innerHTML =
      '<p data-slate-node="element"><span data-slate-string="true">第一行</span></p><p data-slate-node="element"><span data-slate-string="true">第二行</span></p>';
  });
  assert.equal((await composerState(page)).text, "第一行\n第二行");
  await assert.rejects(
    () =>
      clickSendButton(page, {
        button: 'button[aria-label="发送消息"]',
        input: '[role="textbox"]',
        text: "内容已变化",
      }),
    /未发送/,
  );
  await clickSendButton(page, {
    button: 'button[aria-label="发送消息"]',
    input: '[role="textbox"]',
    text: "第一行\n第二行",
  });
  assert.equal(await page.evaluate(() => window.sends), 2);

  await page.setContent(
    '<section data-testid="chat_input"><div class="ProseMirror" contenteditable="true"><p>问题</p><p><br class="ProseMirror-trailingBreak"></p><p>作品格式</p></div><button data-testid="chat_input_send_button">发送</button></section>',
  );
  assert.equal((await doubaoComposerState(page)).text, "问题\n\n作品格式");
  await clickSendButton(page, {
    button: '[data-testid="chat_input_send_button"]',
    input: '[contenteditable="true"]',
    text: "问题\n\n作品格式",
  });

  for (const text of ["", "看看图片\n第二行"]) {
    await page.setContent(
      `<section data-testid="chat_input"><div contenteditable="true"><p id="text"></p><div contenteditable="false"><button data-testid="attachment_file_item"><span>图片.png</span></button></div></div><button data-testid="chat_input_send_button" data-disabled="false" onclick="window.imageSends=(window.imageSends||0)+1">发送</button></section>`,
    );
    await page.locator("#text").evaluate((node, text) => {
      text.split("\n").forEach((line, index) => {
        if (index) node.append(document.createElement("br"));
        node.append(document.createTextNode(line));
      });
      node
        .closest('[contenteditable="true"]')
        .addEventListener("keydown", (event) => {
          if (event.key === "Backspace")
            document.querySelector('[contenteditable="false"]').remove();
        });
    }, text);
    const provider = new Doubao(".artifacts/unused-rich-fixture", () => {});
    provider.page = page;
    assert.equal((await doubaoComposerState(page)).text.trim(), text);
    await provider.prepare({ text, attachments: [{ name: "图片.png" }] });
    assert.equal(
      await page.locator('[data-testid="attachment_file_item"]').count(),
      1,
      "Preparing matching text must never select all/delete uploaded image nodes",
    );
    await clickSendButton(page, {
      button: '[data-testid="chat_input_send_button"]',
      input: '[contenteditable="true"]',
      text,
    });
  }
  console.log(
    "RICH_COMPOSER_OK: Slate placeholder/zero-width image-only input, multiline consistency, changed-text guard, Doubao inline-image preservation and trusted submit. Local/headless only.",
  );
} finally {
  await browser.close();
}
