import { CompletionStream } from "./protocol.mjs";
import { qianwenAnswer } from "../src/qianwenContent.ts";
export function isQianwenChatResponse(value) {
  const url = new URL(value);
  return (
    url.protocol === "https:" &&
    ["www.qianwen.com", "chat2.qianwen.com"].includes(url.hostname) &&
    url.pathname === "/api/v2/chat"
  );
}
// Qianwen's website stream uses full text snapshots and separately keyed
// thinking cards. No request construction, signing or credential extraction.
export class QianwenStream extends CompletionStream {
  constructor(onChange) {
    super(onChange);
    this.steps = new Map();
    this.rawAnswer = "";
    this.lastResid = -1;
    this.remoteId = null;
  }
  patch(packet) {
    if (packet.error_code && packet.error_code !== 0) {
      const error = new Error(
        `千问返回错误：${String(packet.error_msg || packet.error_code).slice(0, 200)}`,
      );
      error.serviceError = true;
      throw error;
    }
    const communication = packet.communication || {};
    if (communication.sessionid) this.remoteId = communication.sessionid;
    if (typeof communication.resid === "number") {
      if (communication.resid <= this.lastResid) return;
      this.lastResid = communication.resid;
    }
    for (const message of packet.data?.messages || []) {
      if (
        ["multi_load/iframe", "text/plain", "text/markdown"].includes(
          message.mime_type,
        ) &&
        typeof message.content === "string"
      ) {
        this.rawAnswer =
          message.action === "append"
            ? this.rawAnswer + message.content
            : message.content;
        this.finished = message.status === "complete";
        this.content = qianwenAnswer(this.rawAnswer, !this.finished);
      }
      for (const step of message.meta_data?.multi_load || []) {
        if (
          step.type === "bar_thinking" &&
          typeof step.content?.body === "string"
        )
          this.steps.set(step.source_seq || "thinking", step.content.body);
      }
    }
    this.reasoning = [...this.steps.values()].join("\n\n");
    this.onChange?.({ content: this.content, reasoning: this.reasoning });
  }
}
