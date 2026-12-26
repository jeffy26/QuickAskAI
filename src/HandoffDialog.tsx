import { useEffect, useRef, useState, useContext } from "react";
import {
  ArrowRight,
  Check,
  LoaderCircle,
  SendHorizontal,
  X,
} from "lucide-react";
import { listen } from "@tauri-apps/api/event";
import { call } from "./bridge";
import { LanguageContext, localDetail, useTranslation } from "./i18n";
import { ProviderLogo } from "./ProviderLogo";
import {
  providers,
  providerNames,
  type EngineEvent,
  type Provider,
  type Conversation,
} from "./types";
import {
  intents,
  summaryPrompt,
  transcript,
  redact,
  type Handoff,
  type Intent,
} from "./handoff";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import "./handoff.css";

type Stage = "pick" | "checking" | "login" | "summary" | "sending" | "failed";
export function HandoffDialog({
  source,
  thinking,
  connections,
  close,
  deliver,
}: {
  source: Conversation;
  thinking: boolean;
  connections: Record<Provider, string>;
  close: () => void;
  deliver: (target: Provider, handoff: Handoff) => Promise<void>;
}) {
  const t = useTranslation();
  const language = useContext(LanguageContext);
  const targets = providers.filter((p) => p !== source.provider);
  const [target, setTarget] = useState(targets[0]);
  const [intent, setIntent] = useState<Intent>("continue");
  const [custom, setCustom] = useState("");
  const [stage, setStage] = useState<Stage>("pick");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<EngineEvent>({ kind: "handoff" });
  const [fraction, setFraction] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const stream = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const cancelled = useRef(false);
  const running = useRef(false);
  const request = useRef("");
  const saved = useRef("");
  const [problem, setProblem] = useState<Provider>(target);
  const stop = () => {
    cancelled.current = true;
    if (request.current)
      void call("engine_call", {
        method: "cancel",
        params: { requestId: request.current },
      }).catch(() => {});
    request.current = "";
  };
  useEffect(() => {
    cancelled.current = false;
    const el = dialog.current!;
    el.showModal();
    return () => {
      stop();
      el.close();
    };
  }, []);
  useEffect(() => {
    const el = stream.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [preview]);
  function dismiss() {
    if (stage === "sending") return;
    stop();
    close();
  }
  async function start() {
    if (running.current) return;
    running.current = true;
    setError("");
    let provider = target;
    try {
      const rpc = (method: string, params: Record<string, unknown>) =>
        call<{ summary?: string; consumed?: number }>("engine_call", {
          method,
          params,
        });
      setStage("checking");
      if (connections[target] === "needs_login") {
        setStage("login");
        await rpc("login", { provider: target });
      } else {
        try {
          await rpc("check", { provider: target });
        } catch (e) {
          if (cancelled.current || !/尚未登录/.test(String(e))) throw e;
          setStage("login");
          await rpc("login", { provider: target });
        }
      }
      if (cancelled.current) return;
      provider = source.provider;
      if (!saved.current) {
        if (connections[provider] === "needs_login") {
          setStage("login");
          await rpc("login", { provider });
        }
        if (cancelled.current) return;
        const text = transcript(source);
        if (!text) throw Error(t("没有可交接的内容"));
        let offset = 0;
        let previous = "";
        const off = await listen<EngineEvent>("engine-event", ({ payload }) => {
          if (
            payload.kind === "handoff" &&
            payload.requestId === request.current &&
            !cancelled.current
          ) {
            if (payload.consumed) {
              // Future part sizes depend on the summary still being written.
              // Show the actual range of the transcript instead of guessing a count.
              const end = offset + payload.consumed;
              const percent = (n: number) =>
                Math.floor((100 * n) / text.length);
              setFraction(
                offset === 0 && end === text.length
                  ? ""
                  : ` · ${percent(offset)}–${percent(end)}%`,
              );
            } else setPreview(payload);
          }
        });
        try {
          while (offset < text.length) {
            if (cancelled.current) return;
            request.current = crypto.randomUUID();
            setStage("summary");
            setFraction("");
            pinned.current = true;
            setPreview({ kind: "handoff" });
            const result = await rpc("summarize", {
              provider,
              conversationId: source.id,
              requestId: request.current,
              thinking,
              text: summaryPrompt(previous),
              transcript: text.slice(offset),
            });
            request.current = "";
            if (cancelled.current) return;
            previous = redact(result.summary?.trim() || "");
            const consumed = result.consumed ?? 0;
            if (
              !previous ||
              !Number.isSafeInteger(consumed) ||
              consumed <= 0 ||
              consumed > text.length - offset
            )
              throw Error(t("未收到完整摘要"));
            offset += consumed;
          }
        } finally {
          off();
          request.current = "";
        }
        saved.current = previous;
      }
      if (cancelled.current) return;
      provider = target;
      setStage("sending");
      await deliver(target, {
        sourceId: source.id,
        source: source.provider,
        intent,
        summary: saved.current,
        ...(intent === "custom" ? { instruction: custom.trim() } : {}),
      });
    } catch (e) {
      if (!cancelled.current) {
        setStage("failed");
        setProblem(provider);
        setError(
          localDetail(e instanceof Error ? e.message : String(e), language),
        );
      }
    } finally {
      running.current = false;
    }
  }
  const pending = stage !== "pick" && stage !== "failed";
  const label = (p: Provider) => (
    <>
      <ProviderLogo provider={p} size={18} />
      {t(providerNames[p])}
    </>
  );
  return (
    <dialog
      className="dialog handoff-dialog"
      data-stage={stage}
      ref={dialog}
      aria-label={t("交接对话")}
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
    >
      <header>
        <h2>{t("交接对话")}</h2>
        <button
          type="button"
          className="icon-button"
          aria-label={t("关闭")}
          onClick={dismiss}
          disabled={stage === "sending"}
        >
          <X size={16} />
        </button>
      </header>
      <div className="dialog-body">
        {stage === "pick" ? (
          <>
            <div className="handoff-from">
              {label(source.provider)}
              <ArrowRight size={14} />
              {t("选择接收对话的 AI")}
            </div>
            <div className="handoff-targets">
              {targets.map((p) => (
                <button
                  key={p}
                  aria-pressed={target === p}
                  onClick={() => setTarget(p)}
                >
                  {label(p)}
                  {connections[p] === "needs_login" && (
                    <small>{t("未登录")}</small>
                  )}
                  {target === p && <Check size={15} />}
                </button>
              ))}
            </div>
            <h3>{t("希望它做什么？")}</h3>
            <div className="handoff-intents">
              {(Object.keys(intents) as Intent[]).map((k) => (
                <button
                  key={k}
                  onClick={() => setIntent(k)}
                  aria-pressed={intent === k}
                >
                  {t(intents[k])}
                </button>
              ))}
            </div>
            {intent === "custom" && (
              <textarea
                maxLength={2000}
                aria-label={t("自定义要求")}
                placeholder={t("请填写自定义要求")}
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
              />
            )}
            <p className="handoff-note">
              {t(
                "将用原平台的临时对话整理聊天文字，并自动把摘要发给所选 AI。图片不转发，官网可能保留临时对话。",
              )}
            </p>
          </>
        ) : (
          <>
            <div className="handoff-route">
              {label(source.provider)}
              <span aria-hidden="true">
                <SendHorizontal size={14} />
              </span>
              {label(target)}
            </div>
            {pending && (
              <div key={stage} role="status" className="handoff-status">
                <LoaderCircle size={14} />
                {t(
                  (
                    {
                      checking: "正在检查登录状态",
                      login: "请在浏览器完成登录",
                      summary: "正在整理对话",
                      sending: "正在交接",
                    } as Record<string, string>
                  )[stage],
                )}
                {stage === "summary" && fraction}
              </div>
            )}
            {stage === "failed" && (
              <div role="alert" className="handoff-error">
                {t(providerNames[problem])} · {error}
              </div>
            )}
            <div
              className="handoff-stream"
              ref={stream}
              onScroll={(e) => {
                const el = e.currentTarget;
                pinned.current =
                  el.scrollHeight - el.scrollTop - el.clientHeight < 32;
              }}
            >
              {(preview.reasoning || preview.reasoningTitle) && (
                <details
                  key={
                    /\S/.test(preview.content ?? "") ? "summary" : "thinking"
                  }
                  className="reasoning"
                >
                  <summary>{preview.reasoningTitle || t("思考过程")}</summary>
                  <div>{preview.reasoning}</div>
                </details>
              )}
              <div className="markdown">
                <Markdown
                  skipHtml
                  remarkPlugins={[remarkGfm]}
                  components={{
                    img: () => null,
                    a: ({ children }) => <span>{children}</span>,
                  }}
                >
                  {preview.content || ""}
                </Markdown>
              </div>
            </div>
          </>
        )}
      </div>
      <div className="handoff-actions">
        {stage === "failed" && (
          <button
            onClick={async () => {
              try {
                await call("engine_call", {
                  method: "showPage",
                  params: { provider: problem },
                });
              } catch (e) {
                setError(String(e));
              }
            }}
          >
            {t("打开网页处理")}
          </button>
        )}
        <button disabled={stage === "sending"} onClick={dismiss}>
          {t("取消")}
        </button>
        {!pending && (
          <button
            className="handoff-primary"
            onClick={start}
            disabled={intent === "custom" && !custom.trim()}
          >
            {t(stage === "failed" ? "重试" : "开始交接")}
            <ArrowRight size={14} />
          </button>
        )}
      </div>
    </dialog>
  );
}
