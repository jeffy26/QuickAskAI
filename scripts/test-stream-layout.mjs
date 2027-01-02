// Render the real virtual list and sample its motion on every animation frame.
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { findBrowsers } from "../engine/browser.mjs";
import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";

await mkdir(".artifacts", { recursive: true });
await writeFile(
  ".artifacts/scroll.html",
  `<!doctype html><meta charset="utf-8">
<div id="root" style="width:680px;--composer-height:140px;--history-space:52px;--notice-height:0px;--panel-max:660px"></div><script type="module" src="/.artifacts/scroll.tsx"></script>`,
);
await writeFile(
  ".artifacts/scroll.tsx",
  `
import React from "react";
import { createRoot } from "react-dom/client";
import { ConversationPane } from "/src/ConversationPane";
import "/src/style.css";
import "katex/dist/katex.min.css";
const root = createRoot(document.querySelector("#root"));
const hist = Array.from({length:Number(location.hash.slice(1))}, (_,i)=>({ id:"h-"+i, role:i%2?"assistant":"user",content:("上条消息 "+i+" ").repeat(i%2?70:4),status:"complete"}));
window.paint = (content,reasoning,status="generating") => {
const messages = [...hist, {id:"tail",role:"assistant", content,reasoning,status}];
root.render(<ConversationPane messages={messages} provider="deepseek" onRangeChange={()=>{}} />);
};
window.paint("","");
`,
);
const server = await createServer({
  server: { host: "127.0.0.1", port: 1446, strictPort: true },
});
await server.listen();
const browser = await chromium.launch({
  executablePath: findBrowsers()[0].path,
  headless: true,
});
try {
  for (const [dpr, history, width] of [
    [1, 41, 680],
    [1.25, 5, 562],
    [2, 1, 720],
  ]) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("http://127.0.0.1:1446/.artifacts/scroll.html#" + history);
    await page
      .locator("#root")
      .evaluate((el, w) => (el.style.width = w + "px"), width);
    await page.waitForSelector('[data-message-id="tail"]', { timeout: 12000 });
    await page.waitForTimeout(650);
    const logs = await page.evaluate(async () => {
      const el = document.querySelector("[data-virtuoso-scroller]");
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const frame = () => new Promise(requestAnimationFrame);
      const tail = document.querySelector('[data-message-id="tail"]');
      const slot = tail.closest(".latest-reply");
      const logs = [];
      for (const phase of ["thinking", "answer"]) {
        let value =
          "## 示例\n\n" +
          ("用这段文字检查换行。".repeat(18) + "\n\n").repeat(4);
        const draw = () =>
          window.paint(
            phase === "thinking" ? "" : value,
            phase === "answer" ? "推理过程" : value,
          );
        draw();
        const start = performance.now();
        do {
          await frame();
        } while (
          (el.scrollHeight - el.clientHeight - el.scrollTop > 2 ||
            (phase === "answer"
              ? tail.offsetHeight < 360
              : !tail.querySelector(".thought-preview"))) &&
          performance.now() - start < 3800
        );
        await wait(160);
        const frames = [];
        let scenario = "plain";
        let running = true;
        function measure() {
          const preview = tail.querySelector(".thought-preview");
          const box = preview?.getBoundingClientRect();
          frames.push({
            top: el.scrollTop,
            extent: el.scrollHeight,
            y: tail.getBoundingClientRect().y,
            height: (preview?.firstElementChild ?? tail).getBoundingClientRect()
              .height,
            clipped:
              phase !== "thinking" ||
              (!!box &&
                box.height <=
                  4 * parseFloat(getComputedStyle(preview).lineHeight) + 1 &&
                Math.abs(
                  preview.firstElementChild.getBoundingClientRect().bottom -
                    box.bottom,
                ) < 1.5),
            scenario,
            origin: tail.getBoundingClientRect().y + el.scrollTop,
          });
          if (running) requestAnimationFrame(measure);
        }
        measure();
        for (let i = 0; i < 22; i++) {
          value += "普通片段" + i + " ";
          draw();
          await wait(33);
        }
        await wait(450);
        scenario = "link";
        for (let i = 0; i < 2; i++) {
          value +=
            "\n\n[查看来源](https://example.com/" + "streaming/".repeat(50);
          draw();
          await wait(480);
          value += ")。";
          draw();
          await wait(180);
        }
        scenario = "table";
        for (const part of [
          "\n\n列表\n\n",
          "1. 一个步骤\n2. 第二步",
          "\n3. ",
          "第三步。\n\n",
          "|名称|示例|\n",
          "|---|---|\n",
          "|一|二|\n",
          "|三|四|\n",
        ]) {
          value += part;
          draw();
          await wait(140);
        }
        await wait(700);
        running = false;
        await frame();
        const steps = frames.slice(1).map((f, i) => ({
          back: frames[i].top - f.top,
          down: f.y - frames[i].y,
          dH: f.height - frames[i].height,
          origin: f.origin - frames[i].origin,
          scenario: f.scenario,
        }));
        logs.push({
          phase,
          drops: steps
            .filter(
              (s) => s.down > 1.5 || s.back > 1.5 || Math.abs(s.origin) > 1.5,
            )
            .slice(0, 8),
          gap: el.scrollHeight - el.clientHeight - el.scrollTop,
          frames: frames.length,
          clipped: frames.every((f) => f.clipped),
          shrink: Math.min(...steps.map((s) => s.dH)),
          maxRetreat: Math.max(...steps.map((s) => s.back)),
        });
        if (phase === "answer") {
          window.paint(value, "推理过程", "complete");
          await wait(450);
          if (
            !slot ||
            slot.style.minHeight ||
            slot.getAnimations().length ||
            Math.abs(slot.offsetHeight - slot.firstElementChild.offsetHeight) >
              1
          )
            throw Error("Stale reservation after completion");
        }
      }
      return logs;
    });
    for (const log of logs) {
      console.log(
        "STREAM_LAYOUT",
        dpr,
        log.phase,
        "frames",
        log.frames,
        "maxRetreat",
        log.maxRetreat,
      );
      assert.ok(
        log.frames > 10 && log.shrink < -10,
        "Exercise real Markdown contraction",
      );
      assert.ok(log.clipped, "Live reasoning must follow the last four lines");
      assert.deepEqual(
        log.drops,
        [],
        "Streaming moved previously rendered content backwards",
      );
      assert.ok(Math.abs(log.gap) < 2, "Follow latest output");
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
