export const providers = ["deepseek", "qianwen", "doubao"] as const;
export type Provider = (typeof providers)[number];
export const providerNames: Record<Provider, string> = {
  deepseek: "DeepSeek",
  qianwen: "千问",
  doubao: "豆包",
};
export type Status =
  | "draft"
  | "queued"
  | "uploading"
  | "generating"
  | "complete"
  | "interrupted"
  | "uncertain"
  | "not_sent"
  | "error";
export interface Attachment {
  id: string;
  name: string;
  mime: string;
  path: string;
  preview?: string;
}
export interface Message {
  createdAt?: number;
  delivery?: "pending" | "sent" | "not_sent" | "uncertain";
  remoteMessageId?: string;
  id: string;
  role: "user" | "assistant";
  content: string;
  reasoning?: string;
  reasoningTitle?: string;
  phase?: string;
  attachments?: Attachment[];
  status?: Status;
  requestId?: string;
  seq?: number;
  detail?: string;
}
export interface Conversation {
  id: string;
  title: string;
  provider: Provider;
  updatedAt: number;
  remoteConversationId?: string;
  messages: Message[];
  draft: string;
  draftAttachments: Attachment[];
  status: Status;
}
export interface Settings {
  hotkey: string;
  newHotkey: string;
  reopen: "timeout" | "new" | "restore";
  timeoutHours: number;
  memoryMode: "eco" | "ready";
  theme: "system" | "light" | "dark";
}
export interface EngineEvent {
  remoteMessageId?: string;
  provider?: Provider;
  messages?: (Message & { resolvedContent?: string })[];
  kind: string;
  conversationId?: string;
  requestId?: string;
  seq?: number;
  content?: string;
  reasoning?: string;
  reasoningTitle?: string;
  phase?: string;
  at?: number;
  elapsedMs?: number;
  detail?: string;
  status?: string;
  remoteConversationId?: string;
}
export const defaults: Settings = {
  hotkey: "Ctrl+Alt+Space",
  newHotkey: "Ctrl+N",
  reopen: "timeout",
  timeoutHours: 3,
  memoryMode: "eco",
  theme: "system",
};
export const busy = (s?: string) =>
  ["queued", "uploading", "generating"].includes(s || "");
