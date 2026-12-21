import { describe, it, expect } from "vitest";
import {
  shouldReset,
  applyEvent,
  shortcutFromKeyboard,
  shortcutLabel,
  matchesShortcut,
} from "./state";
import type { Conversation } from "./types";
import { cleanQianwenHistory, qianwenAnswer } from "./qianwenContent";
describe("launcher state", () => {
  it("shows Mac key names while preserving the native accelerator", () => {
    const shortcut = shortcutFromKeyboard({
      key: " ",
      code: "Space",
      ctrlKey: true,
      altKey: true,
    } as KeyboardEvent);
    expect(shortcut).toBe("Ctrl+Alt+Space");
    expect(shortcutLabel(shortcut!, true)).toBe("Control+Option+Space");
    expect(shortcutLabel(shortcut!, false)).toBe("Ctrl+Alt+Space");
    expect(shortcutLabel("Super+Alt+", true)).toBe("Command+Option+");
  });
  it("cleans legacy Qianwen replies without changing user text, actual reasoning or errors", () => {
    const marker = "[(multimodal_chat_think_1)]";
    const note = "千问未返回本轮可显示的思考过程。";
    const c: Conversation = {
      id: "history",
      title: "history",
      provider: "qianwen",
      updatedAt: 1,
      draft: "",
      draftAttachments: [],
      status: "complete",
      messages: [
        { id: "u", role: "user", content: marker },
        {
          id: "a",
          role: "assistant",
          content: marker + "好的，我在！",
          detail: note,
        },
        {
          id: "b",
          role: "assistant",
          content: "回答",
          reasoning: "已比较",
          detail: "已从官网同步回复。" + note,
        },
        { id: "c", role: "assistant", content: "", detail: "上传失败" },
      ],
    };
    const { messages } = cleanQianwenHistory(c);
    expect(messages[0].content).toBe(marker);
    expect(messages[1].content).toBe("好的，我在！");
    expect(messages[1].detail).toBeUndefined();
    expect(messages[2]).toMatchObject({
      reasoning: "已比较",
      detail: "已从官网同步回复。",
    });
    expect(messages[3].detail).toBe("上传失败");
    expect(cleanQianwenHistory({ ...c, provider: "doubao" }).messages).toEqual(
      c.messages,
    );
    expect(qianwenAnswer("示例 " + marker)).toBe("示例 " + marker);
    expect(qianwenAnswer("[正常链接](https://example.com)", true)).toBe(
      "[正常链接](https://example.com)",
    );
  });
  it("enriches DeepSeek history sources without duplicates or losing local timestamps", () => {
    const c: Conversation = {
      id: "sources",
      provider: "deepseek",
      title: "sources",
      updatedAt: 0,
      draft: "",
      draftAttachments: [],
      status: "queued",
      messages: [
        {
          id: "old",
          role: "assistant",
          content: "回答[reference:0]",
          createdAt: 42,
        },
        { id: "pending", role: "user", content: "new", requestId: "r" },
      ],
    };
    const event = {
      kind: "sync",
      conversationId: "sources",
      requestId: "r",
      messages: [
        {
          id: "remote",
          remoteMessageId: "1",
          role: "assistant" as const,
          content: "回答[reference:0]",
          resolvedContent: "回答[1](https://example.com/)",
        },
      ],
    };
    const merged = applyEvent(applyEvent(c, event), event);
    expect(merged.messages).toHaveLength(2);
    expect(merged.messages[0]).toMatchObject({
      id: "old",
      createdAt: 42,
      remoteMessageId: "1",
      content: event.messages[0].resolvedContent,
    });
    const inserted = applyEvent({ ...c, messages: [] }, event).messages[0];
    expect(inserted.content).toBe(event.messages[0].resolvedContent);
    expect(inserted).not.toHaveProperty("resolvedContent");
  });
  it("keeps preparation distinct from actual submission and accepts a title before thinking text", () => {
    const c: Conversation = {
      id: "p",
      title: "x",
      provider: "doubao",
      updatedAt: 0,
      draft: "",
      draftAttachments: [],
      status: "queued",
      messages: [
        {
          id: "u",
          role: "user",
          content: "q",
          requestId: "r",
          delivery: "pending",
        },
        {
          id: "a",
          role: "assistant",
          content: "",
          requestId: "r",
          status: "queued",
          seq: 0,
        },
      ],
    };
    const base = { conversationId: "p", requestId: "r" };
    const preparing = applyEvent(c, {
      ...base,
      kind: "progress",
      phase: "submitting",
    });
    expect(preparing.messages[0].delivery).toBe("pending");
    expect(preparing.messages[0].phase).toBe("submitting");
    const sent = applyEvent(preparing, { ...base, kind: "submitted" });
    expect(sent.messages[0].delivery).toBe("sent");
    const thinking = applyEvent(sent, {
      ...base,
      kind: "delta",
      seq: 1,
      content: "",
      reasoning: "",
      reasoningTitle: "正在思考",
    });
    expect(thinking.messages[1].reasoningTitle).toBe("正在思考");
    const complete = applyEvent(thinking, { ...base, kind: "completed" });
    expect(
      applyEvent(complete, { ...base, kind: "progress", phase: "input" }),
    ).toBe(complete);
  });
  it("records modifier chords and matches punctuation by physical key", () => {
    const event = {
      key: "K",
      code: "KeyK",
      ctrlKey: true,
      altKey: true,
      shiftKey: false,
      metaKey: false,
      isComposing: false,
    } as KeyboardEvent;
    expect(shortcutFromKeyboard(event)).toBe("Ctrl+Alt+K");
    expect(matchesShortcut(event, "Ctrl+Alt+K")).toBe(true);
    const punctuation = {
      ...event,
      key: "+",
      code: "Equal",
      altKey: false,
      shiftKey: true,
    } as KeyboardEvent;
    expect(shortcutFromKeyboard(punctuation)).toBe("Ctrl+Shift+Equal");
    expect(matchesShortcut(punctuation, "Ctrl+Shift+Equal")).toBe(true);
  });
  it("does not commit modifiers, plain text, or IME composition as shortcuts", () => {
    const event = {
      key: "a",
      code: "KeyA",
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      metaKey: false,
      isComposing: false,
    } as KeyboardEvent;
    expect(shortcutFromKeyboard(event)).toBeNull();
    expect(
      shortcutFromKeyboard({
        ...event,
        key: "Control",
        code: "ControlLeft",
        ctrlKey: true,
      } as KeyboardEvent),
    ).toBeNull();
    expect(
      shortcutFromKeyboard({
        ...event,
        ctrlKey: true,
        isComposing: true,
      } as KeyboardEvent),
    ).toBeNull();
  });
  it("merges remote history before the pending question without duplicating matched messages", () => {
    const c: Conversation = {
      id: "a",
      title: "a",
      provider: "deepseek",
      updatedAt: 0,
      messages: [
        { id: "old", role: "assistant", content: "prior" },
        { id: "u", role: "user", content: "new", requestId: "r" },
        {
          id: "m",
          role: "assistant",
          content: "",
          requestId: "r",
          status: "queued",
        },
      ],
      draft: "",
      draftAttachments: [],
      status: "queued",
    };
    const event = {
      kind: "sync",
      conversationId: "a",
      requestId: "r",
      messages: [
        {
          id: "remote-1",
          remoteMessageId: "1",
          role: "assistant" as const,
          content: "prior",
        },
        {
          id: "remote-2",
          remoteMessageId: "2",
          role: "user" as const,
          content: "website change",
        },
      ],
    };
    const synced = applyEvent(c, event);
    expect(synced.messages.map((m) => m.content)).toEqual([
      "prior",
      "website change",
      "new",
      "",
    ]);
    expect(applyEvent(synced, event).messages).toHaveLength(4);
  });
  it("does not revive a completed message when a late stream event arrives", () => {
    const c: Conversation = {
      id: "a",
      title: "a",
      provider: "deepseek",
      updatedAt: 0,
      messages: [
        {
          id: "m",
          role: "assistant",
          requestId: "r",
          content: "done",
          seq: 3,
          status: "complete",
        },
      ],
      draft: "",
      draftAttachments: [],
      status: "complete",
    };
    expect(
      applyEvent(c, {
        kind: "delta",
        conversationId: "a",
        requestId: "r",
        seq: 4,
        content: "late",
      }),
    ).toBe(c);
  });
  it("resets exactly at the configured hidden-time threshold", () => {
    expect(shouldReset(1000, 10800999, "timeout", 3)).toBe(false);
    expect(shouldReset(1000, 10801000, "timeout", 3)).toBe(true);
    expect(shouldReset(null, 10801000, "timeout", 3)).toBe(false);
    expect(shouldReset(1, 999999999, "restore", 3)).toBe(false);
  });
  it("isolates conversations and ignores duplicate stream snapshots", () => {
    const c: Conversation = {
      id: "a",
      title: "a",
      provider: "deepseek",
      updatedAt: 0,
      messages: [
        { id: "m", requestId: "r", role: "assistant", content: "A", seq: 2 },
      ],
      draft: "",
      draftAttachments: [],
      status: "generating",
    };
    expect(
      applyEvent(c, {
        kind: "delta",
        conversationId: "b",
        requestId: "r",
        seq: 3,
        content: "bad",
      }),
    ).toBe(c);
    expect(
      applyEvent(c, {
        kind: "delta",
        conversationId: "a",
        requestId: "r",
        seq: 1,
        content: "bad",
      }).messages[0].content,
    ).toBe("A");
    expect(
      applyEvent(c, {
        kind: "delta",
        conversationId: "a",
        requestId: "r",
        seq: 3,
        content: "AB",
      }).messages[0].content,
    ).toBe("AB");
  });
});

