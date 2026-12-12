import { invoke, isTauri } from "@tauri-apps/api/core";
import { defaults, type Conversation } from "./types";
export const desktop = isTauri();
const read = () => JSON.parse(localStorage.getItem("quickask-preview") || "{}");
// Browser preview is explicitly offline; it never pretends to call DeepSeek.
export async function call<T = unknown>(
  name: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  if (desktop) return invoke<T>(name, args);
  const data = read();
  const chats: Conversation[] = Object.values(data.chats || {});
  switch (name) {
    case "load_settings":
      return (data.settings || defaults) as T;
    case "save_settings":
      data.settings = args.value;
      break;
    case "list_conversations":
      return chats
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(Number(args.offset), Number(args.offset) + 50) as T;
    case "get_conversation":
      return data.chats?.[String(args.id)] as T;
    case "save_conversation":
      data.chats = {
        ...data.chats,
        [String((args.conversation as Conversation).id)]: args.conversation,
      };
      break;
    case "save_draft":
      if (data.chats?.[String(args.id)])
        Object.assign(data.chats[String(args.id)], {
          draft: args.draft,
          draftAttachments: args.attachments,
        });
      break;
    case "hide_window":
      return undefined as T;
    case "engine_call":
      throw new Error("这是浏览器界面预览，请运行桌面版连接供应商。");
    default:
      throw new Error("请在桌面版中使用此功能。");
  }
  localStorage.setItem("quickask-preview", JSON.stringify(data));
  return undefined as T;
}
