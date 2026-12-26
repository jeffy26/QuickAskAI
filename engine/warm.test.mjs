import test from "node:test";
import assert from "node:assert/strict";
import { TaskRunner } from "./task-runner.mjs";
const tick = () => new Promise((r) => setImmediate(r));
test("eco releases after four idle hours and a live policy change resets the timer", async (t) => {
  const fourHours = 14_400_000;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let closed = 0;
  const provider = {
    async ready() {},
    async close() {
      closed++;
    },
  };
  const runner = new TaskRunner({ deepseek: provider }, () => {});
  await runner.warm("deepseek");
  t.mock.timers.tick(600_000);
  assert.equal(closed, 0);
  await runner.warm("deepseek");
  t.mock.timers.tick(fourHours - 1);
  assert.equal(closed, 0);
  t.mock.timers.tick(1);
  assert.equal(closed, 1);
  await runner.warm("deepseek");
  t.mock.timers.tick(fourHours - 1);
  runner.updateSettings({ memoryMode: "ready" });
  t.mock.timers.tick(fourHours + 1);
  assert.equal(closed, 1);
  runner.updateSettings({ memoryMode: "eco" });
  t.mock.timers.tick(fourHours - 1);
  assert.equal(closed, 1);
  t.mock.timers.tick(1);
  assert.equal(closed, 2);
});
test("an expired login check refreshes once without switching mode or sending", async () => {
  let finish;
  const calls = [];
  const provider = {
    ready() {
      calls.push("navigate");
    },
    setThinking() {
      calls.push("mode");
    },
    check(options) {
      calls.push(options);
      return new Promise((resolve) => {
        finish = resolve;
      });
    },
  };
  const runner = new TaskRunner({ doubao: provider }, () => {});
  runner.settings.memoryMode = "ready";
  const pending = runner.warm("doubao", undefined, true, true);
  await tick();
  assert.deepEqual(await runner.warm("doubao", undefined, true, true), {
    skipped: true,
  });
  finish();
  assert.deepEqual(await pending, { warmed: true });
  assert.deepEqual(calls, [{ refresh: true }]);
});
test("page recovery keeps warmup away and allows an explicit unsent retry", async () => {
  let sends = 0;
  const provider = {
    assertAvailable() {},
    async ready() {
      throw Error("unexpected navigation");
    },
    async generate(task, notify) {
      sends++;
      this.needsAttention = true;
      notify({ kind: "error", status: "not_sent", pageIssue: {} });
    },
    async close() {},
  };
  const runner = new TaskRunner({ doubao: provider }, () => {});
  const task = { provider: "doubao", text: "same draft", conversationId: "c" };
  runner.submit({ ...task, requestId: "first" });
  await tick();
  assert.equal((await runner.warm("doubao")).skipped, true);
  assert.equal(sends, 1);
  runner.submit({ ...task, requestId: "second" });
  await tick();
  assert.equal(sends, 2);
  await runner.close();
});
test("cancelling while warmup is pending never sends the question afterward", async () => {
  let release,
    sends = 0;
  const events = [];
  const provider = {
    assertAvailable() {},
    ready() {
      return new Promise((r) => (release = r));
    },
    async generate() {
      sends++;
    },
    async close() {},
  };
  const runner = new TaskRunner({ doubao: provider }, (e) => events.push(e));
  runner.settings.memoryMode = "ready";
  const warming = runner.warm("doubao");
  await tick();
  runner.submit({
    provider: "doubao",
    conversationId: "c",
    requestId: "r",
    text: "x",
  });
  await runner.cancel("r");
  release();
  await warming;
  await tick();
  assert.equal(sends, 0);
  assert.equal(events.at(-1).kind, "interrupted");
  await runner.close();
});
test("an immediate send waits for in-flight warmup without rejecting or duplicating submission", async () => {
  let release,
    sends = 0,
    ready = 0;
  const provider = {
    assertAvailable() {},
    ready() {
      ready++;
      return new Promise((r) => (release = r));
    },
    async generate(task, notify) {
      sends++;
      notify({ kind: "completed" });
    },
    async close() {},
  };
  const runner = new TaskRunner({ doubao: provider }, () => {});
  runner.settings.memoryMode = "ready";
  const warming = runner.warm("doubao", "A");
  await tick();
  assert.equal((await runner.warm("doubao", "A")).skipped, true);
  assert.equal(
    runner.submit({
      provider: "doubao",
      conversationId: "c",
      requestId: "r",
      text: "x",
    }).accepted,
    true,
  );
  assert.equal(sends, 0);
  release();
  await warming;
  await tick();
  assert.equal(sends, 1);
  assert.equal(ready, 1);
  await runner.close();
});
test("warmup cannot navigate an active conversation or contact a restricted provider", async () => {
  let calls = 0;
  const provider = {
    ready() {
      calls++;
    },
    blocked: "restricted",
    async close() {},
  };
  const runner = new TaskRunner({ doubao: provider }, () => {});
  runner.settings.memoryMode = "ready";
  assert.equal((await runner.warm("doubao")).skipped, true);
  provider.blocked = null;
  runner.running = { requestId: "active" };
  assert.equal((await runner.warm("doubao")).skipped, true);
  assert.equal(calls, 0);
  runner.running = null;
  await runner.close();
});
