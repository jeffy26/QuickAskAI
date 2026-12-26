import { expect, it } from "vitest";
import {
  intents,
  summaryPrompt,
  targetPrompt,
  transcript,
  type Intent,
} from "./handoff";
import type { Conversation } from "./types";

it("only transfers visible text and skips failed pairs, drafts and known secrets", () => {
  const text = transcript({
    draft: "private draft",
    messages: [
      {
        role: "user",
        content: "电商系统",
        attachments: [{ path: "C:/private.png" }],
      },
      {
        role: "assistant",
        status: "complete",
        content: "api_key=secret-value",
        reasoning: "private reasoning",
      },
      { role: "user", content: "private followup", requestId: "r" },
      {
        role: "assistant",
        content: "private partial",
        status: "interrupted",
        requestId: "r",
      },
    ],
  } as Conversation);
  expect(text).toContain("电商系统");
  expect(text).toContain("[REDACTED]");
  expect(text).not.toMatch(/private|secret-value/);
});
it("uses five different instructions, preserving the summary", () => {
  const prompts = (Object.keys(intents) as Intent[]).map((intent) =>
    targetPrompt({
      source: "deepseek",
      sourceId: "source",
      summary: "摘要内容",
      intent,
      instruction: "逐条校对",
    }),
  );
  expect(new Set(prompts).size).toBe(5);
  expect(prompts.every((p) => p.includes("摘要内容"))).toBe(true);
  expect(prompts[4]).toContain("逐条校对");
});
it("includes earlier context only when continuing a summary", () => {
  expect(summaryPrompt("")).not.toContain("阶段摘要");
  expect(summaryPrompt("之前的要求")).toContain("之前的要求");
  expect(summaryPrompt("")).toMatch(/对话资料：\n$/);
});
