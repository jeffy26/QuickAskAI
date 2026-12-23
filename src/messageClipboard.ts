import { call } from "./bridge";
import type { Attachment, Message } from "./types";

export function messageTime(createdAt?: number) {
  if (
    typeof createdAt !== "number" ||
    !Number.isFinite(createdAt) ||
    !Number.isFinite(new Date(createdAt).getTime())
  )
    return "--:--";
  return new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(createdAt);
}

async function writeText(text: string) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
  } catch {
    /* Older/permission-limited webviews can still copy via user selection. */
  }
  const focus =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
  const selection = window.getSelection();
  const ranges = selection
    ? Array.from({ length: selection.rangeCount }, (_, i) =>
        selection.getRangeAt(i).cloneRange(),
      )
    : [];
  const field =
    focus instanceof HTMLTextAreaElement || focus instanceof HTMLInputElement
      ? focus
      : null;
  const caret = field
    ? ([
        field.selectionStart,
        field.selectionEnd,
        field.selectionDirection,
      ] as const)
    : null;
  const area = document.createElement("textarea");
  area.value = text;
  area.readOnly = true;
  Object.assign(area.style, {
    position: "fixed",
    left: "0",
    top: "0",
    opacity: "0",
    pointerEvents: "none",
  });
  document.body.append(area);
  try {
    area.select();
    if (!document.execCommand("copy")) throw Error("复制失败，请重试。");
  } finally {
    area.remove();
    focus?.focus({ preventScroll: true });
    if (field && caret)
      field.setSelectionRange(caret[0], caret[1], caret[2] || undefined);
    else if (selection) {
      selection.removeAllRanges();
      ranges.forEach((range) => selection.addRange(range));
    }
  }
}

async function imagePNG(attachment: Attachment): Promise<Blob> {
  const url =
    attachment.preview ||
    `data:${attachment.mime};base64,${await call<string>("read_attachment", { path: attachment.path })}`;
  const comma = url.indexOf(",");
  const type = url.slice(5, comma).split(";")[0];
  if (!url.startsWith("data:image/") || comma < 0)
    throw Error("无法读取图片。");
  const blob = new Blob(
    [
      Uint8Array.from(atob(url.slice(comma + 1)), (character) =>
        character.charCodeAt(0),
      ),
    ],
    { type },
  );
  if (blob.type === "image/png") return blob;
  const image = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d");
    if (!context) throw Error("无法复制图片。");
    context.drawImage(image, 0, 0);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (result) =>
          result ? resolve(result) : reject(Error("无法复制图片。")),
        "image/png",
      ),
    );
  } finally {
    image.close();
  }
}

export function copyLabel(message: Message) {
  if (message.content || message.reasoning) return "复制消息";
  return message.attachments?.length
    ? message.attachments.length > 1
      ? "复制首张图片"
      : "复制图片"
    : "暂无可复制内容";
}
export async function copyMessage(message: Message) {
  const text = message.handoff?.summary || message.content || message.reasoning;
  if (text) return writeText(text);
  if (
    message.attachments?.length &&
    navigator.clipboard?.write &&
    typeof ClipboardItem !== "undefined"
  ) {
    const png = imagePNG(message.attachments[0]);
    // Call write during the click's user activation; conversion may finish later.
    return navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
  }
  throw Error("当前环境无法复制这条消息。");
}
