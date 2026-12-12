import type { Conversation } from "./types";

const thinkingPrefix = "[(multimodal_chat_think_";
const thinkingCards = /^(?:\s*\[\(multimodal_chat_think_\d+\)\]\s*)+/;

export function qianwenAnswer(raw: string, streaming = false): string {
  const answer = raw.replace(thinkingCards, "");
  if (streaming) {
    // An append frame may end in the middle of the leading card identifier.
    const start = answer.trimStart();
    if (
      thinkingPrefix.startsWith(start) ||
      /^\[\(multimodal_chat_think_\d+\)?$/.test(start)
    )
      return "";
  }
  return answer;
}

export function cleanQianwenHistory(conversation: Conversation): Conversation {
  if (conversation.provider !== "qianwen") return conversation;
  const messages = conversation.messages.map((message) => {
    if (message.role !== "assistant") return message;
    const content = qianwenAnswer(message.content);
    const detail = message.detail?.replace(
      /千问未返回本轮可显示的思考过程。$/,
      "",
    );
    if (content === message.content && detail === message.detail)
      return message;
    return { ...message, content, detail: detail || undefined };
  });
  return { ...conversation, messages };
}
