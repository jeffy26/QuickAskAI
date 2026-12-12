import { test } from "node:test";
import assert from "node:assert/strict";
import { CompletionStream } from "./protocol.mjs";
const frame = (o) => `data: ${JSON.stringify(o)}\r\n\r\n`;
test("preserves Chinese across every byte boundary and separates reasoning", () => {
  const parser = new CompletionStream();
  const bytes = Buffer.from(
    frame({
      v: { response: { fragments: [{ type: "THINK", content: "思考" }] } },
    }) +
      frame({
        p: "response/fragments",
        o: "APPEND",
        v: [{ type: "RESPONSE", content: "你好" }],
      }) +
      frame({ p: "response/fragments/-1/content", v: "世界" }) +
      frame({ p: "response/status", o: "SET", v: "FINISHED" }),
  );
  for (const b of bytes) parser.push(Buffer.from([b]));
  parser.end();
  assert.equal(parser.content, "你好世界");
  assert.equal(parser.reasoning, "思考");
  assert.equal(parser.finished, true);
});
test("handles batched patches and refuses unrecognized fragments", () => {
  const p = new CompletionStream();
  p.push(
    Buffer.from(
      frame({
        p: "response",
        o: "BATCH",
        v: [
          {
            p: "fragments",
            o: "APPEND",
            v: [{ type: "RESPONSE", content: "a" }],
          },
          { p: "status", v: "FINISHED" },
        ],
      }),
    ),
  );
  assert.equal(p.content, "a");
  assert.equal(p.finished, true);
  assert.throws(() =>
    new CompletionStream().patch({
      p: "response/fragments/-1/content",
      v: "x",
    }),
  );
});
test("an interrupted network stream is not completion", () => {
  const p = new CompletionStream();
  p.push(
    Buffer.from(
      frame({
        v: {
          response: { fragments: [{ type: "RESPONSE", content: "partial" }] },
        },
      }),
    ),
  );
  p.end();
  assert.equal(p.content, "partial");
  assert.equal(p.finished, false);
});
