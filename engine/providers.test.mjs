import test from "node:test";
import assert from "node:assert/strict";
import { QianwenStream, isQianwenChatResponse } from "./qianwen-protocol.mjs";
import { TaskRunner } from "./task-runner.mjs";
import { restrictionFromText, WebProvider } from "./web-provider.mjs";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("Qianwen snapshots, UTF-8 chunk boundaries, reasoning and duplicate frames", () => {
  const stream = new QianwenStream();
  const frames = [
    {
      communication: { sessionid: "test-session", resid: 0 },
      data: {
        messages: [
          {
            mime_type: "bar/workflow",
            meta_data: {
              multi_load: [
                {
                  type: "bar_thinking",
                  source_seq: "step1",
                  content: { body: "思考中" },
                },
              ],
            },
          },
        ],
      },
    },
    {
      communication: { resid: 1 },
      data: {
        messages: [
          {
            mime_type: "multi_load/iframe",
            content: "蓝桔",
            status: "processing",
          },
        ],
      },
    },
    {
      communication: { resid: 2 },
      data: {
        messages: [
          {
            mime_type: "multi_load/iframe",
            content: "蓝桔42",
            status: "complete",
          },
        ],
      },
    },
  ];
  const bytes = Buffer.from(
    frames.map((p) => `data:${JSON.stringify(p)}\r\n\r\n`).join(""),
  );
  for (let i = 0; i < bytes.length; i += 3)
    stream.push(bytes.subarray(i, i + 3));
  stream.end();
  stream.patch(frames[1]);
  assert.equal(stream.content, "蓝桔42");
  assert.equal(stream.reasoning, "思考中");
  assert.equal(stream.remoteId, "test-session");
  assert.equal(stream.finished, true);
});
test("Qianwen keeps split thinking placeholders out of streamed and final answers", () => {
  const updates = [];
  const stream = new QianwenStream((value) => updates.push(value.content));
  const append = (content, status = "processing") =>
    stream.patch({
      data: {
        messages: [
          { mime_type: "multi_load/iframe", action: "append", content, status },
        ],
      },
    });
  append("[");
  append("(multimodal_chat_");
  append("think_12)");
  append("][(multimodal_chat_think_2)]好的");
  append("，我在！", "complete");
  assert.deepEqual(updates, ["", "", "", "好的", "好的，我在！"]);
  assert.equal(stream.finished, true);
  assert.equal(stream.reasoning, "");
});

