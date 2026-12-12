import test from "node:test";
import assert from "node:assert/strict";
import { reconcileResponse } from "./response-snapshot.mjs";
test("a page read without tool cards cannot erase captured search activity or the final title", () => {
  const result = reconcileResponse(
    {
      content: "",
      reasoning: "先思考。\n\n> 搜索 1 个关键词，参考 6 篇资料\n\n后思考。",
      reasoningTools: ["搜索 1 个关键词，参考 6 篇资料"],
      reasoningTitle: "已完成思考，参考 6 篇资料",
      finished: true,
    },
    {
      content: "回答",
      reasoning: "先思考。后思考。",
      reasoningTitle: "正在思考",
    },
  );
  assert.match(result.reasoning, /搜索 1 个关键词/);
  assert.equal(result.reasoningTitle, "已完成思考，参考 6 篇资料");
});

test("a delayed final paragraph cannot replace the full streamed answer", () => {
  const content =
    "成都今天晴转多云。\n\n- 白天适合外出。\n- 晚上注意保暖。\n\n需要明天的天气吗？";
  const result = reconcileResponse(
    { content, reasoning: "分析气温，再比较昼夜温差" },
    {
      content: "- 晚上注意保暖。\n\n需要明天的天气吗？",
      reasoning: "分析气温",
      complete: true,
    },
  );
  assert.equal(result.content, content);
  assert.equal(result.reasoning, "分析气温，再比较昼夜温差");
  assert.equal(result.complete, true);
});
test("a verified full webpage can extend a partial protocol reply and preserve thinking", () => {
  const result = reconcileResponse(
    { content: "结尾。", reasoning: "完整思考" },
    { content: "开头。中段。结尾。", reasoning: "", complete: true },
  );
  assert.equal(result.content, "开头。中段。结尾。");
  assert.equal(result.reasoning, "完整思考");
});
test("DOM-only recovery preserves already received content during a thinking-only render", () => {
  const result = reconcileResponse(
    null,
    { content: "", reasoning: "推理" },
    { content: "完整回答", reasoning: "" },
  );
  assert.equal(result.content, "完整回答");
  assert.equal(result.reasoning, "推理");
});
