import test from "node:test";
import assert from "node:assert/strict";
import { planSummary } from "./handoff-input.mjs";

const prefix = "QA-Handoff-" + "x".repeat(36) + "\n" + "提示".repeat(120);

test("an ordinary long transcript fits a single DeepSeek or Doubao request", () => {
  const text = "对话".repeat(30_000);
  for (const provider of ["deepseek", "doubao"]) {
    assert.deepEqual(planSummary(provider, prefix, text), {
      text: prefix + text,
      consumed: text.length,
    });
  }
  assert.equal(planSummary("qianwen", prefix, text).text.length, 9500);
  assert.equal(
    planSummary("doubao", prefix, text.repeat(2)).text.length,
    90_000,
  );
});

test("the full prompt counts, including the actual prior summary, even at the exact boundary", () => {
  for (const previous of [0, 150, 2200, 3000]) {
    const heading = prefix + "前".repeat(previous);
    const text = "字".repeat(9500 - heading.length);
    const full = planSummary("qianwen", heading, text);
    assert.equal(full.text, heading + text);
    assert.equal(
      planSummary("qianwen", heading, text + "!").consumed,
      text.length,
    );
  }
  assert.throws(() => planSummary("qianwen", prefix, "a", 200), /未发送/);
});

test("live limits can both shrink and expand a provider's default", () => {
  const transcript = "字".repeat(24_000);
  assert.equal(
    planSummary("deepseek", prefix, transcript, 12000).text.length,
    10800,
  );
  assert.equal(
    planSummary("doubao", prefix, transcript, 15000).text.length,
    13500,
  );
  assert.equal(
    planSummary("qianwen", prefix, transcript, 32000).consumed,
    transcript.length,
  );
});

test("preserves message boundaries and Unicode when the previous summary varies", () => {
  const first = "字".repeat(8_500);
  const input = first + "\n" + "😀".repeat(18_000) + "\n结束";
  let offset = 0,
    joined = "";
  for (let i = 0; offset < input.length; i++) {
    const heading = prefix + "前".repeat(i % 2 ? 2200 : 901 * Math.min(i, 1));
    const next = planSummary("qianwen", heading, input.slice(offset));
    assert.ok(next.text.length <= 9500 && next.consumed > 0);
    if (i === 0) assert.equal(next.consumed, first.length);
    const segment = next.text.slice(heading.length);
    assert.equal(segment.isWellFormed(), true);
    joined += segment;
    offset += next.consumed;
  }
  assert.equal(joined, input);
});

test("DeepSeek reserves context for the answer and accounts for text composition", () => {
  const n = 900_000;
  assert.equal(planSummary("deepseek", prefix, "a".repeat(n)).consumed, n);
  const chinese = planSummary("deepseek", prefix, "字".repeat(n));
  assert.ok(chinese.consumed > 790_000 && chinese.consumed < 800_000);
});
