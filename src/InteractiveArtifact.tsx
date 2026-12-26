import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Components } from "react-markdown";
import {
  Minimize2,
  Code2,
  Expand,
  Layers3,
  Play,
  RotateCcw,
  Square,
} from "lucide-react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { desktop } from "./bridge";
import { busy, type Message } from "./types";
import { useTranslation } from "./i18n";
import "./interactiveArtifact.css";

export const ArtifactsEnabled = createContext(false);
export const ArtifactReply = createContext<Message | null>(null);

// Only the special fence in a completed assistant answer opts into rendering.
// Markdown parsers also produce <pre> for unclosed fences while streaming.
export const ArtifactBlock: NonNullable<Components["pre"]> = ({
  node,
  ...props
}) => {
  const message = useContext(ArtifactReply);
  const enabled = useContext(ArtifactsEnabled);
  const t = useTranslation();
  const code = node?.children[0];
  const raw = code?.type === "element" ? code.children[0] : null;
  const offset = node?.position?.start.offset;
  const end = node?.position?.end.offset;
  if (
    !enabled ||
    message?.role !== "assistant" ||
    code?.type !== "element" ||
    !Array.isArray(code.properties.className) ||
    !code.properties.className.includes("language-quickask-artifact") ||
    offset === undefined ||
    end === undefined
  )
    return <pre {...props} />;
  const fence = message.content.slice(offset, end);
  if (!/^`{3}quickask-artifact[ \t]*\r?\n/.test(fence))
    return <pre {...props} />;
  if (busy(message.status))
    return (
      <div className="ia-building" role="status">
        <Layers3 size={17} />
        Interactive Artifacts <span>{t("正在生成交互作品…")}</span>
      </div>
    );
  const html = raw?.type === "text" ? raw.value.trim() : "";
  if (
    message.status !== "complete" ||
    !/\n[ \t]{0,3}`{3}[ \t]*$/.test(fence) ||
    !/^(?:<!doctype\s+html\s*>\s*)?<html(?:\s|>)/i.test(html) ||
    !/<\/html>$/i.test(html) ||
    new TextEncoder().encode(html).length > 512 * 1024
  )
    return <pre {...props} />;
  return <InteractiveArtifact html={html} />;
};

