// Real incremental HTTP/SSE over local TCP, using installed Edge headlessly.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { ChatCapture } from "../engine/chat-capture.mjs";
import { DoubaoStream } from "../engine/doubao-protocol.mjs";
import { QianwenStream } from "../engine/qianwen-protocol.mjs";
import { findBrowsers } from "../engine/browser.mjs";
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const written = {};
const server = createServer(async (req, res) => {
  if (req.method !== "POST") {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end("<!doctype html><title>Local stream fixture</title>");
    return;
  }
  const kind = req.url.slice(1);
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
  });
  res.flushHeaders();
  written[kind] = { first: 0, end: 0 };
  for (let n = 0; n < 4; n++) {
    const text = ["开头。", "中段。", "结尾。", "完成。"][n];
    const packet =
      kind === "doubao"
        ? {
            patch_op: [
              {
                patch_type: 1,
                patch_object: 1,
                patch_value: {
                  content_block: [
                    {
                      block_id: "answer",
                      block_type: 10000,
                      patch_type: 1,
                      content: { text_block: { text } },
                    },
                  ],
                },
              },
            ],
          }
        : {
            communication: { resid: n, sessionid: "local" },
            data: {
              messages: [
                {
                  mime_type: "text/markdown",
                  action: "append",
                  content: text,
                  status: n === 3 ? "complete" : "processing",
                },
              ],
            },
          };
    written[kind].first ||= Date.now();
    res.write(
      `${kind === "doubao" ? "event:STREAM_CHUNK\n" : ""}data:${JSON.stringify(packet)}\n\n`,
    );
    await pause(180);
  }
  written[kind].end = Date.now();
  res.end(kind === "doubao" ? "event:SSE_REPLY_END\ndata:{}\n\n" : "");
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({
  executablePath: findBrowsers()[0].path,
  headless: true,
});
try {
  const page = await browser.newPage();
  await page.goto(origin);
  for (const [kind, Stream] of [
    ["doubao", DoubaoStream],
    ["qianwen", QianwenStream],
  ]) {
    const session = await page.context().newCDPSession(page);
    const updates = [];
    const capture = new ChatCapture(
      session,
      (value) => updates.push({ ...value, at: Date.now() }),
      async () => {},
      () => {},
      { Stream, matches: (url) => url === `${origin}/${kind}`, name: kind },
    );
    await capture.start();
    capture.armed = true;
    const received = page.evaluate(
      async (url) => (await fetch(url, { method: "POST" })).text(),
      `${origin}/${kind}`,
    );
    await received;
    const end = Date.now() + 3000;
    while (!capture.done && Date.now() < end) await pause(10);
    assert.equal(capture.error, null);
    assert.equal(capture.stream.content, "开头。中段。结尾。完成。");
    assert.ok(
      updates[0].at < written[kind].end,
      "Must publish before HTTP response completion",
    );
    const latency = updates[0].at - written[kind].first;
    assert.ok(latency < 250, `${kind} first publication delayed ${latency}ms`);
    console.log(
      JSON.stringify({
        kind,
        firstChunkToPublicationMs: latency,
        incrementalUpdates: updates.length,
        fallback: capture.fallback,
      }),
    );
    capture.dispose();
    await session.detach();
  }
  console.log(
    "STREAM_TRANSPORT_OK: both providers publish real local HTTP chunks before response completion, with complete prefix/middle/tail.",
  );
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
}
