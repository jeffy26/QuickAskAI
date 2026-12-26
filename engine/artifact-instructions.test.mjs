import test from "node:test";
import assert from "node:assert/strict";
import {
  artifactInstructions,
  interactiveTurn,
  originalQuestion,
} from "./artifact-instructions.mjs";
import { TaskRunner } from "./task-runner.mjs";
import { DeepSeek } from "./deepseek.mjs";

test("missing, disabled and invalid preferences send the original text unchanged", () => {
  for (const value of [undefined, false, "true", 1, null]) {
    const task = { text: "第一条消息  ", interactiveArtifacts: value };
    assert.equal(interactiveTurn(task), task);
    assert.equal(task.text, "第一条消息  ");
    assert.equal(task.hasArtifactInstructions, undefined);
  }
});

test("only the first actual website turn receives the format contract, in the same message", async () => {
  for (const name of ["deepseek", "qianwen", "doubao"]) {
    const sent = [];
    const provider = {
      assertAvailable() {},
      async generate(task) {
        sent.push(task);
      },
      async close() {},
    };
    const runner = new TaskRunner({ [name]: provider }, () => {});
    const first = {
      provider: name,
      conversationId: "a",
      requestId: "first",
      text: "解释抛物线",
      interactiveArtifacts: true,
      thinking: true,
    };
    runner.submit(first);
    assert.equal(runner.submit(first).duplicate, true);
    await new Promise((resolve) => setImmediate(resolve));
    runner.submit({
      ...first,
      requestId: "next",
      remoteConversationId: "thread",
      text: "做一个可交互演示",
    });
    await new Promise((resolve) => setImmediate(resolve));
    runner.submit({
      ...first,
      requestId: "handoff",
      conversationId: "b",
      freshHandoff: true,
      text: "交接要求",
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(first.text, "解释抛物线");
    assert.equal(sent.length, 3);
    assert.equal(sent[0].text, first.text + "\n\n" + artifactInstructions);
    assert.equal(sent[1].text, "做一个可交互演示");
    assert.equal(sent[2].text, "交接要求\n\n" + artifactInstructions);
    assert.equal(sent[2].thinking, true);
    await runner.close();
  }
});

test("the suffix round-trips images, multiline drafts, code, and literal marker text", () => {
  for (const text of [
    "",
    "🪐\n\n演示一个公转动画",
    "【/Interactive Artifacts】",
    "a\n\n" + artifactInstructions,
  ]) {
    const attachments = [{ id: "picture" }];
    const outgoing = interactiveTurn({
      text,
      attachments,
      interactiveArtifacts: true,
    });
    assert.equal(outgoing.attachments, attachments);
    assert.equal(
      originalQuestion(outgoing.text.replaceAll("\n", "\r\n")),
      text,
    );
    assert.equal(
      originalQuestion(text + "\n【/Interactive Artifacts】"),
      text + "\n【/Interactive Artifacts】",
    );
  }
});

test("DeepSeek history snapshots keep the initial user text clean after a cold reopen", async () => {
  const ds = new DeepSeek("fixture", () => {});
  const history = {
    chat_session: { id: "resume" },
    chat_messages: [
      {
        role: "USER",
        message_id: "u",
        status: "FINISHED",
        fragments: [
          {
            type: "REQUEST",
            content: interactiveTurn({
              text: "hello",
              interactiveArtifacts: true,
            }).text,
          },
        ],
      },
      {
        role: "ASSISTANT",
        message_id: "a",
        status: "FINISHED",
        fragments: [{ type: "RESPONSE", content: "hello back" }],
      },
    ],
  };
  let url = "about:blank";
  ds.open = ds.waitForComposer = ds.confirmLogin = async () => {};
  ds.page = {
    url: () => url,
    goto: async (target) => {
      url = target;
    },
    waitForResponse: async () => ({
      json: async () => ({ code: 0, data: { biz_data: history } }),
    }),
  };
  const events = [];
  await ds.ready("resume", (e) => events.push(e));
  assert.deepEqual(
    events[0].messages.map((m) => m.content),
    ["hello", "hello back"],
  );
  assert.ok(!JSON.stringify(events).includes("Interactive Artifacts"));
});
