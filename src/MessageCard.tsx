import {
  memo,
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useContext,
} from "react";
import { LanguageContext, localDetail, useTranslation } from "./i18n";
import { Copy, Check, ExternalLink, X } from "lucide-react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { busy, providerNames, type Provider, type Message } from "./types";
import { AttachmentImage } from "./AttachmentImage";
import { ProviderLogo } from "./ProviderLogo";
import { intents } from "./handoff";
import { LoadingIndicator } from "./LoadingIndicator";
import { copyLabel, copyMessage, messageTime } from "./messageClipboard";
import { MarkdownLink } from "./MarkdownLink";
import { deepSeekCitationBadges } from "./deepSeekCitationBadges";
const markdownComponents = { a: MarkdownLink };
type Recovery = {
  image?: string;
  disabled: boolean;
  open: () => void;
  check?: () => void;
  restore?: () => void;
};
function PageRecovery({
  image,
  disabled,
  open,
  check,
  restore,
  provider,
  uncertain,
}: Recovery & { provider: Provider; uncertain: boolean }) {
  const t = useTranslation();
  const preview = useRef<HTMLDialogElement>(null);
  const openButton = (
    <button className="footer-login" disabled={disabled} onClick={open}>
      <ExternalLink size={12} />
      {uncertain
        ? t("打开{provider}网页核对").replace(
            "{provider}",
            t(providerNames[provider]),
          )
        : t("打开网页处理")}
    </button>
  );
  if (!check)
    return (
      <div className="delivery-actions">
        {openButton}
        {restore && (
          <button
            className="footer-login"
            disabled={disabled}
            onClick={restore}
          >
            {t("放回输入框")}
          </button>
        )}
      </div>
    );
  const src = image && "data:image/jpeg;base64," + image;
  return (
    <div className="page-recovery">
      {src && (
        <>
          <button
            className="page-thumbnail"
            onClick={() => preview.current?.showModal()}
            title={t("查看网页截图")}
          >
            <img src={src} alt={t("查看网页截图")} />
          </button>
          <dialog
            ref={preview}
            aria-label={t("查看网页截图")}
            onClick={() => preview.current?.close()}
          >
            <img src={src} alt={t("查看网页截图")} />
            <button aria-label={t("关闭")}>
              <X size={16} />
            </button>
          </dialog>
        </>
      )}
      <div>
        <p>
          {uncertain
            ? t(
                "请在官网处理验证并核对记录，再回来重新检查。检查不会重发消息。",
              )
            : t("请在网页中处理弹窗或验证，回来重新检查后再发送。")}
        </p>
        {openButton}
        <button className="footer-login" disabled={disabled} onClick={check}>
          {t("重新检查")}
        </button>
      </div>
    </div>
  );
}
const MessageCard = memo(function MessageCard({
  message: m,
  recovery,
  onSource,
  provider,
  reasoningOpen,
  onReasoningToggle,
}: {
  message: Message;
  recovery?: Recovery;
  onSource?: (id: string) => void;
  provider: Provider;
  reasoningOpen: boolean;
  onReasoningToggle: (id: string, open: boolean) => void;
}) {
  const language = useContext(LanguageContext);
  const t = useTranslation();
  const [copyState, setCopyState] = useState<
    "idle" | "copying" | "copied" | "error"
  >("idle");
  const copyTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(copyTimer.current), []);
  const card = useRef<HTMLElement>(null);
  const hasAnswer = /\S/.test(m.content);
  const keepThinkingHeight =
    m.role === "assistant" &&
    reasoningOpen &&
    busy(m.status) &&
    Boolean(m.reasoning || m.reasoningTitle);
  useLayoutEffect(() => {
    const element = card.current;
    if (!element) return;
    if (!keepThinkingHeight) {
      const reserved = element.style.minHeight;
      if (!reserved) return;
      const animation =
        reasoningOpen &&
        !window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? element.animate([{ minHeight: reserved }, { minHeight: "0px" }], {
              duration: 180,
              easing: "ease-out",
            })
          : undefined;
      element.style.removeProperty("min-height");
      return () => animation?.cancel();
    }
    let width = element.offsetWidth;
    let reservedHeight = 0;
    const reserve = () => {
      const currentWidth = element.offsetWidth;
      if (currentWidth !== width) {
        width = currentWidth;
        reservedHeight = 0;
        element.style.removeProperty("min-height");
      }
      const height = Math.ceil(element.getBoundingClientRect().height);
      if (height <= reservedHeight) return;
      // A completed link or list marker can compact the live Markdown. Keep
      // that space at the end of the card so scrolling doesn't clamp upward.
      reservedHeight = height;
      element.style.minHeight = `${height}px`;
    };
    reserve();
    const observer = new ResizeObserver(reserve);
    observer.observe(element);
    return () => observer.disconnect();
  }, [keepThinkingHeight, m.id, reasoningOpen]);
  const time = messageTime(m.createdAt);
  const label = t(copyLabel(m));
  async function copy() {
    clearTimeout(copyTimer.current);
    setCopyState("copying");
    try {
      await copyMessage(m);
      setCopyState("copied");
    } catch {
      setCopyState("error");
    }
    copyTimer.current = setTimeout(() => setCopyState("idle"), 1800);
  }
  return (
    <article
      ref={card}
      className={`message ${m.role}`}
      data-message-id={m.id}
      tabIndex={0}
      aria-label={
        m.role === "user"
          ? t("你的消息")
          : t("{provider}的回复").replace(
              "{provider}",
              t(providerNames[provider]),
            )
      }
    >
      {m.role === "assistant" && (
        <div className="message-role">
          <ProviderLogo provider={provider} size={18} />
          {t(providerNames[provider])}
          {busy(m.status) && (m.content || m.reasoning || m.reasoningTitle) && (
            <LoadingIndicator size={12} label={t("正在生成")} />
          )}
        </div>
      )}
      <div className={m.role === "user" ? "message-bubble" : undefined}>
        {m.attachments?.map((a) => (
          <AttachmentImage key={a.id} attachment={a} />
        ))}
        {(m.reasoning || m.reasoningTitle) && (
          <details
            key={hasAnswer ? "answer" : "thinking"}
            className="reasoning"
            open={reasoningOpen}
            onToggle={(event) => {
              if (event.currentTarget.open !== reasoningOpen)
                onReasoningToggle(m.id, event.currentTarget.open);
            }}
          >
            <summary>
              {m.reasoningTitle ||
                (busy(m.status) && !hasAnswer ? t("正在思考…") : t("思考过程"))}
            </summary>
            <Markdown
              components={markdownComponents}
              remarkPlugins={[remarkGfm, remarkMath]}
              rehypePlugins={[rehypeKatex]}
              skipHtml
            >
              {m.reasoning}
            </Markdown>
          </details>
        )}
        {m.handoff ? (
          <div
            className="handoff-card"
            data-arriving={m.delivery === "pending" || undefined}
          >
            <details>
              <summary>
                <ProviderLogo provider={m.handoff.source} size={15} />
                {t(providerNames[m.handoff.source])}
                <span>→</span>
                <ProviderLogo provider={provider} size={15} />
                {t(providerNames[provider])}
                <span>{t("交接摘要")}</span>
              </summary>
              <div className="markdown">
                <Markdown
                  remarkPlugins={[remarkGfm]}
                  components={{ ...markdownComponents, img: () => null }}
                  skipHtml
                >
                  {m.handoff.summary}
                </Markdown>
              </div>
            </details>
            <div>
              <span>
                {m.handoff.instruction || t(intents[m.handoff.intent])}
              </span>
              <button onClick={() => onSource?.(m.handoff!.sourceId)}>
                {t("查看原对话")}
              </button>
            </div>
          </div>
        ) : (
          <div className="markdown">
            <Markdown
              components={markdownComponents}
              remarkPlugins={[remarkGfm, remarkMath]}
              rehypePlugins={
                m.role === "assistant" && provider === "deepseek"
                  ? [rehypeKatex, deepSeekCitationBadges]
                  : [rehypeKatex]
              }
              skipHtml
            >
              {m.content}
            </Markdown>
            {!m.content &&
              !m.reasoning &&
              !m.reasoningTitle &&
              busy(m.status) && (
                <div className="response-loading">
                  <LoadingIndicator size={24} label={t("等待回复")} />
                </div>
              )}
          </div>
        )}
        {m.detail && (
          <p
            className={`message-note ${m.status === "uncertain" ? "warning" : ""}`}
          >
            {provider === "qianwen" &&
            m.status === "uncertain" &&
            !hasAnswer &&
            !m.reasoning &&
            m.detail.startsWith("回复接收未能完成，已保留部分内容")
              ? t("未收到千问回复，请核对官网记录。消息未自动重发。")
              : m.status === "uncertain" &&
                  /Execution context was destroyed|Cannot find context with (?:specified id|id \d+)/i.test(
                    m.detail,
                  )
                ? t(
                    "网页跳转后未能确认回复。请查看官网对话记录，应用没有重复发送。",
                  )
                : /locator\.click: Timeout/.test(m.detail)
                  ? t("官网发送入口未就绪，先前这次发送未能完成。")
                  : localDetail(m.detail, language)}
          </p>
        )}
        {recovery && (
          <PageRecovery
            {...recovery}
            provider={provider}
            uncertain={m.status === "uncertain"}
          />
        )}
      </div>
      <div className="message-footer">
        {m.role === "user" && m.delivery && m.delivery !== "sent" && (
          <small className={`delivery-status ${m.delivery}`}>
            {m.delivery === "pending" ? (
              <>
                <LoadingIndicator size={12} />
                {t("发送中")}
              </>
            ) : m.delivery === "not_sent" ? (
              t("未发送")
            ) : (
              t("待确认")
            )}
          </small>
        )}
        <div className="message-tools">
          <time
            dateTime={
              time === "--:--"
                ? undefined
                : new Date(m.createdAt!).toISOString()
            }
            title={
              time === "--:--"
                ? t("该历史消息未记录时间")
                : t("消息时间") + " " + time
            }
          >
            {time}
          </time>
          <button
            className={`message-copy ${copyState}`}
            onClick={copy}
            disabled={
              copyState === "copying" ||
              !(m.content || m.reasoning || m.attachments?.length)
            }
            aria-label={
              copyState === "copied"
                ? t("已复制")
                : copyState === "error"
                  ? t("复制失败，点击重试")
                  : label
            }
            title={
              copyState === "copied"
                ? t("已复制")
                : copyState === "error"
                  ? t("复制失败，点击重试")
                  : label
            }
          >
            {copyState === "copied" ? <Check size={13} /> : <Copy size={13} />}
          </button>
          <span className="sr-only" aria-live="polite">
            {copyState === "copied"
              ? t("已复制到剪贴板")
              : copyState === "error"
                ? t("复制失败，请重试")
                : ""}
          </span>
        </div>
      </div>
    </article>
  );
});

export default MessageCard;
