if(process.env.QUICKASK_ALLOW_DEEPSEEK_LIVE!=="1")throw new Error("DeepSeek 在线诊断默认停用；需要主动设置 QUICKASK_ALLOW_DEEPSEEK_LIVE=1。");
import { DeepSeek } from "../engine/deepseek.mjs";
import { join } from "node:path";
import { writeFile, mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
const dir =
  process.env.QUICKASK_DATA_DIR ||
  join(process.env.LOCALAPPDATA, "ai.quickask.desktop");
const p = new DeepSeek(dir, (e) => console.log("connection:", e.status));
await mkdir(".artifacts", { recursive: true });
const results = [];
async function turn(text, remoteConversationId) {
  const events = [];
  await p.generate(
    {
      conversationId: "live-test",
      requestId: crypto.randomUUID(),
      text,
      remoteConversationId,
      attachments: [],
    },
    (e) => {
      events.push(e);
      if (e.kind !== "delta") console.log(JSON.stringify(e));
    },
  );
  const result = { events };
  results.push(result);
  await writeFile(
    ".artifacts/live-test.json",
    JSON.stringify(results, null, 2),
  );
  const done = events.find((e) => e.kind === "completed");
  assert.ok(
    done,
    events.find((e) => e.kind === "error")?.detail || "Missing completion",
  );
  return {
    remote: done.remoteConversationId,
    text: events.findLast((e) => e.kind === "delta")?.content,
  };
}
try {
  const a = await turn(
    "这是 QuickAskAI 客户端接入测试。请记住本次校验词「青柠纸船42」，只回复这个校验词。",
  );
  assert.match(a.text, /青柠纸船42/);
  await p.close();
  const b = await turn("上一轮的校验词是什么？只回复校验词。", a.remote);
  assert.match(b.text, /青柠纸船42/);
  assert.equal(b.remote, a.remote);
  console.log(
    "LIVE_OK: streaming, true conversation resume after browser restart.",
  );
} finally {
  await p.close();
}
