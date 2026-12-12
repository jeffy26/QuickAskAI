import { StringDecoder } from "node:string_decoder";
import { renderDeepSeekFragments } from "./deepseek-references.mjs";

function patchFragment(fragments, segments, value, operation) {
  let target = fragments;
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    if (["__proto__", "constructor", "prototype"].includes(segment))
      throw new Error("官网片段路径无效。");
    const key = Array.isArray(target)
      ? Number(segment) < 0
        ? target.length + Number(segment)
        : Number(segment)
      : segment;
    if (
      Array.isArray(target) &&
      (!Number.isInteger(key) || key < 0 || key > target.length)
    )
      throw new Error("官网流式协议已变化：缺少片段。");
    if (i === segments.length - 1) {
      if (operation === "APPEND") {
        if (Array.isArray(value) && Array.isArray(target))
          target.splice(Number(segment), 0, ...structuredClone(value));
        else if (Array.isArray(value))
          target[key] = [...(target[key] || []), ...structuredClone(value)];
        else if (typeof value === "string")
          target[key] = (target[key] || "") + value;
      } else target[key] = structuredClone(value);
    } else {
      if (!target[key]) throw new Error("官网流式协议已变化：缺少片段。");
      target = target[key];
    }
  }
}

// DeepSeek compresses a sequence of patches by omitting the last path and op.
// Each batch has its own cursor, so its relative paths never leak to the stream.
function* expandPatch(patch, cursor, prefix = "") {
  const path = (cursor.path = patch.p ?? cursor.path);
  const operation = (cursor.operation = patch.o ?? cursor.operation);
  const fullPath = [prefix, path].filter(Boolean).join("/");
  if (operation === "BATCH" && Array.isArray(patch.v)) {
    const children = { path: "", operation: "SET" };
    for (const child of patch.v) yield* expandPatch(child, children, fullPath);
  } else {
    yield { ...patch, p: fullPath, o: operation };
  }
}
// CDP carries arbitrary byte chunks. Keep UTF-8 and SSE frame boundaries intact.
export class CompletionStream {
  constructor(onChange) {
    this.decode = new StringDecoder("utf8");
    this.buffer = "";
    this.fragments = [];
    this.cursor = { path: "", operation: "SET" };
    this.content = "";
    this.reasoning = "";
    this.finished = false;
    this.onChange = onChange;
  }
  push(bytes) {
    this.buffer += this.decode.write(bytes);
    this.drain();
  }
  drain() {
    let end;
    while ((end = this.buffer.search(/\r?\n\r?\n/)) >= 0) {
      const match = this.buffer.slice(end).match(/^\r?\n\r?\n/)[0];
      const frame = this.buffer.slice(0, end);
      this.buffer = this.buffer.slice(end + match.length);
      this.frame(frame);
    }
  }
  end() {
    this.buffer += this.decode.end();
    this.drain();
    if (this.buffer.trim()) this.frame(this.buffer);
    this.buffer = "";
  }
  frame(frame) {
    const lines = frame.split(/\r?\n/);
    const event = lines
      .find((line) => line.startsWith("event:"))
      ?.slice(6)
      .trim();
    const data = lines
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trimStart())
      .join("\n");
    if (!data) return;
    if (data === "[DONE]") {
      this.finished = true;
      return;
    }
    const patch = JSON.parse(data);
    this.patch(patch, event);
  }
  patch(p, event) {
    if (event === "ready" && p.response_message_id != null)
      this.responseMessageId = String(p.response_message_id);
    if (p.error || (p.code && p.code !== 0))
      throw new Error("官网返回错误，生成已中断。");
    if (!Object.hasOwn(p, "v") && !p.response?.fragments) return;
    for (const patch of expandPatch(p, this.cursor)) this.applyPatch(patch);
    this.content = renderDeepSeekFragments(this.fragments);
    this.reasoning = this.fragments
      .filter((f) => ["THINK", "THINKING", "REASONING"].includes(f.type))
      .map((f) => f.content || "")
      .join("");
    this.onChange?.({ content: this.content, reasoning: this.reasoning });
  }
  applyPatch(p) {
    const path = p.p.replace(/^\/+/, "");
    const initial =
      p.v?.response?.fragments ||
      p.response?.fragments ||
      (path === "response" && p.v?.fragments);
    if (initial) this.fragments = structuredClone(initial);
    if (path === "response/fragments" && Array.isArray(p.v)) {
      if (p.o === "APPEND") this.fragments.push(...p.v);
      else this.fragments = structuredClone(p.v);
    }
    if (path.startsWith("response/fragments/"))
      patchFragment(
        this.fragments,
        path.slice("response/fragments/".length).split("/"),
        p.v,
        p.o,
      );
    if (typeof p.v === "string" && !path && this.fragments.length) {
      const f = this.fragments[this.fragments.length - 1];
      f.content = (f.content || "") + p.v;
    }
    if (/response\/(status|quasi_status)$/.test(path) && p.v === "FINISHED")
      this.finished = true;
  }
}
