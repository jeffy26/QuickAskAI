import { EventEmitter } from "node:events";
import test from "node:test";
import assert from "node:assert/strict";
import { QianwenCapture } from "./qianwen-capture.mjs";
const url = "https://chat2.qianwen.com/api/v2/chat";
const frame = (resid, content, status) =>
  Buffer.from(
    `data:${JSON.stringify({ error_code: 0, communication: { resid, sessionid: "fixture" }, data: { messages: [{ mime_type: "multi_load/iframe", content, status }] } })}\n\n`,
  );
const tick = () => new Promise((resolve) => setImmediate(resolve));
class Session extends EventEmitter {
  calls = [];
  async send(method, params) {
    this.calls.push({ method, params });
    if (method === "Network.streamResourceContent")
      return { bufferedData: frame(0, "回答", "complete").toString("base64") };
    return {};
  }
}
test("CORS preflight, GET and earlier POST cannot replace the submitted chat response", async () => {
  const session = new Session();
  const capture = new QianwenCapture(
    session,
    () => {},
    async () => {},
  );
  await capture.start();
  session.emit("Network.requestWillBeSent", {
    requestId: "old",
    request: { method: "POST", url },
  });
  capture.armed = true;
  for (const [requestId, method, type] of [
    ["options", "OPTIONS", "Preflight"],
    ["get", "GET", "Fetch"],
    ["old", "POST", "Fetch"],
  ]) {
    if (requestId !== "old")
      session.emit("Network.requestWillBeSent", {
        requestId,
        request: { method, url },
      });
    session.emit("Network.responseReceived", {
      requestId,
      type,
      response: { url, status: 200 },
    });
    session.emit("Network.loadingFinished", { requestId });
  }
  assert.equal(capture.requestId, null);
  assert.equal(capture.done, false);
  session.emit("Network.requestWillBeSent", {
    requestId: "post",
    request: { method: "POST", url },
  });
  session.emit("Network.responseReceived", {
    requestId: "post",
    type: "Fetch",
    response: { url, status: 200 },
  });
  await tick();
  session.emit("Network.loadingFinished", { requestId: "post" });
  await tick();
  assert.equal(capture.requestId, "post");
  assert.equal(capture.stream.content, "回答");
  assert.equal(capture.done, true);
  assert.equal(capture.error, null);
  assert.ok(
    session.calls
      .filter((c) => c.method === "Network.streamResourceContent")
      .every((c) => c.params.requestId === "post"),
  );
  capture.dispose();
  assert.equal(session.listenerCount("Network.responseReceived"), 0);
});
test("stream attachment buffers early chunks after the initial buffered bytes", async () => {
  const session = new Session();
  const original = session.send.bind(session);
  let attach;
  session.send = (method, params) =>
    method === "Network.streamResourceContent"
      ? new Promise((resolve) => (attach = resolve))
      : original(method, params);
  const capture = new QianwenCapture(
    session,
    () => {},
    async () => {},
  );
  await capture.start();
  capture.armed = true;
  session.emit("Network.requestWillBeSent", {
    requestId: "post",
    request: { method: "POST", url },
  });
  session.emit("Network.responseReceived", {
    requestId: "post",
    type: "Fetch",
    response: { url, status: 200 },
  });
  session.emit("Network.dataReceived", {
    requestId: "post",
    data: frame(1, "开始回答", "complete").toString("base64"),
  });
  session.emit("Network.loadingFinished", { requestId: "post" });
  attach({ bufferedData: frame(0, "开始", "processing").toString("base64") });
  await tick();
  assert.equal(capture.stream.content, "开始回答");
  assert.equal(capture.stream.finished, true);
  assert.equal(capture.done, true);
  capture.dispose();
});
test("unavailable response bodies are recoverable read errors; service denials stay fatal", async () => {
  const session = new Session();
  session.send = async (method) => {
    if (method.startsWith("Network.") && method !== "Network.enable")
      throw Error("No resource with given identifier found");
    return {};
  };
  const capture = new QianwenCapture(
    session,
    () => {},
    async () => {},
  );
  await capture.start();
  capture.armed = true;
  session.emit("Network.requestWillBeSent", {
    requestId: "post",
    request: { method: "POST", url },
  });
  session.emit("Network.responseReceived", {
    requestId: "post",
    type: "Fetch",
    response: { url, status: 200 },
  });
  await tick();
  session.emit("Network.loadingFinished", { requestId: "post" });
  await tick();
  assert.equal(capture.done, true);
  assert.match(capture.error.message, /No resource/);
  assert.equal(capture.fatal, false);
  capture.dispose();
  let denied;
  const second = new QianwenCapture(
    session,
    () => {},
    async (detail) => {
      denied = detail;
      throw Error(detail);
    },
  );
  await second.start();
  second.armed = true;
  session.emit("Network.requestWillBeSent", {
    requestId: "deny",
    request: { method: "POST", url },
  });
  session.emit("Network.responseReceived", {
    requestId: "deny",
    type: "Fetch",
    response: { url, status: 429 },
  });
  await tick();
  assert.match(denied, /429/);
  assert.equal(second.fatal, true);
  assert.equal(second.done, true);
  second.dispose();
});

test("publishes growing thinking snapshots before the answer or network completion", async () => {
  const session = new Session();
  session.send = async () => ({ bufferedData: "" });
  const updates = [];
  const capture = new QianwenCapture(
    session,
    (value) => updates.push(value),
    async () => {},
  );
  await capture.start();
  capture.armed = true;
  session.emit("Network.requestWillBeSent", {
    requestId: "post",
    request: { method: "POST", url },
  });
  session.emit("Network.responseReceived", {
    requestId: "post",
    type: "Fetch",
    response: { url, status: 200 },
  });
  await tick();
  for (const [resid, body] of [
    [0, "分析问题"],
    [1, "分析问题，再比较方案"],
  ]) {
    const bytes = Buffer.from(
      `data:${JSON.stringify({ communication: { resid }, data: { messages: [{ mime_type: "bar/workflow", meta_data: { multi_load: [{ type: "bar_thinking", source_seq: "step-1", content: { body, status: "processing" } }] } }] } })}\n\n`,
    );
    // Exercise SSE decoding as well as incremental reasoning extraction.
    for (let i = 0; i < bytes.length; i += 7)
      session.emit("Network.dataReceived", {
        requestId: "post",
        data: bytes.subarray(i, i + 7).toString("base64"),
      });
    assert.equal(updates.at(-1).reasoning, body);
    assert.equal(updates.at(-1).content, "");
    assert.equal(capture.done, false);
  }
  session.emit("Network.dataReceived", {
    requestId: "post",
    data: frame(2, "最终回答", "complete").toString("base64"),
  });
  session.emit("Network.loadingFinished", { requestId: "post" });
  await tick();
  assert.equal(capture.stream.reasoning, "分析问题，再比较方案");
  assert.equal(capture.stream.content, "最终回答");
  assert.equal(capture.done, true);
  capture.dispose();
});