function InteractiveArtifact({ html }: { html: string }) {
  const t = useTranslation();
  const title = html.match(/<title\b[^>]*>([^<]{1,160})<\/title>/i)?.[1].trim();
  const card = useRef<HTMLElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const expandButton = useRef<HTMLButtonElement>(null);
  const [generation, setGeneration] = useState(0);
  const [source, setSource] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [immersive, setImmersive] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const live = desktop && !failed && !stopped;
  const expandLabel = t(immersive ? "退出沉浸模式" : "沉浸式放大");
  const codeLabel = t(source ? "显示作品" : "查看源码");
  const runLabel = t(stopped || failed ? "运行作品" : "重新运行");

  useLayoutEffect(() => {
    const root = card.current;
    const iframe = frame.current;
    if (!root || !iframe || !live) return;
    const timeout = window.setTimeout(() => setFailed(true), 15000);
    let raf = 0,
      height = 0;
    const applyHeight = () => {
      raf = 0;
      if (root.hasAttribute("data-immersive") || !iframe.clientHeight) return;
      // Percentage/viewport layouts should follow the adaptive CSS height.
      // Do not keep feeding the current viewport size back to itself.
      if (height <= 0) {
        // Absolutely positioned scenes can have a zero-height body.
        root.style.removeProperty("--ia-natural");
        return;
      }
      if (Math.abs(height - iframe.clientHeight) < 2) return;
      root.style.setProperty("--ia-natural", Math.max(80, height) + "px");
    };
    const receive = (event: MessageEvent) => {
      if (event.source !== iframe.contentWindow || event.origin !== "null")
        return;
      if (event.data?.type === "qa-escape") {
        setImmersive(false);
      } else if (
        event.data?.type === "qa-height" &&
        Number.isFinite(event.data.height)
      ) {
        clearTimeout(timeout);
        setReady(true);
        height = Math.min(4096, Math.round(event.data.height));
        if (!raf) raf = requestAnimationFrame(applyHeight);
      }
    };
    window.addEventListener("message", receive);
    return () => {
      clearTimeout(timeout);
      cancelAnimationFrame(raf);
      window.removeEventListener("message", receive);
      root.style.removeProperty("--ia-natural");
    };
  }, [generation, live, html]);

  // Promote the same subtree into the browser's top layer. Moving an iframe
  // through a portal or remounting it would reset its JavaScript and canvas.
  useLayoutEffect(() => {
    const root = card.current;
    const anchor = root?.parentElement;
    if (!immersive || !root || !anchor) return;
    const doc = document.documentElement;
    const button = expandButton.current;
    const scroller = root.closest<HTMLElement>("[data-virtuoso-scroller]");
    const scrollTop = scroller?.scrollTop;
    anchor.style.height = root.getBoundingClientRect().height + "px";
    doc.dataset.immersive = "true";
    root.dataset.immersive = "true";
    if (root.showPopover) {
      root.popover = "manual";
      root.showPopover();
    }
    button?.focus({ preventScroll: true });
    const close = () => setImmersive(false);
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    };
    document.addEventListener("qa-exit-immersive", close);
    window.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("qa-exit-immersive", close);
      window.removeEventListener("keydown", escape, true);
      if (root.popover) {
        if (root.matches(":popover-open")) root.hidePopover();
        root.removeAttribute("popover");
      }
      delete root.dataset.immersive;
      delete doc.dataset.immersive;
      anchor.style.removeProperty("height");
      if (scroller && scrollTop !== undefined) scroller.scrollTop = scrollTop;
      if (button?.isConnected) button.focus({ preventScroll: true });
    };
  }, [immersive]);

  function restart() {
    setGeneration((value) => value + 1);
    setReady(false);
    setSource(false);
    setStopped(false);
    setFailed(false);
  }

  return (
    <div className="ia-anchor">
      <section
        className="ia"
        ref={card}
        aria-label="Interactive Artifacts"
        role={immersive ? "dialog" : undefined}
        aria-modal={immersive || undefined}
      >
        <div
          className="ia-bar"
          onMouseDown={(event) => {
            if (
              desktop &&
              immersive &&
              event.button === 0 &&
              event.target instanceof Element &&
              !event.target.closest("button")
            ) {
              event.preventDefault();
              void getCurrentWindow().startDragging();
            }
          }}
        >
          <div className="ia-icon">
            <Layers3 size={17} />
          </div>
          <div className="ia-name">
            <strong>{title || "Interactive Artifacts"}</strong>
            <small>
              {title ? "Interactive Artifacts · " : ""}
              {t("本地运行")}
            </small>
          </div>
          <button
            title={codeLabel}
            aria-label={codeLabel}
            aria-pressed={source}
            onClick={() => setSource(!source)}
          >
            <Code2 size={16} />
          </button>
          {ready && live && (
            <button
              title={t("停止运行")}
              aria-label={t("停止运行")}
              onClick={() => setStopped(true)}
            >
              <Square size={13} />
            </button>
          )}
          {desktop && (
            <button title={runLabel} aria-label={runLabel} onClick={restart}>
              {stopped || failed ? <Play size={15} /> : <RotateCcw size={15} />}
            </button>
          )}
          {desktop && (
            <button
              className="ia-expand"
              ref={expandButton}
              disabled={!immersive && (!live || !ready)}
              aria-label={expandLabel}
              title={expandLabel}
              onClick={() => setImmersive(!immersive)}
            >
              {immersive ? <Minimize2 size={16} /> : <Expand size={16} />}
              {immersive && (
                <span>
                  {expandLabel} <kbd>Esc</kbd>
                </span>
              )}
            </button>
          )}
        </div>
        {live && (
          <div className="ia-slot" hidden={source}>
            {!ready && <span>{t("正在载入作品…")}</span>}
            <iframe
              ref={frame}
              key={generation}
              title={title || "Interactive Artifacts"}
              src={convertFileSrc("runner", "qaartifact")}
              sandbox="allow-scripts"
              allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'; fullscreen 'none'"
              referrerPolicy="no-referrer"
              onLoad={(event) =>
                event.currentTarget.contentWindow?.postMessage(
                  { type: "qa-mount", html },
                  "*",
                )
              }
              onError={() => setFailed(true)}
            />
          </div>
        )}
        {!source && (stopped || failed) && (
          <div className="ia-placeholder" role="status">
            {failed && <span>{t("作品载入失败")}</span>}
            <button onClick={restart}>
              <Play size={14} />
              {t("运行作品")}
            </button>
          </div>
        )}
        {(source || !desktop) && (
          <pre>
            <code>{html}</code>
          </pre>
        )}
      </section>
    </div>
  );
}
