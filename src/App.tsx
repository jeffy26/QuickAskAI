import {
  useState,
  useRef,
  useEffect,
  useCallback,
  useLayoutEffect,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { flushSync } from "react-dom";
import * as Menu from "@radix-ui/react-dropdown-menu";

import {
  ArrowUp,
  ArrowRightLeft,
  Plus,
  Settings as SettingsIcon,
  ChevronDown,
  MessageSquare,
  Clock3,
  ImagePlus,
  CircleX,
  X,
  Square,
  Download,
  Check,
  Command,
  Keyboard,
  ArrowUpRight,
  PanelTop,
} from "lucide-react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { save } from "@tauri-apps/plugin-dialog";
import { call, desktop } from "./bridge";
import { hasCachedLogin, recordConnection } from "./loginCache";
import {
  providerNames,
  providers,
  type Provider,
  busy,
  type Attachment,
  type Conversation,
  type EngineEvent,
  type Message,
  type Settings,
} from "./types";
import { applyEvent, matchesShortcut, shortcutLabel } from "./state";
import { cleanQianwenHistory } from "./qianwenContent";
import { AttachmentImage } from "./AttachmentImage";
import { ShortcutRecorder } from "./ShortcutRecorder";
import { ConversationPane } from "./ConversationPane";
import { ArtifactsEnabled } from "./InteractiveArtifact";
import { HandoffDialog } from "./HandoffDialog";
import { targetPrompt, type Handoff } from "./handoff";
import { AnimatedRegion } from "./AnimatedRegion";
import { usePanelWindow } from "./usePanelWindow";
import { ProviderLogo } from "./ProviderLogo";
import { LoadingIndicator } from "./LoadingIndicator";
import { SceneLayer, useReplyScene } from "./SceneLayer";
import { LanguageContext, languages, localDetail, translate } from "./i18n";
import { ThemePicker } from "./ThemePicker";
import { Updates } from "./Updates";
import { usePreferences } from "./usePreferences";
import { Background, useWallpaper } from "./Background";
const id = () => crypto.randomUUID();
const labels: Record<string, string> = {
  draft: "草稿",
  queued: "排队中",
  uploading: "上传中",
  generating: "正在回答",
  complete: "",
  interrupted: "已中断",
  uncertain: "待确认",
  not_sent: "未发送",
  error: "发生错误",
};
const loginLabels: Record<string, string> = {
  ready: "已登录",
  needs_login: "未登录",
  login: "请在浏览器完成登录",
  connecting: "正在检查登录状态",
  checking: "正在检查登录状态",
  restricted: "已暂停",
  unchecked: "登录状态待确认",
  offline: "未连接",
  page_error: "网页异常",
  network_error: "网络异常",
};
function Brand() {
  return (
    <span className="brand-mark">
      <span />
    </span>
  );
}
export default function App() {
  const {
    settings,
    change,
    error: preferenceError,
    setError: setPreferenceError,
  } = usePreferences();
  const wallpaper = useWallpaper();
  const t = (key: string) => translate(settings.language, key);
  const [history, setHistory] = useState<Conversation[]>([]);
  const [cache, setCache] = useState<Record<string, Conversation>>({});
  // Screenshots are never included in saved conversations or exports.
  const [issues, setIssues] = useState<
    Partial<Record<Provider, { requestId: string; image?: string }>>
  >({});
  const [selected, setSelected] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(true);
  const historyManuallyOpened = useRef(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [handoffOpen, setHandoffOpen] = useState(false);
  const [includeReasoning, setIncludeReasoning] = useState(false);
  const [provider, setProvider] = useState<Provider>(() => {
    const saved = localStorage.getItem("quickask-provider");
    return providers.includes(saved as Provider)
      ? (saved as Provider)
      : "deepseek";
  });
  const [connections, setConnections] = useState<Record<Provider, string>>(
    () => ({
      deepseek: hasCachedLogin("deepseek") ? "ready" : "unchecked",
      qianwen: hasCachedLogin("qianwen") ? "ready" : "unchecked",
      doubao: hasCachedLogin("doubao") ? "ready" : "unchecked",
    }),
  );
  const connection = connections[provider];
  const loginRequired = connection === "needs_login";
  const [loginToSend, setLoginToSend] = useState<Provider | null>(null);
  const setConnection = (status: string, target: Provider = provider) =>
    setConnections((s) => ({ ...s, [target]: status }));
  const sending = useRef(false);
  const [notice, setNotice] = useState("");
  const [noticeKind, setNoticeKind] = useState<"info" | "success" | "error">(
    "info",
  );
  const showNotice = useCallback(
    (message: string, kind: "info" | "success" | "error" = "error") => {
      setNotice(message);
      setNoticeKind(kind);
    },
    [],
  );
  const [working, setWorking] = useState(false);
  const [thinking, setThinking] = useState(true);
  const [hasMore, setHasMore] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const shell = useRef<HTMLDivElement>(null);
  usePanelWindow(shell);
  const selectionRequest = useRef(0);
  const [collapseThroughMessageId, setCollapseThroughMessageId] =
    useState<string>();
  const state = useRef({
    selected,
    text,
    attachments,
    settings,
    cache,
    history,
    historyOpen,
    provider,
  });
  state.current = {
    selected,
    text,
    attachments,
    settings,
    cache,
    history,
    historyOpen,
    provider,
  };
  const scrolls = useRef<Record<string, number>>({});
  const scrollIndex = useRef(0);
  const [wakeCount, setWakeCount] = useState(0);
  const current = selected ? cache[selected] : undefined;
  const issue =
    issues[provider]?.requestId === current?.messages.at(-1)?.requestId
      ? issues[provider]
      : undefined;
  const {
    hidden,
    playing,
    leaving,
    beginTurn,
    clearScene,
    dismissScene,
    pauseScene,
    resumeScene,
  } = useReplyScene(current?.messages.at(-1));
  const expanded = !!current && current.messages.length > 0;
  const hasArtifacts = settings.interactiveArtifacts && current?.messages.some(
    (m) =>
      m.role === "assistant" &&
      m.status === "complete" &&
      m.content.includes("```quickask-artifact"),
  );
  useEffect(() => {
    if (
      !desktop ||
      hasCachedLogin(provider) ||
      document.querySelector(".handoff-dialog[open]")
    )
      return;
    const timer = setTimeout(() => {
      if (
        sending.current ||
        hasCachedLogin(provider) ||
        document.querySelector(".handoff-dialog[open]")
      )
        return;
      setConnections((old) =>
        old[provider] === "ready" ? { ...old, [provider]: "checking" } : old,
      );
      call<{ warmed?: boolean; skipped?: boolean }>("engine_call", {
        method: "warm",
        params: { provider, loginOnly: true },
      })
        .catch(() => ({ warmed: false }))
        .then((result) => {
          if (!result?.warmed)
            setConnections((previous) =>
              ["connecting", "checking"].includes(previous[provider])
                ? { ...previous, [provider]: "unchecked" }
                : previous,
            );
        });
    }, 120);
    return () => clearTimeout(timer);
  }, [provider, wakeCount]);
  useEffect(() => {
    if (!notice || noticeKind === "error") return;
    const timer = setTimeout(
      () => setNotice(""),
      noticeKind === "success" ? 2500 : 4000,
    );
    return () => clearTimeout(timer);
  }, [notice, noticeKind]);
  useLayoutEffect(() => {
    const element = input.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(96, Math.max(30, element.scrollHeight))}px`;
  }, [text]);
  useEffect(() => {
    const element = shell.current?.querySelector<HTMLElement>(".composer");
    if (!element) return;
    const observer = new ResizeObserver(() => {
      shell.current?.style.setProperty(
        "--composer-height",
        `${element.getBoundingClientRect().height}px`,
      );
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => {
      import("./MessageCard");
    }, 500);
    return () => clearTimeout(timer);
  }, []);
  const refresh = useCallback(async () => {
    setHistory(await call<Conversation[]>("list_conversations", { offset: 0 }));
  }, []);
  useEffect(() => {
    refresh().catch((e) => showNotice(String(e)));
    if (desktop)
      call<string | null>("storage_notice")
        .then((message) => {
          if (message) showNotice(message, "error");
        })
        .catch((e) => showNotice(String(e)));
  }, [refresh, showNotice]);
  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme;
    document.documentElement.lang = settings.language;
  }, [settings.theme, settings.language]);
  const persistDraft = useCallback(async () => {
    const s = state.current;
    if (s.selected) {
      await call("save_draft", {
        id: s.selected,
        draft: s.text,
        attachments: s.attachments.map(({ preview, ...a }) => a),
      });
      setCache((c) =>
        c[s.selected!]
          ? {
              ...c,
              [s.selected!]: {
                ...c[s.selected!],
                draft: s.text,
                draftAttachments: s.attachments,
              },
            }
          : c,
      );
    } else if (s.text.trim() || s.attachments.length) {
      const c: Conversation = {
        id: id(),
        title:
          s.text.trim().slice(0, 36) ||
          translate(s.settings.language, "图片草稿"),
        provider: s.provider,
        updatedAt: Date.now(),
        messages: [],
        draft: s.text,
        draftAttachments: s.attachments,
        status: "draft",
      };
      await call("save_conversation", { conversation: c });
      setCache((cs) => ({ ...cs, [c.id]: c }));
      await refresh();
      setSelected(c.id);
      return c.id;
    }
    return s.selected;
  }, [refresh]);
  const hidePanel = useCallback(async () => {
    try {
      await persistDraft();
      pauseScene();
      await call("hide_window");
    } catch (e) {
      resumeScene();
      showNotice(String(e));
    }
  }, [persistDraft, showNotice, pauseScene, resumeScene]);
  const dragPanel = (e: ReactMouseEvent<HTMLElement>) => {
    if (
      !desktop ||
      e.button !== 0 ||
      (e.target instanceof Element &&
        e.target.closest(
          'button,input,textarea,select,a,[role="button"],[contenteditable="true"]',
        ))
    )
      return;
    e.preventDefault();
    getCurrentWindow()
      .startDragging()
      .catch((e) => showNotice(String(e)));
  };
  const newChat = useCallback(async () => {
    clearScene();
    ++selectionRequest.current;
    await persistDraft();
    setSelected(null);
    historyManuallyOpened.current = false;
    setHistoryOpen(true);
    setText("");
    setAttachments([]);
    setNotice("");
    input.current?.focus({ preventScroll: true });
  }, [persistDraft, clearScene]);
  const choose = useCallback(
    async (target: string) => {
      if (target === state.current.selected) {
        if (!historyManuallyOpened.current) setHistoryOpen(false);
        ++selectionRequest.current;
        input.current?.focus({ preventScroll: true });
        return;
      }
      const request = ++selectionRequest.current;
      clearScene();
      await persistDraft();
      const c = cleanQianwenHistory(
        await call<Conversation>("get_conversation", { id: target }),
      );
      if (request !== selectionRequest.current) return;
      // Measure the new conversation before starting to collapse history.
      flushSync(() => {
        setCache((cs) => ({ ...cs, [target]: c }));
        setSelected(target);
        setProvider(c.provider);
        setText(c.draft || "");
        setAttachments(c.draftAttachments || []);
      });
      if (!historyManuallyOpened.current) setHistoryOpen(false);
      setTimeout(() => {
        const row = shell.current?.querySelector<HTMLElement>(
          `[data-history-id="${target}"]`,
        );
        const list = row?.closest<HTMLElement>(".history-list");
        if (state.current.historyOpen && row && list) {
          const delta =
            row.getBoundingClientRect().top - list.getBoundingClientRect().top;
          if (delta < 0) list.scrollTop += delta;
          else if (delta + row.offsetHeight > list.clientHeight)
            list.scrollTop += delta + row.offsetHeight - list.clientHeight;
        }
        input.current?.focus({ preventScroll: true });
      }, 30);
    },
    [persistDraft, clearScene],
  );
  useEffect(() => {
    if (!desktop) return;
    const pending = [
      listen<EngineEvent>("engine-event", ({ payload: e }) => {
        if (e.provider && e.requestId && (e.pageIssue || e.kind === "queued")) {
          const target = e.provider;
          const issue = e.pageIssue && {
            requestId: e.requestId,
            image: e.pageIssue.image,
          };
          setIssues((old) => ({ ...old, [target]: issue }));
        }
        if (e.kind === "connection") {
          if (!e.provider && e.status === "offline") {
            providers.forEach((p) => recordConnection(p, "offline"));
            setConnections({
              deepseek: "offline",
              qianwen: "offline",
              doubao: "offline",
            });
            if (e.detail) showNotice(e.detail);
            return;
          }
          const target = e.provider || "deepseek";
          recordConnection(target, e.status || "offline");
          setConnections((s) => ({ ...s, [target]: e.status || "offline" }));
          if (
            e.detail &&
            target === state.current.provider &&
            (e.status === "offline" || e.status === "restricted")
          )
            showNotice(e.detail);
          return;
        }
        if (e.kind === "fatal") {
          providers.forEach((p) => recordConnection(p, "offline"));
          setConnections({
            deepseek: "offline",
            qianwen: "offline",
            doubao: "offline",
          });
          showNotice(e.detail || t("后台退出"));
          return;
        }
        if (e.kind === "error" && e.provider) {
          const target = e.provider;
          setConnections((s) => ({
            ...s,
            [target]: s[target] === "connecting" ? "offline" : s[target],
          }));
        }
        if (e.conversationId) {
          if (
            ((e.kind === "error" && e.status === "not_sent") ||
              e.kind === "interrupted") &&
            state.current.selected === e.conversationId
          ) {
            const question = state.current.cache[
              e.conversationId
            ]?.messages.find(
              (m) =>
                m.role === "user" &&
                m.requestId === e.requestId &&
                (e.kind !== "interrupted" || m.delivery === "pending"),
            );
            if (
              question &&
              !state.current.text &&
              !state.current.attachments.length
            ) {
              setText((value) => (value.length ? value : question.content));
              setAttachments((value) =>
                value.length ? value : question.attachments || [],
              );
            }
          }
          setCache((cs) =>
            cs[e.conversationId!]
              ? {
                  ...cs,
                  [e.conversationId!]: applyEvent(cs[e.conversationId!], e),
                }
              : cs,
          );
          setHistory((h) =>
            h.map((c) => (c.id === e.conversationId ? applyEvent(c, e) : c)),
          );
          if (["completed", "error", "interrupted"].includes(e.kind)) refresh();
        }
      }),
      listen<{ reset: boolean; conversationId?: string }>(
        "app-shown",
        async ({ payload }) => {
          if (document.querySelector(".handoff-dialog[open]")) return;
          if (document.documentElement.dataset.immersive) {
            if (!payload.reset && !payload.conversationId) return;
            document.dispatchEvent(new Event("qa-exit-immersive"));
          }
          setWakeCount((value) => value + 1);
          if (payload.conversationId) {
            setSettingsOpen(false);
            setExportOpen(false);
            await choose(payload.conversationId).catch((e) =>
              showNotice(String(e)),
            );
          } else if (payload.reset) await newChat();
          resumeScene();
          input.current?.focus({ preventScroll: true });
        },
      ),
      listen("request-hide", () => hidePanel()),
      listen("open-settings", () => {
        document.dispatchEvent(new Event("qa-exit-immersive"));
        setSettingsOpen(true);
      }),
      getCurrentWindow().onFocusChanged(async (e) => {
        if (!e.payload) {
          const cid = state.current.selected;
          if (cid) scrolls.current[cid] = scrollIndex.current;
          await persistDraft().catch((e) => showNotice(String(e)));
        }
      }),
    ];
    let disposed = false;
    Promise.all(pending)
      .then(async () => {
        if (disposed) return;
        await call("frontend_ready");
      })
      .catch((e) => showNotice(String(e)));
    return () => {
      disposed = true;
      pending.forEach((p) => p.then((fn) => fn()));
    };
  }, [persistDraft, newChat, refresh, hidePanel, resumeScene, choose]);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (
        e.isComposing ||
        document.documentElement.dataset.immersive ||
        settingsOpen ||
        exportOpen ||
        menuOpen ||
        document.querySelector("dialog[open]")
      )
        return;
      if (matchesShortcut(e, state.current.settings.newHotkey)) {
        e.preventDefault();
        newChat();
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        hidePanel();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [newChat, hidePanel, settingsOpen, exportOpen, menuOpen]);
  useEffect(() => {
    if (!selected) return;
    const timer = setTimeout(() => {
      call("save_draft", {
        id: selected,
        draft: text,
        attachments: attachments.map(({ preview, ...a }) => a),
      }).catch((e) => showNotice(String(e)));
    }, 250);
    return () => clearTimeout(timer);
  }, [text, attachments, selected]);
  async function connect(check = false) {
    setWorking(true);
    setConnection(check ? "checking" : "login");
    setNotice("");
    try {
      const result = await call<{ connected: boolean; warning?: string }>(
        "engine_call",
        {
          method: check ? "check" : "login",
          params: { provider },
        },
      );
      if (!result?.connected) throw Error(t("请在浏览器完成登录"));
      setConnection("ready");
      recordConnection(provider, "ready");
      setIssues((old) => ({ ...old, [provider]: undefined }));
      if (result?.warning) showNotice(result.warning, "info");
      return true;
    } catch (e) {
      const fallback =
        connection === "restricted" || loginRequired ? connection : "offline";
      setConnections((s) => ({
        ...s,
        [provider]: ["login", "checking", "connecting", "offline"].includes(
          s[provider],
        )
          ? fallback
          : s[provider],
      }));
      showNotice(String(e));
      return false;
    } finally {
      if (!sending.current) setWorking(false);
      input.current?.focus({ preventScroll: true });
    }
  }
  async function showPage() {
    setWorking(true);
    setNotice("");
    try {
      await call("engine_call", { method: "showPage", params: { provider } });
    } catch (error) {
      showNotice(String(error));
    } finally {
      setWorking(false);
    }
  }
  async function addFiles(files: File[]) {
    try {
      if (attachments.length + files.length > 4)
        throw new Error(t("最多添加 4 张图片"));
      const added: Attachment[] = [];
      for (const f of files) {
        if (!["image/png", "image/jpeg", "image/webp"].includes(f.type))
          throw new Error(t("支持 PNG/JPEG/WebP 图片"));
        if (f.size > 10 * 1024 * 1024)
          throw new Error(t("单张图片不能超过 10 MiB"));
        const data = await new Promise<string>((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result));
          r.onerror = reject;
          r.readAsDataURL(f);
        });
        const a = await call<Attachment>("save_attachment", {
          name: f.name,
          mime: f.type,
          data: data.split(",")[1],
        });
        added.push({ ...a, preview: data });
      }
      setAttachments((a) => [...a, ...added]);
    } catch (e) {
      showNotice(String(e));
    }
  }
  async function send(transfer?: { target: Provider; data: Handoff }) {
    const question = transfer ? targetPrompt(transfer.data) : text;
    const images = transfer ? [] : attachments;
    const destination = transfer?.target || provider;
    if (
      (!question.trim() && !images.length) ||
      busy(current?.status) ||
      working ||
      sending.current
    ) {
      if (transfer) throw Error(t("请等待当前操作结束。"));
      return;
    }
    if (!desktop) {
      setNotice("这是离线界面预览，请运行桌面版连接供应商。");
      return;
    }
    setNotice("");
    sending.current = true;
    setWorking(true);
    try {
      let draftId: string | null = null;
      if (!transfer && loginRequired) {
        // Opening the browser blurs the panel and saves the draft. Give it
        // a stable ID first so that the resumed turn uses that same row.
        const selection = selectionRequest.current;
        draftId = await persistDraft();
        if (!draftId || selection !== selectionRequest.current) return;
        flushSync(() => {
          setSelected(draftId);
          setLoginToSend(provider);
        });
        if (!(await connect())) return;
        const active = state.current;
        if (
          selection !== selectionRequest.current ||
          active.provider !== destination ||
          active.selected !== draftId ||
          active.text !== question ||
          active.attachments !== images
        ) {
          showNotice(t("对话或草稿已更改，已取消自动发送。"), "info");
          return;
        }
      }
      flushSync(() =>
        setCollapseThroughMessageId(current?.messages.at(-1)?.id),
      );
      const requestId = id();
      const createdAt = Date.now();
      if (transfer) {
        if (state.current.selected !== transfer.data.sourceId)
          throw Error(t("没有可交接的内容"));
        await persistDraft();
      }
      const c: Conversation =
        current && !transfer
          ? structuredClone(current)
          : {
              id: draftId ?? id(),
              title:
                (transfer ? current?.title : question.trim().slice(0, 36)) ||
                t("图片对话"),
              provider: destination,
              updatedAt: Date.now(),
              messages: [],
              draft: "",
              draftAttachments: [],
              status: "draft",
            };
      const previous = c.messages.at(-2),
        failed = c.messages.at(-1);
      const retry =
        (failed?.status === "not_sent" ||
          (failed?.status === "interrupted" &&
            previous?.delivery === "not_sent")) &&
        previous?.role === "user" &&
        previous.requestId === failed.requestId &&
        previous.content === question.trim() &&
        JSON.stringify((previous.attachments || []).map((a) => a.id)) ===
          JSON.stringify(images.map((a) => a.id));
      if (retry) c.messages.splice(-2);
      const handoff = transfer?.data || (retry ? previous?.handoff : undefined);
      c.messages.push(
        {
          id: id(),
          role: "user",
          createdAt,
          ...(destination !== "deepseek" || handoff
            ? { delivery: "pending" as const }
            : {}),
          handoff,
          requestId,
          content: question.trim(),
          attachments: images.map(({ preview, ...a }) => a),
        },
        {
          id: id(),
          role: "assistant",
          createdAt,
          content: "",
          reasoning: "",
          requestId,
          status: "queued",
          seq: 0,
        },
      );
      c.updatedAt = Date.now();
      c.draft = "";
      c.draftAttachments = [];
      c.status = "queued";
      await call("save_conversation", { conversation: c });
      if (!handoff) beginTurn(requestId, question);
      else clearScene();
      flushSync(() => {
        if (transfer) {
          ++selectionRequest.current;
          setProvider(destination);
          setHandoffOpen(false);
          setText("");
          setAttachments([]);
        }
        setCache((cs) => ({ ...cs, [c.id]: c }));
        setSelected(c.id);
      });
      historyManuallyOpened.current = false;
      setHistoryOpen(false);
      setText("");
      setAttachments([]);
      refresh().catch((e) => showNotice(String(e)));
      try {
        await call("engine_call", {
          method: "send",
          params: {
            provider: c.provider,
            freshHandoff: !!handoff && !c.remoteConversationId,
            interactiveArtifacts: settings.interactiveArtifacts,
            loginIfNeeded: !handoff && !loginRequired,
            conversationId: c.id,
            requestId,
            remoteConversationId: c.remoteConversationId,
            text: question,
            attachments: images.map(({ preview, ...a }) => a),
            thinking,
          },
        });
      } catch (e) {
        const ev: EngineEvent = {
          kind: "error",
          conversationId: c.id,
          requestId,
          detail: String(e),
          status: handoff ? "uncertain" : "error",
        };
        const failed = applyEvent(c, ev);
        setCache((cs) => ({ ...cs, [c.id]: failed }));
        if (handoff) setText(question);
        await call("save_conversation", { conversation: failed });
        await refresh();
      }
    } catch (e) {
      if (transfer) throw e;
      showNotice(String(e));
    } finally {
      sending.current = false;
      setLoginToSend(null);
      setWorking(false);
    }
  }
  async function switchProvider(next: Provider) {
    if (next === provider || working) return;
    await newChat();
    setProvider(next);
    localStorage.setItem("quickask-provider", next);
  }
  async function stop() {
    const m = current?.messages.findLast((m) => m.requestId);
    if (m)
      await call("engine_call", {
        method: "cancel",
        params: { requestId: m.requestId },
      }).catch((e) => showNotice(String(e)));
  }
  async function exportConversation(format: "md" | "pdf") {
    if (!current) return;
    setWorking(true);
    try {
      const path = await save({
        defaultPath: `${current.title.replace(/[<>:"/\\|?*]/g, "_")}.${format}`,
        filters: [{ name: format.toUpperCase(), extensions: [format] }],
      });
      if (!path) return;
      await call("engine_call", {
        method: "export",
        params: { conversation: current, path, format, includeReasoning },
      });
      showNotice("已导出到所选位置", "success");
      setExportOpen(false);
    } catch (e) {
      showNotice(String(e));
    } finally {
      setWorking(false);
    }
  }
  const currentBusy = busy(current?.status);
  const actionBusy =
    working || currentBusy || history.some((c) => busy(c.status));
  return (
    <LanguageContext.Provider value={settings.language}>
      <main className="app-wrap">
        <div
          className={`shell ${expanded ? "is-expanded" : ""} ${historyOpen ? "history-open" : ""} ${settingsOpen ? "has-settings" : ""} ${settingsOpen || exportOpen ? "has-modal" : ""}`}
          ref={shell}
          data-artifacts={hasArtifacts || undefined}
          data-scene-exit={leaving || undefined}
        >
          {!hidden && !playing && (
            <Background
              background={settings.background}
              custom={wallpaper.url}
            />
          )}
          {playing && <SceneLayer key={playing.requestId} scene={playing} />}
          {!desktop && (
            <div className="preview-banner">
              {t("界面预览 · 连接供应商请使用桌面版")}
            </div>
          )}
          <AnimatedRegion
            open={expanded}
            layoutKey={historyOpen}
            className="conversation-region"
          >
            {expanded && (
              <section className="conversation-panel">
                <header
                  className="conversation-header window-drag-region"
                  onMouseDown={dragPanel}
                >
                  <span className="conversation-name">
                    <ProviderLogo
                      provider={current?.provider || provider}
                      size={18}
                    />
                    <span className="conversation-title">{current?.title}</span>
                  </span>
                  <div>
                    {current?.messages.some(
                      (m) =>
                        m.role === "assistant" &&
                        m.content.trim() &&
                        (!m.status || m.status === "complete"),
                    ) && (
                      <button
                        className="icon-button"
                        title={t("交接对话")}
                        aria-label={t("交接对话")}
                        disabled={actionBusy}
                        onClick={() => setHandoffOpen(true)}
                      >
                        <ArrowRightLeft size={15} />
                      </button>
                    )}
                    <button
                      className="icon-button"
                      title={t("导出对话")}
                      onClick={() => setExportOpen(true)}
                    >
                      <Download size={15} />
                    </button>
                    <button
                      className="icon-button"
                      title={
                        t("新建对话") + " " + shortcutLabel(settings.newHotkey)
                      }
                      onClick={newChat}
                    >
                      <Plus size={17} />
                    </button>
                    <button
                      className="icon-button"
                      title={t("收起窗口") + " Esc"}
                      aria-label={t("收起窗口")}
                      onClick={hidePanel}
                    >
                      <X size={15} />
                    </button>
                  </div>
                </header>
                <ArtifactsEnabled.Provider value={settings.interactiveArtifacts}>
                  <ConversationPane
                    key={selected}
                    onSource={(id) =>
                      choose(id).catch((e) => showNotice(String(e)))
                    }
                    recovery={
                      issue
                        ? {
                            image: issue.image,
                            disabled: actionBusy,
                            open: showPage,
                            check: () => connect(true),
                          }
                        : undefined
                    }
                    messages={current?.messages || []}
                    collapseThroughMessageId={collapseThroughMessageId}
                    provider={current?.provider || provider}
                    onRangeChange={(index) => {
                      scrollIndex.current = index;
                    }}
                  />
                </ArtifactsEnabled.Provider>
              </section>
            )}
          </AnimatedRegion>
          <section className="composer">
            <div
              className="brand-line window-drag-region"
              onMouseDown={dragPanel}
            >
              <span className="app-name">
                <Brand />
                QuickAsk<span>AI</span>
              </span>
              <span className="context-label">
                {selected ? t("继续对话") : t("随时一问，即刻开始")}
              </span>
              {!expanded && (
                <button
                  className="icon-button close-window"
                  title={t("收起窗口") + " Esc"}
                  aria-label={t("收起窗口")}
                  onClick={hidePanel}
                >
                  <X size={15} />
                </button>
              )}
            </div>
            <textarea
              ref={input}
              autoFocus
              aria-label={t("提问输入框")}
              placeholder={selected ? t("继续这个话题…") : t("有什么想问的？")}
              value={text}
              rows={1}
              onChange={(e) => setText(e.target.value)}
              onPaste={(e) => {
                const files = [...e.clipboardData.files];
                if (files.length) {
                  e.preventDefault();
                  addFiles(files);
                }
              }}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  send();
                }
              }}
            />
            {!!attachments.length && (
              <div className="attachment-strip">
                {attachments.map((a) => (
                  <div className="attachment" key={a.id}>
                    <AttachmentImage attachment={a} />
                    <button
                      title={t("移除图片")}
                      onClick={() =>
                        setAttachments((xs) => xs.filter((x) => x.id !== a.id))
                      }
                    >
                      <X size={10} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="composer-actions">
              <Menu.Root onOpenChange={setMenuOpen}>
                <Menu.Trigger className="provider-button" disabled={working}>
                  <ProviderLogo provider={provider} size={16} />
                  {t(providerNames[provider])}
                  <ChevronDown size={12} />
                </Menu.Trigger>
                <Menu.Portal>
                  <Menu.Content className="dropdown" sideOffset={7}>
                    {providers.map((p) => (
                      <Menu.Item
                        key={p}
                        className="menu-item"
                        onSelect={() => switchProvider(p)}
                      >
                        <ProviderLogo provider={p} size={17} />
                        {t(providerNames[p])}
                        {p === provider && <Check size={13} />}
                      </Menu.Item>
                    ))}
                  </Menu.Content>
                </Menu.Portal>
              </Menu.Root>
              <label
                className={`thinking-toggle ${thinking ? "active" : ""}`}
                title={
                  provider === "qianwen"
                    ? t("对应千问官网的思考研究模式")
                    : provider === "doubao"
                      ? t("对应豆包官网的专家模式")
                      : t("需要官网提供并能确认思考模式")
                }
              >
                <input
                  type="checkbox"
                  checked={thinking}
                  onChange={(e) => setThinking(e.target.checked)}
                />
                {t("深度思考")}
              </label>
              <label className="icon-button image-input" title={t("添加图片")}>
                <ImagePlus size={17} />
                <input
                  aria-label={t("添加图片")}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  onChange={(e) => {
                    addFiles([...(e.target.files || [])]);
                    e.target.value = "";
                  }}
                />
              </label>
              <span className="action-spacer" />
              <span className="enter-label">
                {currentBusy ? (
                  <LoadingIndicator size={14} label={t("正在处理")} />
                ) : (
                  <>
                    {t("发送")} <kbd>↵</kbd>
                  </>
                )}
              </span>
              <button
                className={`send-button ${currentBusy ? "stop" : ""}`}
                aria-label={currentBusy ? t("停止生成") : t("发送消息")}
                title={
                  loginRequired && !currentBusy
                    ? t("登录成功后自动发送")
                    : undefined
                }
                disabled={
                  !currentBusy &&
                  ((!text.trim() && !attachments.length) || working)
                }
                onClick={currentBusy ? stop : () => send()}
              >
                {currentBusy ? (
                  <Square size={13} fill="currentColor" />
                ) : (
                  <ArrowUp size={18} />
                )}
              </button>
            </div>
          </section>
          <section className="history-panel">
            <div className="section-label">
              <button
                className="history-toggle"
                aria-expanded={historyOpen}
                aria-controls="recent-conversations"
                onClick={() => {
                  historyManuallyOpened.current = !historyOpen;
                  setHistoryOpen(!historyOpen);
                }}
              >
                <Clock3 size={12} />
                {t("最近对话")}
                <ChevronDown
                  size={12}
                  className={historyOpen ? "rotated" : ""}
                />
              </button>
              <button onClick={newChat}>
                <Plus size={13} />
                {t("新对话")} <kbd>{shortcutLabel(settings.newHotkey)}</kbd>
              </button>
            </div>
            <AnimatedRegion
              open={historyOpen}
              layoutKey={expanded}
              className="history-region"
            >
              <div id="recent-conversations" className="history-content">
                {history.length === 0 ? (
                  <div className="empty-state">
                    <div className="empty-icon">
                      <MessageSquare size={21} />
                      <span>✦</span>
                    </div>
                    <span>{t("灵感从一个问题开始")}</span>
                    <small>{t("你的对话会保存在这里，随时回来继续。")}</small>
                  </div>
                ) : (
                  <div
                    className="history-list"
                    role="listbox"
                    aria-label={t("最近对话")}
                    onScroll={async (e) => {
                      const el = e.currentTarget;
                      if (
                        hasMore &&
                        el.scrollTop + el.clientHeight > el.scrollHeight - 30
                      ) {
                        setHasMore(false);
                        const more = await call<Conversation[]>(
                          "list_conversations",
                          { offset: history.length },
                        );
                        setHistory((h) => [
                          ...h,
                          ...more.filter((m) => !h.some((c) => c.id === m.id)),
                        ]);
                        setHasMore(more.length === 50);
                      }
                    }}
                  >
                    {history.map((c, i) => (
                      <button
                        key={c.id}
                        role="option"
                        aria-selected={selected === c.id}
                        data-history-id={c.id}
                        className={`history-row ${selected === c.id ? "selected" : ""}`}
                        onClick={() => choose(c.id)}
                      >
                        <span className="history-icon">
                          <ProviderLogo provider={c.provider} size={18} />
                        </span>
                        <span className="history-title">{c.title}</span>
                        <span className="history-provider">
                          {t(providerNames[c.provider])}
                        </span>
                        <span className="history-status">
                          {busy(c.status) && <LoadingIndicator size={10} />}
                          {t(labels[c.status])}
                        </span>
                        <time>
                          {new Intl.DateTimeFormat(settings.language, {
                            hourCycle: "h23",
                            hour: "2-digit",
                            minute: "2-digit",
                          }).format(c.updatedAt)}
                        </time>
                        {selected === c.id && <ArrowUpRight size={14} />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </AnimatedRegion>
          </section>
          {notice && (
            <div className={`notice ${noticeKind}`} role="status">
              <span title={notice}>
                {localDetail(notice, settings.language)}
              </span>
              <button title={t("关闭提示")} onClick={() => setNotice("")}>
                <X size={12} />
              </button>
            </div>
          )}
          <footer>
            {playing ? (
              <button
                type="button"
                className="scene-close"
                disabled={leaving}
                onClick={dismissScene}
              >
                <CircleX size={13} aria-hidden="true" />
                {t("关闭动画")}
              </button>
            ) : (
              <span className="keyboard-hint">
                <kbd>esc</kbd>
                {t("收起")}
              </span>
            )}
            <span
              className={`connection ${connection}`}
              role="status"
              title={t(providerNames[provider])}
            >
              <i aria-hidden="true" />
              {connection === "login" &&
              (loginToSend === provider || currentBusy)
                ? t("请在浏览器登录，成功后自动发送")
                : t(loginLabels[connection] || loginLabels.unchecked)}
            </span>
            {["unchecked", "offline", "needs_login", "restricted"].includes(
              connection,
            ) && (
              <button
                className="footer-login"
                type="button"
                aria-label={t("登录") + " " + t(providerNames[provider])}
                title={
                  connection === "restricted"
                    ? t("打开浏览器完成登录或验证")
                    : undefined
                }
                disabled={actionBusy}
                onClick={() => connect()}
              >
                {t("登录")}
              </button>
            )}
            {connection === "page_error" && !issue && (
              <button
                className="footer-login"
                type="button"
                disabled={actionBusy}
                onClick={showPage}
              >
                {t("打开网页处理")}
              </button>
            )}
            {!issue &&
              ["restricted", "network_error", "page_error"].includes(
                connection,
              ) && (
                <button
                  className="footer-login"
                  type="button"
                  disabled={actionBusy}
                  onClick={() => connect(true)}
                >
                  {t("重新检查")}
                </button>
              )}
            <button
              className="icon-button"
              title={t("设置")}
              aria-label={t("设置")}
              onClick={() => setSettingsOpen(true)}
            >
              <SettingsIcon size={15} />
            </button>
          </footer>
          {handoffOpen && current && (
            <HandoffDialog
              source={current}
              thinking={thinking}
              connections={connections}
              close={() => setHandoffOpen(false)}
              deliver={(target, data) => send({ target, data })}
            />
          )}
          {settingsOpen && (
            <SettingsPanel
              busy={actionBusy}
              value={settings}
              onClose={() => setSettingsOpen(false)}
              onChange={(patch) => {
                if (patch.background !== undefined) clearScene();
                change(patch);
              }}
              wallpaper={wallpaper}
              error={preferenceError}
              setError={setPreferenceError}
            />
          )}
          {exportOpen && (
            <div
              className="overlay"
              role="dialog"
              aria-modal="true"
              aria-label={t("导出对话")}
            >
              <div className="dialog">
                <header>
                  <h2>{t("分享这段对话")}</h2>
                  <button
                    className="icon-button"
                    onClick={() => setExportOpen(false)}
                  >
                    <X size={17} />
                  </button>
                </header>
                <p>{t("让一个好问题，走得更远。")}</p>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={includeReasoning}
                    onChange={(e) => setIncludeReasoning(e.target.checked)}
                  />
                  {t("包含思考过程")}
                </label>
                <div className="export-options">
                  <button
                    disabled={working}
                    onClick={() => exportConversation("md")}
                  >
                    <Download size={19} />
                    <strong>Markdown</strong>
                    <small>{t("保留原文和附件")}</small>
                  </button>
                  <button
                    disabled={working}
                    onClick={() => exportConversation("pdf")}
                  >
                    <PanelTop size={19} />
                    <strong>{t("阅读版 PDF")}</strong>
                    <small>{t("A4 排版 · 公式与代码")}</small>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </main>
    </LanguageContext.Provider>
  );
}
function SettingsPanel({
  busy,
  value: draft,
  onChange,
  onClose,
  wallpaper,
  error,
  setError,
}: {
  value: Settings;
  busy: boolean;
  onChange: (patch: Partial<Settings>) => void;
  onClose: () => void;
  wallpaper: ReturnType<typeof useWallpaper>;
  error: string;
  setError: (text: string) => void;
}) {
  const [tab, setTab] = useState<"常规" | "外观" | "提醒" | "更新">("常规");
  const t = (key: string) => translate(draft.language, key);
  const [hours, setHours] = useState(String(draft.timeoutHours));
  const set = <K extends keyof Settings>(key: K, v: Settings[K]) =>
    onChange({ [key]: v });
  return (
    <div
      className="overlay"
      role="dialog"
      aria-modal="true"
      aria-label={t("设置")}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <LanguageContext.Provider value={draft.language}>
        <div className="dialog settings-dialog">
          <Background background={draft.background} custom={wallpaper.url} />
          <header>
            <h2>{t("偏好设置")}</h2>
            <button
              className="icon-button"
              aria-label={t("关闭设置")}
              onClick={onClose}
            >
              <X size={17} />
            </button>
          </header>
          <nav className="settings-tabs" aria-label={t("偏好设置")}>
            {(["常规", "外观", "提醒", "更新"] as const).map((name) => (
              <button
                key={name}
                aria-pressed={tab === name}
                onClick={() => setTab(name)}
              >
                {t(name)}
              </button>
            ))}
          </nav>
          <div className="dialog-body" key={tab}>
            {tab === "更新" && <Updates busy={busy} />}
            {tab === "常规" && (
              <>
                <div className="setting-row">
                  <label htmlFor="language">{t("语言")}</label>
                  <select
                    id="language"
                    value={draft.language}
                    onChange={(e) =>
                      set("language", e.target.value as Settings["language"])
                    }
                  >
                    {Object.entries(languages).map(([code, name]) => (
                      <option key={code} value={code} lang={code}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="setting-row">
                  <label>
                    {t("唤起快捷键")}
                    <small>{t("在任意应用中呼出 QuickAskAI")}</small>
                  </label>
                  <ShortcutRecorder
                    label={t("唤起快捷键")}
                    value={draft.hotkey}
                    onChange={(value) => set("hotkey", value)}
                  />
                </div>
                <div className="setting-row">
                  <label>{t("新建对话快捷键")}</label>
                  <ShortcutRecorder
                    label={t("新建对话快捷键")}
                    value={draft.newHotkey}
                    onChange={(value) => set("newHotkey", value)}
                  />
                </div>
                <div className="setting-row">
                  <label>{t("再次唤起时")}</label>
                  <select
                    aria-label={t("再次唤起时")}
                    value={draft.reopen}
                    onChange={(e) =>
                      set("reopen", e.target.value as Settings["reopen"])
                    }
                  >
                    <option value="timeout">{t("超过指定时间后新建")}</option>
                    <option value="restore">{t("始终恢复现场")}</option>
                    <option value="new">{t("始终进入新对话")}</option>
                  </select>
                </div>
                {draft.reopen === "timeout" && (
                  <div className="setting-row">
                    <label>{t("隐藏多久后新建")}</label>
                    <span>
                      <input
                        className="number"
                        type="number"
                        min="0.1"
                        max="168"
                        step="0.5"
                        value={hours}
                        onChange={(e) => {
                          setHours(e.target.value);
                          const next = e.target.valueAsNumber;
                          if (next >= 0.1 && next <= 168)
                            set("timeoutHours", next);
                        }}
                        onBlur={() => setHours(String(draft.timeoutHours))}
                      />{" "}
                      {t("小时")}
                    </span>
                  </div>
                )}
                <div className="setting-row">
                  <label htmlFor="memory-mode">
                    {t("后台策略")}
                    <small>{t("省内存模式空闲 4 小时后关闭浏览器")}</small>
                  </label>
                  <select
                    id="memory-mode"
                    value={draft.memoryMode}
                    onChange={(e) =>
                      set(
                        "memoryMode",
                        e.target.value as Settings["memoryMode"],
                      )
                    }
                  >
                    <option value="eco">{t("省内存")}</option>
                    <option value="ready">{t("保持就绪")}</option>
                  </select>
                </div>
                <div className="setting-row">
                  <label htmlFor="interactive-artifacts">
                    Interactive Artifacts
                    <small id="interactive-artifacts-description">
                      {t("在新对话首条消息中附加格式说明，并在本地沙箱中运行 AI 生成的交互网页。")}
                    </small>
                  </label>
                  <input
                    id="interactive-artifacts"
                    type="checkbox"
                    role="switch"
                    aria-label="Interactive Artifacts"
                    aria-describedby="interactive-artifacts-description"
                    checked={draft.interactiveArtifacts}
                    onChange={(e) => set("interactiveArtifacts", e.target.checked)}
                  />
                </div>
              </>
            )}
            {tab === "外观" && (
              <ThemePicker
                value={draft}
                onChange={onChange}
                wallpaper={wallpaper}
                onError={setError}
              />
            )}
            {tab === "提醒" && (
              <>
                <h3>{t("后台回复提醒")}</h3>
                <p>{t("窗口不在前台时，AI 回复完成后提醒")}</p>
                {(["sound", "notifications"] as const).map((key) => (
                  <label className="setting-row" key={key}>
                    {t(key === "sound" ? "提示音" : "回复通知")}
                    <input
                      type="checkbox"
                      role="switch"
                      checked={draft[key]}
                      onChange={(e) => set(key, e.target.checked)}
                    />
                  </label>
                ))}
              </>
            )}
          </div>
          {error && (
            <p role="alert" className="settings-error">
              {localDetail(error, draft.language)}
            </p>
          )}
        </div>
      </LanguageContext.Provider>
    </div>
  );
}
