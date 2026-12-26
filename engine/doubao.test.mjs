import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DoubaoStream, isDoubaoChatResponse } from "./doubao-protocol.mjs";
import { exportChat } from "./export.mjs";
import { Doubao } from "./doubao.mjs";

test("temporary Doubao routes and stream acknowledgements never become history IDs", async () => {
  const provider = new Doubao("fixture", () => {});
  const temporary = "local_1234567890123456";
  provider.page = { url: () => "https://www.doubao.com/chat/" + temporary };
  assert.equal(provider.remoteId(), null);
  await assert.rejects(provider.ready(temporary), /未发送消息/);
  const stream = new DoubaoStream(() => {});
  stream.patch({ ack_client_meta: { conversation_id: temporary } });
  assert.equal(stream.remoteId, null);
  stream.patch({ ack_client_meta: { conversation_id: "456" } });
  stream.patch({ conversation_id: temporary });
  assert.equal(stream.remoteId, "456");
});

const frame = (event, value, id) =>
  `${id ? `id:${id}\n` : ""}event:${event}\ndata:${JSON.stringify(value)}\n\n`;
test("Doubao publishes thinking titles immediately and preserves ordered search activities and sources", () => {
  const updates = [];
  const stream = new DoubaoStream((value) => updates.push(value));
  const block = (value) => stream.patch({ content_blocks_v2: [value] });
  block({
    block_type: 10040,
    block_id: "thought",
    content: {
      thinking_block: {
        streaming_title: "正在思考",
        finish_title: "已完成思考，参考 6 篇资料",
      },
    },
  });
  assert.equal(updates[0].reasoningTitle, "正在思考");
  assert.equal(updates[0].reasoning, "");
  block({
    block_type: 10000,
    block_id: "before",
    parent_id: "thought",
    content: { text_block: { text: "先检索天气。" } },
  });
  block({
    block_type: 10025,
    block_id: "search",
    parent_id: "thought",
    content: {
      search_query_result_block: {
        summary: "搜索 1 个关键词，参考 6 篇资料",
        queries: ["成都未来一周天气"],
        results: [
          {
            text_card: {
              title: "天气来源",
              url: "https://weather.example/forecast",
            },
          },
          { text_card: { title: "unsafe", url: "javascript:alert(1)" } },
        ],
      },
    },
  });
  block({
    block_type: 10000,
    block_id: "after",
    parent_id: "thought",
    content: { text_block: { text: "再比较适宜的日期。" } },
  });
  block({
    block_type: 10040,
    block_id: "thought",
    is_finish: true,
    content: { thinking_block: {} },
  });
  block({
    block_type: 10000,
    block_id: "answer",
    content: { text_block: { text: "周三适合户外。" } },
  });
  assert.equal(stream.content, "周三适合户外。");
  assert.ok(
    stream.reasoning.indexOf("先检索") <
      stream.reasoning.indexOf("搜索 1 个关键词"),
  );
  assert.ok(
    stream.reasoning.indexOf("搜索 1 个关键词") <
      stream.reasoning.indexOf("再比较"),
  );
  assert.match(stream.reasoning, /成都未来一周天气/);
  assert.match(
    stream.reasoning,
    /\[天气来源\]\(https:\/\/weather\.example\/forecast\)/,
  );
  assert.doesNotMatch(stream.reasoning, /javascript:/);
  assert.equal(stream.reasoningTitle, "已完成思考，参考 6 篇资料");
  const completed = new DoubaoStream();
  completed.patch({
    content_blocks_v2: [
      { block_type: 10040, block_id: "t", is_finish: true },
      {
        block_type: 10000,
        block_id: "a",
        parent_id: "t",
        content: { text_block: { text: "已完成的推理" } },
      },
    ],
  });
  assert.equal(completed.reasoning, "已完成的推理");
  assert.equal(completed.content, "");
});
test("Doubao block append/replace/delete operations retain the complete answer", () => {
  const stream = new DoubaoStream();
  const patch = (text, type = 1, blockType = type) =>
    stream.patch({
      patch_op: [
        {
          patch_object: 1,
          patch_type: type,
          patch_value: {
            content_block: [
              {
                block_id: "weather",
                block_type: 10000,
                patch_type: blockType,
                content: { text_block: { text } },
              },
            ],
          },
        },
      ],
    });
  patch("成都今天晴转多云。", 2);
  patch("\n\n- 白天适合外出。");
  patch("\n- 晚上会慢慢变凉，出门记得加件薄外套。");
  patch("\n\n要不要我顺便告诉你明天的天气？");
  const full =
    "成都今天晴转多云。\n\n- 白天适合外出。\n- 晚上会慢慢变凉，出门记得加件薄外套。\n\n要不要我顺便告诉你明天的天气？";
  assert.equal(stream.content, full);
  patch("修订后的完整回答", 2);
  assert.equal(
    stream.content,
    "修订后的完整回答",
    "Explicit replace remains authoritative",
  );
  patch("（附注）", 2, 1);
  assert.equal(
    stream.content,
    "修订后的完整回答（附注）",
    "Per-block operation overrides the container",
  );
  stream.patch({
    content_blocks_v2: [
      {
        block_type: 10000,
        block_id: "extra",
        content: { text_block: { text: "另一个文本块" } },
      },
    ],
  });
  patch("", 3);
  assert.equal(
    stream.content,
    "另一个文本块",
    "Delete removes only the specified block",
  );
});
test("Doubao named SSE preserves split UTF-8, thinking, block snapshots and duplicate event IDs", () => {
  const values = [];
  const stream = new DoubaoStream((value) => values.push(value));
  const initial =
    frame("SSE_ACK", { ack_client_meta: { conversation_id: "remote-A" } }) +
    frame("STREAM_CHUNK", {
      patch_op: [
        {
          patch_value: {
            content_block: [{ block_type: 10040, block_id: "thinking" }],
          },
        },
      ],
    }) +
    frame("CHUNK_DELTA", { text: "先思考中文。" }, "1") +
    frame("CHUNK_DELTA", { text: "先思考中文。" }, "1") +
    frame("STREAM_CHUNK", {
      content: {
        content_block: [
          { block_type: 10040, block_id: "thinking", is_finish: true },
          {
            block_type: 10000,
            block_id: "answer",
            content: { text_block: { text: "" } },
          },
        ],
      },
    }) +
    frame("CHUNK_DELTA", { text: "回答" }, "2") +
    frame("CHUNK_DELTA", { text: "完成" }, "3") +
    frame("SSE_REPLY_END", {});
  const bytes = Buffer.from(initial);
  for (let i = 0; i < bytes.length; i += 3)
    stream.push(bytes.subarray(i, i + 3));
  stream.end();
  assert.equal(stream.remoteId, "remote-A");
  assert.equal(stream.content, "回答完成");
  assert.equal(stream.reasoning, "先思考中文。");
  assert.ok(stream.finished);
  assert.ok(values.some((v) => v.reasoning && !v.content));
  stream.patch({
    content: {
      content_block: [
        {
          block_type: 10000,
          block_id: "answer",
          content: { text_block: { text: "回答完成" } },
        },
      ],
    },
  });
  assert.equal(stream.content, "回答完成");
});
test("Doubao legacy frames, incomplete streams and service limits stay distinguishable", () => {
  const stream = new DoubaoStream();
  stream.patch({
    event_type: 2002,
    event_data: JSON.stringify({ conversation_id: "legacy" }),
  });
  stream.patch({
    event_type: 2001,
    event_data: JSON.stringify({
      message: {
        content_type: 2008,
        content: JSON.stringify({ think: "思考" }),
      },
    }),
  });
  stream.patch({
    event_type: 2001,
    event_data: JSON.stringify({
      message: {
        content_type: 2001,
        content: JSON.stringify({ text: "回答" }),
      },
    }),
  });
  stream.end();
  assert.equal(stream.content, "回答");
  assert.equal(stream.reasoning, "思考");
  assert.equal(stream.finished, false);
  stream.patch({ event_type: 2003 });
  assert.equal(stream.finished, true);
  assert.throws(
    () => stream.frame(frame("STREAM_ERROR", { error_code: 710022004 })),
    (error) => error.serviceError && error.restricted,
  );
  const json = new DoubaoStream();
  assert.throws(
    () => json.frame('{"code":401,"message":"login expired"}'),
    (error) => error.serviceError,
  );
});
test("Doubao response filters accept only the real HTTPS completion endpoints", () => {
  assert.ok(
    isDoubaoChatResponse("https://www.doubao.com/chat/completion?ignored=1"),
  );
  assert.ok(
    isDoubaoChatResponse("https://www.doubao.com/samantha/chat/completion"),
  );
  for (const url of [
    "http://www.doubao.com/chat/completion",
    "https://www.doubao.com.evil.invalid/chat/completion",
    "https://www.doubao.com/chat/history",
    "not a url",
  ])
    assert.equal(isDoubaoChatResponse(url), false);
});
test("Doubao Markdown export attributes the assistant and reasoning correctly", async () => {
  const dir = await mkdtemp(join(tmpdir(), "quickask-doubao-export-"));
  try {
    const path = join(dir, "豆包对话.md");
    await exportChat({
      path,
      format: "md",
      includeReasoning: true,
      conversation: {
        provider: "doubao",
        title: "测试",
        messages: [
          { role: "user", content: "问题" },
          { role: "assistant", content: "回答", reasoning: "思考" },
        ],
      },
    });
    const text = await readFile(path, "utf8");
    assert.match(text, /## 豆包/);
    assert.match(text, /思考/);
    assert.doesNotMatch(text, /DeepSeek|千问/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
