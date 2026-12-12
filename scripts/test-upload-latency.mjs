// All files/pages are synthetic and local; no provider or desktop interaction.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join, dirname, resolve } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { findBrowsers } from "../engine/browser.mjs";
import { clickWebsiteControl } from "../engine/send-button.mjs";

const baseline = process.argv.includes("--baseline");
const source = (provider) =>
  pathToFileURL(
    resolve(
      baseline
        ? `.artifacts/${provider}-attachments-before-0.1.20.mjs`
        : `engine/${provider}-attachments.mjs`,
    ),
  );
const { uploadQianwenImages, waitForQianwenImages, clearQianwenAttachments } = await import(
  source("qianwen")
);
const { uploadDoubaoImages, waitDoubaoAttachments, clearDoubaoAttachments } = await import(
  source("doubao")
);
const dir = await mkdtemp(join(tmpdir(), "quickask-upload-timing-"));
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j5XkAAAAASUVORK5CYII=",
  "base64",
);
const image = {
  name: "fixture.png",
  mime: "image/png",
  path: join(dir, "fixture.png"),
};
await writeFile(image.path, png);
const browser = await chromium.launch({
  executablePath: findBrowsers()[0].path,
  headless: true,
});
try {
  for (const provider of ["qianwen", "doubao"]) {
    const page = await browser.newPage();
    await page.route("**/*", (route) => route.abort());
    page.setDefaultTimeout(600);
    await page.setContent(`
      <section data-qw-chat-input-position="session" data-testid="chat_input">
        <div role="textbox" contenteditable="true">fixture</div>
        <div id="cards"></div>
        <button aria-label="添加附件" data-testid="upload_file_button">添加附件</button>
      </section>
      <script>(()=>{
        window.uploads=0;window.trustedClicks=0;window.readyAt=0;
        document.querySelector('button').onclick=e=>{
          if(e.isTrusted)window.trustedClicks++;
          const item=document.createElement('button');item.setAttribute('role','menuitem');item.textContent='上传图片';
          item.onclick=e=>{
            if(e.isTrusted)window.trustedClicks++;
            const input=document.createElement('input');input.type='file';input.hidden=true;input.multiple=true;
            input.onchange=()=>{
              window.uploads+=input.files.length;item.remove();input.remove();
              const wrap=document.createElement('div');wrap.className='imageBoxWrapper-fixture';
              wrap.innerHTML=${JSON.stringify(
                provider === "qianwen"
                  ? '<div data-component="ImageBox"><img alt="avatar" src="data:image/png;base64,' +
                      png.toString("base64") +
                      '"></div>'
                  : '<button data-testid="attachment_file_item" title="fixture.png"><img src="data:image/png;base64,' +
                      png.toString("base64") +
                      '"></button>',
              )};
              document.querySelector('#cards').append(wrap);window.readyAt=Date.now();
            };
            document.body.append(input);input.click();
          };
          document.body.append(item);
        };
      })();</script>`);
    const cdp = await page.context().newCDPSession(page);
    const worlds = [];
    cdp.on("Runtime.executionContextCreated", (e) => worlds.push(e.context));
    await cdp.send("Runtime.enable");
    const utility = worlds.find((world) => world.name.includes("utility"));
    assert.ok(utility);
    // Simulate the hidden window's missing frame callbacks only in this fixture.
    await cdp.send("Runtime.evaluate", {
      contextId: utility.id,
      expression: "globalThis.requestAnimationFrame=()=>0",
    });
    const started = Date.now();
    const upload = () =>
      provider === "qianwen"
        ? uploadQianwenImages(page, [image])
        : uploadDoubaoImages(page, [image]);
    if (baseline) {
      await assert.rejects(upload, /Timeout/);
      assert.equal(await page.evaluate(() => window.uploads), 0);
      console.log(
        JSON.stringify({
          provider,
          baselineUploadControlTimeoutMs: Date.now() - started,
        }),
      );
    } else {
      const sources = await upload();
      assert.equal(await page.evaluate(() => window.uploads), 1);
      assert.equal(await page.evaluate(() => window.trustedClicks), 2);
      const readyAt = await page.evaluate(() => window.readyAt);
      const checked = Date.now();
      if (provider === "qianwen")
        await waitForQianwenImages(page, 1, { sources, stableMs: 0 });
      else await waitDoubaoAttachments(page, [image], { stableMs: 0 });
      const finalCheckMs = Date.now() - checked;
      assert.ok(finalCheckMs < 150, `Final check added ${finalCheckMs}ms`);
      assert.ok(
        Date.now() - started < 1500,
        "Upload controls still depend on animation frames",
      );
      console.log(
        JSON.stringify({
          provider,
          uploadMs: checked - started,
          readyToReturnMs: checked - readyAt,
          finalCheckMs,
        }),
      );
      await page.evaluate(provider => {
        const card = document.querySelector("#cards > div");
        const close = document.createElement("button");
        close.className = "closeIcon-fixture";
        if (provider === "doubao") close.dataset.testid = "message_nested_content_file_delete";
        close.textContent = "移除";
        close.onclick = event => { window.trustedRemoval = event.isTrusted; card.remove(); };
        card.append(close);
        const css = document.createElement("style");
        css.textContent = '.closeIcon-fixture{visibility:hidden} .imageBoxWrapper-fixture:hover .closeIcon-fixture{visibility:visible}';
        document.head.append(css);
      }, provider);
      if (provider === "qianwen") await clearQianwenAttachments(page);
      else await clearDoubaoAttachments(page);
      assert.equal(await page.locator("#cards > div").count(), 0);
      assert.equal(await page.evaluate(() => window.trustedRemoval), true);
      // Cancelling a covered upload control must not leave a delayed click
      // that opens another chooser after the task has already stopped.
      await page.evaluate(() => {
        const mask = document.createElement("div");
        mask.id = "mask";
        Object.assign(mask.style, {
          position: "fixed",
          inset: "0",
          zIndex: "100",
        });
        document.body.append(mask);
      });
      let cancelled = false;
      const stop = setTimeout(() => {
        cancelled = true;
      }, 50);
      await assert.rejects(
        () =>
          clickWebsiteControl(page, {
            locator: page.getByRole("button", {
              name: "添加附件",
              exact: true,
            }),
            cancelled: () => cancelled,
          }),
        /已取消/,
      );
      clearTimeout(stop);
      await page.evaluate(() => document.querySelector("#mask").remove());
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(await page.evaluate(() => window.trustedClicks), 2);
    }
    await page.close();
  }
  console.log(
    baseline
      ? "UPLOAD_LATENCY_BASELINE_OK: original upload controls time out without animation frames"
      : "UPLOAD_LATENCY_OK: trusted upload controls without frame waits; no extra final stabilization delay",
  );
} finally {
  await browser.close();
  assert.equal(dirname(resolve(dir)), resolve(tmpdir()));
  await rm(dir, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 100,
  });
}
