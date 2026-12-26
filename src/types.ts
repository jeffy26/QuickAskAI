import { browserLanguage, languages, type Language } from "./i18n";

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
  handoff?: import("./handoff").Handoff;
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
  language: Language;
  background:
    "static" | "custom" | keyof typeof wallpapers | keyof typeof motionThemes;
  sound: boolean;
  notifications: boolean;
  interactiveArtifacts: boolean;
  hotkey: string;
  newHotkey: string;
  reopen: "timeout" | "new" | "restore";
  timeoutHours: number;
  memoryMode: "eco" | "ready";
  theme: "system" | "light" | "dark";
}
export interface EngineEvent {
  consumed?: number;
  pageIssue?: { image?: string };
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
  language: browserLanguage,
  background: "static",
  sound: true,
  notifications: true,
  interactiveArtifacts: false,
  hotkey: "Ctrl+Alt+Space",
  newHotkey: "Ctrl+N",
  reopen: "timeout",
  timeoutHours: 3,
  memoryMode: "eco",
  theme: "system",
};
export const wallpapers = { ridge: "青山", tide: "浅海", silk: "柔绸" };
export const motionThemes = {
  aurora: "极光",
  ripple: "涟漪",
  mesh: "柔彩",
  firefly: "萤火",
  contour: "等高线",
  prism: "棱镜",
};

export function loadPreferences(value: Partial<Settings>): Settings {
  const settings = { ...defaults, ...value };
  settings.interactiveArtifacts = value.interactiveArtifacts === true;
  if (!Object.hasOwn(languages, settings.language))
    settings.language = browserLanguage;
  if (
    settings.background !== "custom" &&
    !Object.hasOwn(wallpapers, settings.background) &&
    !Object.hasOwn(motionThemes, settings.background)
  )
    settings.background = "static";
  return settings;
}
export const busy = (s?: string) =>
  ["queued", "uploading", "generating"].includes(s || "");
