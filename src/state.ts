import type { Conversation, EngineEvent, Status } from "./types";
const referenceMarkers =
  /\[(?:reference|citation):\d+\]|\[\d+\]\(<https?:\/\/[^>\r\n]+> "(?:[^"\\\r\n]|\\.)*"\)/g;
export function shouldReset(
  hiddenAt: number | null,
  time: number,
  reopen: string,
  hours: number,
) {
  return (
    reopen === "new" ||
    (reopen === "timeout" &&
      hiddenAt !== null &&
      time - hiddenAt >= hours * 3600000)
  );
}
export function applyEvent(c: Conversation, e: EngineEvent): Conversation {
  if (e.conversationId !== c.id) return c;
  if (e.kind === "sync" && e.messages) {
    const messages = [...c.messages];
    for (const remote of e.messages) {
      let index = messages.findIndex(
        (m) => m.remoteMessageId === remote.remoteMessageId,
      );
      if (index < 0)
        index = messages.findLastIndex(
          (m) =>
            m.role === remote.role &&
            (m.content === remote.content ||
              m.content === remote.resolvedContent) &&
            !m.remoteMessageId &&
            m.requestId !== e.requestId,
        );
      if (
        index < 0 &&
        remote.role === "assistant" &&
        remote.resolvedContent &&
        remote.resolvedContent !== remote.content
      ) {
        const plain = remote.content.replace(referenceMarkers, "");
        if (plain.trim() && plain !== remote.content) {
          const match = (m: Conversation["messages"][number]) =>
            m.role === "assistant" &&
            !m.remoteMessageId &&
            m.requestId !== e.requestId &&
            m.content !== plain &&
            m.content.replace(referenceMarkers, "") === plain;
          const first = messages.findIndex(match);
          if (first === messages.findLastIndex(match)) index = first;
        }
      }
      if (index >= 0)
        messages[index] = {
          ...messages[index],
          remoteMessageId: remote.remoteMessageId,
          ...(remote.resolvedContent &&
          remote.resolvedContent !== remote.content
            ? { content: remote.resolvedContent }
            : {}),
        };
      else {
        const pending = messages.findIndex((m) => m.requestId === e.requestId);
        const { resolvedContent, ...message } = remote;
        messages.splice(pending < 0 ? messages.length : pending, 0, {
          ...message,
          content: resolvedContent ?? message.content,
        });
      }
    }
    return { ...c, messages };
  }
  const target = c.messages.find(
    (m) => m.role === "assistant" && m.requestId === e.requestId,
  );
  if (
    target &&
    ((e.kind === "delta" && (e.seq || 0) <= (target.seq || 0)) ||
      (["delta", "submitted", "progress"].includes(e.kind) &&
        ["complete", "interrupted", "error", "uncertain", "not_sent"].includes(
          target.status || "",
        )))
  )
    return c;
  const map: Record<string, Status> = {
    queued: "queued",
    uploading: "uploading",
    generating: "generating",
    submitted: "generating",
    delta: "generating",
    completed: "complete",
    interrupted: "interrupted",
    error:
      e.status === "not_sent"
        ? "not_sent"
        : e.status === "uncertain"
          ? "uncertain"
          : "error",
  };
  const status = map[e.kind];
  const unsent =
    !c.draft && !c.draftAttachments.length
      ? c.messages.find(
          (m) =>
            m.role === "user" &&
            m.requestId === e.requestId &&
            ((e.kind === "error" && status === "not_sent") ||
              (e.kind === "interrupted" && m.delivery === "pending")),
        )
      : undefined;
  return {
    ...c,
    ...(unsent
      ? { draft: unsent.content, draftAttachments: unsent.attachments || [] }
      : {}),
    remoteConversationId: e.remoteConversationId || c.remoteConversationId,
    status: status || c.status,
    messages: c.messages.map((m) => {
      if (m.role === "user" && m.requestId === e.requestId && m.delivery) {
        const delivery =
          e.kind === "submitted" || e.kind === "completed"
            ? "sent"
            : e.kind === "error"
              ? status === "not_sent"
                ? "not_sent"
                : "uncertain"
              : e.kind === "interrupted" && m.delivery === "pending"
                ? "not_sent"
                : m.delivery;
        return { ...m, delivery, ...(e.phase ? { phase: e.phase } : {}) };
      }
      if (m.role !== "assistant" || m.requestId !== e.requestId) return m;
      if (e.kind === "delta" && (e.seq || 0) <= (m.seq || 0)) return m;
      return {
        ...m,
        ...(status ? { status } : {}),
        ...(e.kind === "delta"
          ? {
              content: e.content || "",
              reasoning: e.reasoning || "",
              remoteMessageId: e.remoteMessageId ?? m.remoteMessageId,
              reasoningTitle: e.reasoningTitle ?? m.reasoningTitle,
              seq: e.seq,
            }
          : {}),
        ...(e.phase ? { phase: e.phase } : {}),
        ...(e.detail ? { detail: e.detail } : {}),
      };
    }),
  };
}
// Keep Ctrl/Alt/Super in stored settings and in the native shortcut parser.
export function shortcutLabel(
  value: string,
  mac = /^Mac/.test(globalThis.navigator?.platform ?? ""),
) {
  if (!mac) return value;
  return value
    .split("+")
    .map((key) => {
      if (key === "Ctrl") return "Control";
      if (key === "Alt") return "Option";
      if (key === "Super" || key === "Meta") return "Command";
      return key;
    })
    .join("+");
}

function shortcutKey(e: Pick<KeyboardEvent, "key" | "code">) {
  if (/^Key[A-Z]$/.test(e.code)) return e.code.slice(3);
  if (/^Digit[0-9]$/.test(e.code)) return e.code.slice(5);
  if (e.code === "Space" || e.key === " ") return "Space";
  return e.code || e.key;
}
export function shortcutFromKeyboard(e: KeyboardEvent): string | null {
  if (
    e.isComposing ||
    ["Control", "Alt", "Shift", "Meta", "AltGraph"].includes(e.key)
  )
    return null;
  const key = shortcutKey(e);
  if (!e.ctrlKey && !e.altKey && !e.metaKey && !/^F\d{1,2}$/.test(key))
    return null;
  if (
    !/^(?:[A-Z0-9]|F\d{1,2}|Space|Enter|Tab|Backspace|Delete|Insert|Home|End|PageUp|PageDown|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Backquote|Comma|Period|Slash|Numpad\d)$/.test(
      key,
    )
  )
    return null;
  return [
    e.ctrlKey && "Ctrl",
    e.altKey && "Alt",
    e.shiftKey && "Shift",
    e.metaKey && "Super",
    key,
  ]
    .filter(Boolean)
    .join("+");
}
export function matchesShortcut(e: KeyboardEvent, value: string) {
  const p = value.toLowerCase().split("+");
  const key = p.pop();
  return (
    !e.isComposing &&
    e.ctrlKey === p.includes("ctrl") &&
    e.altKey === p.includes("alt") &&
    e.shiftKey === p.includes("shift") &&
    e.metaKey === (p.includes("meta") || p.includes("super")) &&
    (shortcutKey(e).toLowerCase() === key || e.key.toLowerCase() === key)
  );
}
