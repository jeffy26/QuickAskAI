import { test } from "node:test";
import assert from "node:assert/strict";
import { renderDeepSeekFragments } from "./deepseek-references.mjs";
import { CompletionStream } from "./protocol.mjs";

const search = {
  id: 23,
  type: "TOOL_SEARCH",
  status: "FINISHED",
  results: [
    { url: "https://example.com/first", title: '来源 "一"' },
    { url: "https://example.com/second", title: "来源二" },
  ],
};
const response = {
  id: 45,
  type: "RESPONSE",
  content: "回答[reference:0]。",
  references: [{ id: 23, type: "SEARCH", urls: [search.results[1].url] }],
};
test("DeepSeek resolves typed fragment IDs and explicit URL lists, not result positions", () => {
  const output = renderDeepSeekFragments([search, response]);
  assert.equal(output, '回答[1](<https://example.com/second> "来源二")。');
  assert.ok(!output.includes("/first"));
  const second = {
    ...response,
    id: 46,
    content: "再说明[reference:0]",
    references: [
      {
        id: 23,
        type: "TOOL_SEARCH",
        urls: [search.results[0].url, search.results[1].url],
      },
    ],
  };
  const both = renderDeepSeekFragments([search, response, second]);
  assert.ok(
    both.includes('再说明[2](<https://example.com/first> "来源 \\"一\\"")[1]'),
  );
});

test("DeepSeek supports nested tool sources and legacy citation IDs; cycles and missing sources remain literal", () => {
  const fragments = [
    {
      id: 1,
      type: "TOOL_OPEN",
      result: { url: "https://example.com/page", title: "原文" },
    },
    { id: 2, type: "TOOL_FIND", reference: { id: 1, type: "TOOL_OPEN" } },
    { id: 3, type: "TOOL_FIND", reference: { id: 3, type: "TOOL_FIND" } },
    {
      id: 4,
      type: "SEARCH",
      results: [{ citeIndex: 8, url: "https://example.com/legacy" }],
    },
    {
      id: 5,
      type: "RESPONSE",
      content:
        "[reference:0] [citation:8] [reference:1] [reference:2] [citation:0]",
      references: [
        { id: 2, type: "TOOL_FIND" },
        { id: 3, type: "TOOL_FIND" },
        { id: 1, type: "SEARCH" },
      ],
    },
  ];
  const content = renderDeepSeekFragments(fragments);
  assert.ok(
    content.startsWith(
      '[1](<https://example.com/page> "原文") [2](<https://example.com/legacy>',
    ),
  );
  assert.ok(content.endsWith("[reference:1] [reference:2] [citation:0]"));
});

test("DeepSeek preserves code and unresolved references and rejects unsafe source URLs", () => {
  const prose = [
    "文字[reference:0]",
    "`[reference:0]`",
    "``code `[reference:0]` ``",
    "```md",
    "[reference:0]",
    "```",
    "    [reference:0]",
    "`跨行",
    "[reference:0]`",
    "结尾[reference:0]",
  ].join("\n");
  const content = renderDeepSeekFragments([
    search,
    { ...response, content: prose },
  ]);
  assert.equal(
    (content.match(/https:\/\/example.com\/second/g) || []).length,
    2,
  );
  assert.equal((content.match(/\[reference:0\]/g) || []).length, 5);
  assert.equal(
    renderDeepSeekFragments([
      { ...search, results: [{ url: "javascript:alert(1)" }] },
      {
        ...response,
        references: [{ id: 23, type: "SEARCH", urls: ["javascript:alert(1)"] }],
      },
    ]),
    response.content,
  );
  assert.equal(
    renderDeepSeekFragments([{ ...search, status: "FAILED" }, response]),
    response.content,
  );
  assert.equal(
    renderDeepSeekFragments([
      search,
      { ...response, references: [{ id: 23, type: "SEARCH" }] },
    ]),
    response.content,
  );
  assert.equal(
    renderDeepSeekFragments(
      [{ type: "REQUEST", content: "用户说[reference:0]" }, search, response],
      true,
    ).startsWith("用户说[reference:0]回答[1]"),
    true,
  );
});

test("DeepSeek resolves late reference/result patches and history snapshots identically", () => {
  const changes = [];
  const stream = new CompletionStream((snapshot) =>
    changes.push(snapshot.content),
  );
  stream.patch({
    v: {
      response: {
        fragments: [
          { ...search, results: [] },
          { ...response, references: [] },
        ],
      },
    },
  });
  assert.equal(stream.content, response.content);
  stream.patch({
    p: "response/fragments",
    o: "BATCH",
    v: [
      { p: "0/results", o: "APPEND", v: search.results },
      { p: "-1/references", o: "SET", v: response.references },
      { p: "-1/content", o: "APPEND", v: " 后续文字" },
    ],
  });
  assert.ok(stream.content.includes("https://example.com/second"));
  assert.ok(stream.content.endsWith(" 后续文字"));
  assert.equal(stream.content, renderDeepSeekFragments(stream.fragments));
  assert.ok(changes.some((content) => content === response.content));
  assert.throws(() =>
    stream.patch({
      p: "response/fragments/0/__proto__/polluted",
      o: "SET",
      v: true,
    }),
  );
  assert.equal({}.polluted, undefined);
});

test("DeepSeek retains all sources across abbreviated patches and indexed insertions", () => {
  const stream = new CompletionStream();
  const event = (packet, type = "") =>
    `${type ? `event: ${type}\n` : ""}data: ${JSON.stringify(packet)}\n\n`;
  const refs = search.results.map(({ url }) => ({
    id: "23",
    type: "SEARCH",
    urls: [url],
  }));
  const third = {
    id: 23,
    type: "SEARCH",
    urls: ["https://example.com/title-late"],
  };
  stream.push(
    Buffer.from(
      event({ response_message_id: 88 }, "ready") +
        event({
          v: {
            response: {
              fragments: [search, { ...response, content: "", references: [] }],
            },
          },
        }) +
        event({
          p: "response/fragments/-1/references",
          o: "APPEND",
          v: [refs[0]],
        }) +
        event({ v: [third] }) +
        event({ p: "response/fragments/-1/references/1", v: [refs[1]] }) +
        event({
          p: "response/fragments/-1/content",
          v: "天气[reference:0]。",
        }) +
        event({ v: "气温[reference:1]。风力[reference:2]。" }) +
        event({ p: "response/status", o: "SET", v: "FINISHED" }),
    ),
  );
  assert.equal(stream.responseMessageId, "88");
  assert.match(
    stream.content,
    /天气\[1\].*first.*气温\[2\].*second.*风力\[3\].*title-late/,
  );
  assert.ok(!stream.content.includes("[reference:"));
  assert.equal(stream.finished, true);
});