describe("website message delivery", () => {
  const queued = (): Conversation => ({
    id: "chat",
    title: "fixture",
    provider: "qianwen",
    updatedAt: 0,
    messages: [
      {
        id: "user",
        role: "user",
        requestId: "r",
        content: "question",
        delivery: "pending",
      },
      {
        id: "assistant",
        role: "assistant",
        requestId: "r",
        content: "",
        seq: 0,
        status: "queued",
      },
    ],
    draft: "",
    draftAttachments: [],
    status: "queued",
  });
  it("keeps a local bubble pending until the outgoing POST is observed", () => {
    const c = queued();
    expect(c.messages[0].delivery).toBe("pending");
    const sent = applyEvent(c, {
      kind: "submitted",
      conversationId: "chat",
      requestId: "r",
    });
    expect(sent.messages[0].delivery).toBe("sent");
    expect(sent.status).toBe("generating");
    const done = applyEvent(sent, {
      kind: "completed",
      conversationId: "chat",
      requestId: "r",
    });
    expect(
      applyEvent(done, {
        kind: "submitted",
        conversationId: "chat",
        requestId: "r",
      }),
    ).toBe(done);
  });
  it("distinguishes a disabled composer from an uncertain submitted request", () => {
    const c = queued();
    const failed = applyEvent(c, {
      kind: "error",
      conversationId: "chat",
      requestId: "r",
      status: "not_sent",
      detail: "未发送",
    });
    expect(failed.status).toBe("not_sent");
    expect(failed.messages[0].delivery).toBe("not_sent");
    expect(failed.messages[1].status).toBe("not_sent");
    const unknown = applyEvent(c, {
      kind: "error",
      conversationId: "chat",
      requestId: "r",
      status: "uncertain",
    });
    expect(unknown.messages[0].delivery).toBe("uncertain");
  });
  it("restores unsent image drafts without replacing newly typed content", () => {
    const c = queued();
    const image = {
      id: "image",
      name: "截图.png",
      path: "fixture.png",
      mime: "image/png",
    };
    c.messages[0].content = "";
    c.messages[0].attachments = [image];
    const event = {
      kind: "error",
      conversationId: "chat",
      requestId: "r",
      status: "not_sent",
    };
    expect(applyEvent(c, event).draftAttachments).toEqual([image]);
    expect(
      applyEvent(c, { ...event, status: "uncertain" }).draftAttachments,
    ).toEqual([]);
    expect(applyEvent({ ...c, draft: "新的草稿" }, event).draft).toBe(
      "新的草稿",
    );
    expect(
      applyEvent({ ...c, draft: "新的草稿" }, event).draftAttachments,
    ).toEqual([]);
    expect(
      applyEvent(c, { ...event, kind: "interrupted" }).draftAttachments,
    ).toEqual([image]);
    c.messages[0].delivery = "sent";
    expect(
      applyEvent(c, { ...event, kind: "interrupted" }).draftAttachments,
    ).toEqual([]);
  });
});
