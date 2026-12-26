import { CompletionStream } from "./protocol.mjs";
const object = (value) => {
  if (typeof value === "string") {
    try {
      return JSON.parse(value);
    } catch {
      return {};
    }
  }
  return value && typeof value === "object" ? value : {};
};
// New chats can briefly live at /chat/local_... before the site assigns
// the server ID. The placeholder cannot identify a resumable conversation.
export const isTemporaryDoubaoId = (id) => /^local_/i.test(id);

export function isDoubaoChatResponse(value) {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      ["www.doubao.com", "doubao.com"].includes(url.hostname) &&
      ["/chat/completion", "/samantha/chat/completion"].includes(url.pathname)
    );
  } catch {
    return false;
  }
}
// Decode only responses produced by a website send. Never construct, sign or
// replay provider requests. Unknown blocks remain available to the DOM fallback.
export class DoubaoStream extends CompletionStream {
  constructor(onChange) {
    super(onChange);
    this.remoteId = null;
    this.blocks = new Map();
    this.active = null;
    this.thinking = false;
    this.thinkingMarkers = new Set();
    this.seen = new Set();
    this.sequence = 0;
    this.reasoningTitle = "";
    this.reasoningTools = [];
  }
  frame(frame) {
    const lines = frame.split(/\r?\n/);
    const event =
      lines
        .find((line) => line.startsWith("event:"))
        ?.slice(6)
        .trim() || "";
    const id = lines
      .find((line) => line.startsWith("id:"))
      ?.slice(3)
      .trim();
    if (id) {
      if (this.seen.has(id)) return;
      this.seen.add(id);
      if (this.seen.size > 8000)
        this.seen.delete(this.seen.values().next().value);
    }
    const data = lines
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    if (!data) {
      if (frame.trim().startsWith("{")) this.patch(JSON.parse(frame));
      return;
    }
    if (data === "[DONE]") {
      this.finished = true;
      return;
    }
    this.patch(JSON.parse(data), event);
  }
  append(text, channel = this.thinking ? "reasoning" : "content") {
    if (typeof text !== "string" || !text) return;
    let key = this.active;
    if (!key || this.blocks.get(key)?.channel !== channel)
      key = `delta-${++this.sequence}`;
    const block = this.blocks.get(key) || { channel, text: "" };
    block.text += text;
    this.blocks.set(key, block);
    this.active = key;
  }
  block(block, operation = 2) {
    const type = Number(block.block_type),
      content = object(block.content);
    const id = String(block.block_id ?? block.id ?? `block-${++this.sequence}`);
    const mode = Number(block.patch_type) || Number(operation) || 2;
    if (mode === 3) {
      this.blocks.delete(id);
      if (this.active === id) this.active = null;
      return;
    }
    if (type === 10040) {
      const thinking = object(content.thinking_block);
      this.thinkingFinishTitle =
        thinking.finish_title || this.thinkingFinishTitle;
      const known = this.thinkingMarkers.has(id);
      this.thinkingMarkers.add(id);
      const ended =
        block.is_finish === true ||
        thinking.is_finish === true ||
        /^(end|finished|complete)$/i.test(String(thinking.status || ""));
      if (ended) this.thinking = false;
      else if (!known) this.thinking = true;
      this.reasoningTitle =
        (ended
          ? thinking.finish_title || this.thinkingFinishTitle
          : thinking.streaming_title || thinking.unfold_streaming_title) ||
        this.reasoningTitle;
      this.active = null;
      return;
    }
    if (type === 10025) {
      const incoming = object(content.search_query_result_block);
      if (!Object.keys(incoming).length) return;
      const previous = this.blocks.get(id)?.search || {};
      const search = { ...previous, ...incoming };
      if (mode === 1) {
        for (const field of ["queries", "results"])
          search[field] = [
            ...new Map(
              [
                ...(Array.isArray(previous[field]) ? previous[field] : []),
                ...(Array.isArray(incoming[field]) ? incoming[field] : []),
              ].map((value) => [
                typeof value === "string"
                  ? value
                  : value?.text_card?.id ||
                    value?.text_card?.url ||
                    JSON.stringify(value),
                value,
              ]),
            ).values(),
          ];
      }
      const summary =
        typeof search.summary === "string" && search.summary
          ? search.summary
          : "搜索";
      const queries = (
        Array.isArray(search.queries) ? search.queries : []
      ).filter((q) => typeof q === "string");
      const links = (
        Array.isArray(search.results) ? search.results : []
      ).flatMap((result) => {
        const card = result?.text_card;
        if (!card || !/^https?:\/\//i.test(card.url || "")) return [];
        const label = String(card.title || card.url).replace(
          /[\[\]\\\r\n]/g,
          " ",
        );
        return [`[${label}](${card.url.replace(/[()]/g, encodeURIComponent)})`];
      });
      const parts = [
        summary,
        ...(queries.length ? ["关键词：" + queries.join("；")] : []),
        ...(links.length ? [links.join(" · ")] : []),
      ];
      this.blocks.set(id, {
        channel: "reasoning",
        search,
        summary,
        text: parts
          .map((text) => "> " + text.replace(/\n/g, "\n> "))
          .join("\n>\n"),
      });
      return;
    }
    if (type !== 10000) return;
    const text = object(content.text_block).text;
    if (typeof text !== "string") return;
    const parent = String(block.parent_id || "");
    const channel =
      this.thinking || this.thinkingMarkers.has(parent)
        ? "reasoning"
        : "content";
    const previous = this.blocks.get(id);
    this.blocks.set(id, {
      channel,
      text:
        mode === 1 && previous?.channel === channel
          ? previous.text + text
          : text,
    });
    this.active = id;
  }
  patch(packet, event = "") {
    const old =
      this.content + "\0" + this.reasoning + "\0" + this.reasoningTitle;
    const payload = packet.event_data ? object(packet.event_data) : packet;
    const code = Number(
      packet.error_code || packet.code || payload.error_code || 0,
    );
    if (
      code ||
      ["STREAM_ERROR", "gateway-error"].includes(event) ||
      [6, 2005].includes(Number(packet.event_type))
    ) {
      const restricted = [401, 403, 429, 710022002, 710022004].includes(code);
      const error = new Error(
        restricted
          ? `豆包限制了本次请求（${code}），请在登录窗口检查账号或完成人工验证。`
          : `豆包返回错误：${String(packet.error_msg || packet.message || payload.message || code || "生成中断").slice(0, 180)}`,
      );
      error.serviceError = true;
      error.restricted = restricted;
      throw error;
    }
    const id =
      packet.ack_client_meta?.conversation_id ||
      packet.meta?.conversation_id ||
      payload.conversation_id;
    if (
      id &&
      (typeof id === "string" || Number.isSafeInteger(id)) &&
      String(id) !== "0" &&
      !isTemporaryDoubaoId(id)
    )
      this.remoteId = String(id);
    if (
      ["SSE_REPLY_END", "FINISH"].includes(event) ||
      [5, 2003].includes(Number(packet.event_type))
    )
      this.finished = true;
    if (this.finished && this.thinkingFinishTitle)
      this.reasoningTitle = this.thinkingFinishTitle;
    for (const block of [
      ...(object(payload.content).content_block || []),
      ...(payload.content_blocks_v2 || []),
    ])
      this.block(block);
    for (const patch of payload.patch_op || []) {
      const value = object(patch.patch_value);
      for (const block of value.content_block || [])
        this.block(block, patch.patch_type);
      if (typeof value.content === "string") {
        const content = object(value.content);
        this.append(
          content.text || content.think,
          content.think ? "reasoning" : undefined,
        );
      }
    }
    if (typeof payload.text === "string") this.append(payload.text);
    const message = object(payload.message);
    if (message.content) {
      const content = object(message.content);
      if (content.think || Number(message.content_type) === 2008)
        this.append(content.think || content.text, "reasoning");
      else if ([2001, 10000].includes(Number(message.content_type)))
        this.append(content.text, "content");
    }
    this.content = [...this.blocks.values()]
      .filter((b) => b.channel === "content")
      .map((b) => b.text)
      .join("");
    this.reasoning = [...this.blocks.values()]
      .filter((b) => b.channel === "reasoning")
      .map((b) => b.text)
      .join("\n\n");
    this.reasoningTools = [...this.blocks.values()]
      .filter((b) => b.search)
      .map((b) => b.summary);
    if (
      old !==
      this.content + "\0" + this.reasoning + "\0" + this.reasoningTitle
    )
      this.onChange?.({
        content: this.content,
        reasoning: this.reasoning,
        reasoningTitle: this.reasoningTitle,
      });
  }
}