test("Qianwen errors and incomplete streams are not successful replies", () => {
  const stream = new QianwenStream();
  stream.patch({
    data: {
      messages: [
        {
          mime_type: "multi_load/iframe",
          content: "partial",
          status: "processing",
        },
      ],
    },
  });
  stream.end();
  assert.equal(stream.finished, false);
  assert.throws(
    () => stream.patch({ error_code: 429, error_msg: "请求过于频繁" }),
    /频繁/,
  );
});
test("queue deduplicates request IDs and cancels only restricted provider's pending work", async () => {
  const events = [];
  let release;
  let dsCalls = 0,
    qwCalls = 0;
  const deepseek = {
    blocked: null,
    assertAvailable() {
      if (this.blocked) throw Error("restricted");
    },
    async generate() {
      dsCalls++;
      await new Promise((r) => (release = r));
      this.blocked = "restricted";
    },
    async close() {},
  };
  const qianwen = {
    assertAvailable() {},
    async generate(t, n) {
      qwCalls++;
      n({ kind: "completed" });
    },
    async close() {},
  };
  const runner = new TaskRunner({ deepseek, qianwen }, (e) => events.push(e));
  runner.settings.memoryMode = "ready";
  const task = {
    provider: "deepseek",
    requestId: "r1",
    conversationId: "c1",
    text: "test",
  };
  runner.submit(task);
  assert.equal(runner.submit(task).duplicate, true);
  assert.throws(() => runner.submit({ ...task, text: "other" }), /编号/);
  runner.submit({ ...task, requestId: "r2", conversationId: "c2" });
  runner.submit({
    ...task,
    provider: "qianwen",
    requestId: "r3",
    conversationId: "c3",
  });
  assert.deepEqual(
    events.filter((e) => e.kind === "preparing").map((e) => e.requestId),
    ["r1"],
  );
  release();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(dsCalls, 1);
  assert.equal(qwCalls, 1);
  assert.deepEqual(
    events.filter((e) => e.kind === "preparing").map((e) => e.requestId),
    ["r1", "r3"],
  );
  assert.ok(events.some((e) => e.requestId === "r2" && e.kind === "error"));
  assert.ok(
    events.some(
      (e) =>
        e.requestId === "r3" &&
        e.provider === "qianwen" &&
        e.kind === "completed",
    ),
  );
  assert.throws(
    () => runner.submit({ ...task, requestId: "r4", conversationId: "c4" }),
    /restricted/,
  );
  await runner.close();
});
test("restrictions persist across restarts and ordinary questions do not match", async () => {
  assert.equal(restrictionFromText("怎么减少封号风险？"), null);
  assert.match(
    restrictionFromText(
      "由于违反用户使用规范，你的账号已被禁言至 2026 年 11 月 2 日",
    ),
    /禁言/,
  );
  const dir = await mkdtemp(join(tmpdir(), "quickask-guard-"));
  try {
    const options = {
      name: "fixture",
      origin: "https://example.invalid",
      profile: join(dir, "profile"),
      input: "textarea",
    };
    const p = new WebProvider(dir, () => {}, options);
    await assert.rejects(() => p.block("请求过于频繁"));
    const restarted = new WebProvider(dir, () => {}, options);
    await restarted.configure({});
    assert.throws(() => restarted.assertAvailable(), /已暂停/);
    await restarted.clearRestriction();
    restarted.assertAvailable();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("worker loads persisted restrictions before the first back-to-back send", async () => {
  const dir = await mkdtemp(join(tmpdir(), "quickask-init-"));
  try {
    await writeFile(
      join(dir, "restriction.json"),
      JSON.stringify({ detail: "账号已被禁言" }),
    );
    const worker = spawn(
      process.execPath,
      [
        new URL("./index.mjs", import.meta.url).pathname.replace(
          /^\/(.:\/)/,
          "$1",
        ),
        dir,
      ],
      { stdio: ["pipe", "pipe", "pipe"], windowsHide: true },
    );
    const reply = await new Promise((resolve, reject) => {
      let buffer = "";
      const timer = setTimeout(() => {
        worker.kill();
        reject(Error("worker timeout"));
      }, 10000);
      worker.once("error", reject);
      worker.stdout.on("data", (chunk) => {
        buffer += chunk;
        let end;
        while ((end = buffer.indexOf("\n")) >= 0) {
          const frame = JSON.parse(buffer.slice(0, end));
          buffer = buffer.slice(end + 1);
          if (frame.id === "send") {
            clearTimeout(timer);
            resolve(frame);
          }
        }
      });
      worker.stdin.write(
        JSON.stringify({
          version: 1,
          id: "init",
          method: "initialize",
          params: { browserPath: "/nonexistent-test-browser" },
        }) +
          "\n" +
          JSON.stringify({
            version: 1,
            id: "send",
            method: "send",
            params: {
              provider: "deepseek",
              requestId: "r",
              conversationId: "c",
              text: "local test",
            },
          }) +
          "\n",
      );
    });
    assert.match(reply.error, /已暂停请求/);
    worker.stdin.end();
    await new Promise((resolve) => worker.once("exit", resolve));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Qianwen website and chat2 response hosts are recognized without matching lookalikes", () => {
  assert.equal(
    isQianwenChatResponse("https://chat2.qianwen.com/api/v2/chat"),
    true,
  );
  assert.equal(
    isQianwenChatResponse("https://www.qianwen.com/api/v2/chat"),
    true,
  );
  assert.equal(
    isQianwenChatResponse("https://chat2.qianwen.com.example.org/api/v2/chat"),
    false,
  );
  assert.equal(
    isQianwenChatResponse("http://chat2.qianwen.com/api/v2/chat"),
    false,
  );
  assert.equal(
    isQianwenChatResponse("https://chat2.qianwen.com/api/v2/history"),
    false,
  );
});
