if(process.env.QUICKASK_ALLOW_DEEPSEEK_LIVE!=="1")throw new Error("DeepSeek 在线诊断默认停用；需要主动设置 QUICKASK_ALLOW_DEEPSEEK_LIVE=1。");
import { DeepSeek } from "../engine/deepseek.mjs";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
const p = new DeepSeek(
  join(process.env.LOCALAPPDATA, "ai.quickask.desktop"),
  () => {},
);
let remote;
async function turn(text, remoteConversationId, attachments = []) {
  const ev = [];
  await p.generate({ text, remoteConversationId, attachments }, (e) => {
    ev.push(e);
    if (e.kind !== "delta") console.log(JSON.stringify(e));
  });
  const done = ev.find((e) => e.kind === "completed");
  assert.ok(
    done,
    ev.find((e) => e.kind === "error")?.detail || "no completion",
  );
  return {
    id: done.remoteConversationId,
    text: ev.findLast((e) => e.kind === "delta")?.content,
  };
}
try {
  const a = await turn(
    "这是独立会话验证。本会话校验词是「蓝莓风铃73」。只回复这个词。",
  );
  remote = a.id;
  assert.notEqual(a.id, "9b835793-c500-4c02-8c73-4b8c3cd1534a");
  const b = await turn("本会话的校验词是什么？只回复校验词。", a.id);
  assert.match(b.text, /蓝莓风铃73/);
  const c = await turn(
    "上一轮的校验词是什么？只回复校验词。",
    "9b835793-c500-4c02-8c73-4b8c3cd1534a",
  );
  assert.match(c.text, /青柠纸船42/);
  console.log("ISOLATION_OK");
  const image = await turn(
    "这张图标的主要颜色是什么？一句话回答。",
    undefined,
    [{ path: resolve("src-tauri/icons/icon.png") }],
  );
  await writeFile(".artifacts/image-test.json", JSON.stringify(image, null, 2));
  console.log("IMAGE_OK");
  let cancelRequested = false;
  const events = [];
  await p.generate(
    {
      text: "请详细写一篇5000字的计算机发展史。",
      remoteConversationId: remote,
      attachments: [],
    },
    (e) => {
      events.push(e);
      if (e.kind === "delta" && e.content && !cancelRequested) {
        cancelRequested = true;
        p.page
          .locator(".ds-icon-button, .ds-button--primary")
          .evaluateAll((es) =>
            es.map((e) => ({
              label: e.getAttribute("aria-label"),
              title: e.getAttribute("title"),
              class: e.className,
              html: e.outerHTML.slice(0, 1200),
            })),
          )
          .then((x) =>
            writeFile(
              ".artifacts/stop-controls.json",
              JSON.stringify(x, null, 2),
            ),
          )
          .then(() => p.cancel());
      }
    },
  );
  assert.ok(events.some((e) => e.kind === "interrupted"));
  console.log("CANCEL_OK");
} finally {
  await p.close();
}
