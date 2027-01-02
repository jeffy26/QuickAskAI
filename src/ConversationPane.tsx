import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type UIEvent,
} from "react";
import { Virtuoso } from "react-virtuoso";
import { ArrowDown } from "lucide-react";
import { busy, type Message, type Provider } from "./types";
import { useTranslation } from "./i18n";
const MessageCard = lazy(() => import("./MessageCard"));
type CardProps = ComponentProps<typeof MessageCard>;

function ConversationMessage(props: CardProps) {
  const t = useTranslation();
  return (
    <div className="message-row">
      <Suspense
        fallback={<div className="message-note">{t("正在准备阅读视图…")}</div>}
      >
        <MessageCard {...props} />
      </Suspense>
    </div>
  );
}

function LatestReply({ context }: { context: CardProps | null }) {
  const slot = useRef<HTMLDivElement>(null);
  const message = context?.message;
  const phase =
    message && busy(message.status)
      ? /\S/.test(message.content)
        ? "answer"
        : "thinking"
      : "idle";
  const open = context?.reasoningOpen;
  useLayoutEffect(() => {
    const outer = slot.current;
    const row = outer?.firstElementChild;
    if (!outer || !(row instanceof HTMLElement)) return;
    const previous = parseFloat(outer.style.minHeight);
    if (phase === "idle") {
      // Read before dropping the floor, or the layout read itself can clamp
      // scrollTop before the release animation starts.
      const height = row.getBoundingClientRect().height;
      outer.style.removeProperty("min-height");
      if (
        previous > height + 1 &&
        !window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ) {
        const animation = outer.animate(
          [{ minHeight: previous + "px" }, { minHeight: height + "px" }],
          { duration: 180, easing: "ease-out" },
        );
        return () => animation.cancel();
      }
      return;
    }
    outer.style.removeProperty("min-height");
    // Closing a link, list or table can shorten the Markdown in a single
    // frame. Measure the natural row separately so the scroll extent never
    // contracts during a phase. Start fresh on collapse or manual toggles.
    let width = 0;
    let peak = 0;
    const measure = () => {
      if (row.querySelector(".reasoning[data-folding]")) return;
      const rect = row.getBoundingClientRect();
      if (!rect.width) return;
      if (rect.width !== width) {
        width = rect.width;
        peak = 0;
      }
      if (rect.height <= peak) return;
      peak = rect.height;
      outer.style.minHeight = peak + "px";
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, [message?.id, phase, open]);
  return (
    context && (
      <div ref={slot} className="latest-reply" key={context.message.id}>
        <ConversationMessage {...context} />
      </div>
    )
  );
}

const components = { Footer: LatestReply };

export const ConversationPane = memo(function ConversationPane({
  messages,
  recovery,
  onSource,
  provider,
  restoreIndex,
  collapseThroughMessageId,
  onRangeChange,
}: {
  messages: Message[];
  recovery?: CardProps["recovery"];
  onSource?: CardProps["onSource"];
  provider: Provider;
  restoreIndex?: number;
  collapseThroughMessageId?: string;
  onRangeChange: (index: number) => void;
}) {
  const t = useTranslation();
  const lastUserId = messages.findLast(
    (message) => message.role === "user",
  )?.id;
  const lastUserIndex = messages.findLastIndex(
    (message) => message.role === "user",
  );
  const lastAssistantId = messages.findLast(
    (message) => message.role === "assistant",
  )?.id;
  const last = messages.at(-1);
  // Virtuoso compensates for resizing rows during upward scrolling. Keep the
  // growing reply in the measured footer, where it cannot move earlier text.
  const latestReply = last?.role === "assistant" ? last : null;
  const thinkingId =
    latestReply && !/\S/.test(latestReply.content) ? latestReply.id : undefined;
  const history = useMemo(
    () => (latestReply ? messages.slice(0, -1) : messages),
    [latestReply, messages],
  );
  const collapseIndex = messages.findIndex(
    (message) => message.id === collapseThroughMessageId,
  );
  const reasoningKey = `${lastUserId || ""}:${collapseThroughMessageId || ""}`;
  const [reasoning, setReasoning] = useState<{
    key: string;
    open: Record<string, { thinking: boolean; open: boolean }>;
  }>({ key: reasoningKey, open: {} });
  const scroller = useRef<HTMLElement | null>(null);
  // Pinning is a user intent, not the transient "at bottom" result while a token grows the DOM.
  const pinned = useRef(restoreIndex === undefined);
  const [showBottom, setShowBottom] = useState(restoreIndex !== undefined);
  const scheduled = useRef<number | null>(null);
  const previousFrame = useRef<number | null>(null);
  const lastScrollTop = useRef(0);
  const touchStartY = useRef<number | null>(null);
  const reducedMotion = useRef(false);
  const previousUserId = useRef(lastUserId);
  const cancelFollow = useCallback(() => {
    if (scheduled.current !== null) cancelAnimationFrame(scheduled.current);
    scheduled.current = null;
    previousFrame.current = null;
  }, []);
  const pauseFollow = useCallback(() => {
    const el = scroller.current;
    if (!pinned.current || !el || el.scrollHeight <= el.clientHeight) return;
    lastScrollTop.current = el.scrollTop;
    pinned.current = false;
    cancelFollow();
    setShowBottom(true);
  }, [cancelFollow]);
  const toggleReasoning = useCallback(
    (id: string, open: boolean) => {
      setReasoning((previous) => ({
        key: reasoningKey,
        open: {
          ...(previous.key === reasoningKey ? previous.open : {}),
          [id]: { thinking: id === thinkingId, open },
        },
      }));
    },
    [reasoningKey, thinkingId],
  );
  const followFrame = useCallback(function followFrame(now: number) {
    scheduled.current = null;
    const el = scroller.current;
    if (!pinned.current || !el) return;
    const bottom = el.scrollHeight - el.clientHeight;
    const remaining = bottom - el.scrollTop;
    if (reducedMotion.current || remaining <= 2) {
      if (remaining > 0) el.scrollTop = bottom;
      previousFrame.current = null;
      return;
    }
    // Retarget one animation as the reply grows, without restarting it on each token.
    const elapsed =
      previousFrame.current === null
        ? 16
        : Math.min(now - previousFrame.current, 34);
    previousFrame.current = now;
    // A slow Markdown render can batch several chunks into one frame.
    // Limit normal tracking to about one paragraph per paint, but still
    // catch up proportionally when reopening a long chat or jumping to end.
    const limit = Math.max(36, remaining * 0.16);
    // A 1px-per-frame tail stalls on low-refresh displays. Use elapsed
    // time for the final few pixels too, clamped to the real bottom below.
    const step = Math.min(
      limit,
      Math.max(1, elapsed / 10, remaining * (1 - Math.exp(-elapsed / 54))),
    );
    el.scrollTop = Math.min(bottom, el.scrollTop + step);
    scheduled.current = requestAnimationFrame(followFrame);
  }, []);
  const scheduleFollow = useCallback(() => {
    if (pinned.current && scroller.current && scheduled.current === null)
      scheduled.current = requestAnimationFrame(followFrame);
  }, [followFrame]);
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => {
      reducedMotion.current = media.matches;
    };
    update();
    media.addEventListener("change", update);
    return () => {
      media.removeEventListener("change", update);
      cancelFollow();
    };
  }, [cancelFollow]);
  const resumeFollow = useCallback(() => {
    pinned.current = true;
    setShowBottom(false);
    scheduleFollow();
  }, [scheduleFollow]);
  useLayoutEffect(() => {
    if (previousUserId.current !== lastUserId) {
      previousUserId.current = lastUserId;
      resumeFollow();
    }
    scheduleFollow();
  }, [
    messages,
    lastUserId,
    collapseThroughMessageId,
    resumeFollow,
    scheduleFollow,
  ]);
  const viewportObserver = useRef<ResizeObserver | null>(null);
  const bindScroller = useCallback(
    (element: HTMLElement | Window | null) => {
      viewportObserver.current?.disconnect();
      scroller.current = element instanceof HTMLElement ? element : null;
      if (scroller.current) {
        lastScrollTop.current = scroller.current.scrollTop;
        viewportObserver.current = new ResizeObserver(scheduleFollow);
        viewportObserver.current.observe(scroller.current);
        scheduleFollow();
      } else {
        viewportObserver.current = null;
        cancelFollow();
      }
    },
    [cancelFollow, scheduleFollow],
  );
  function trackScroll(event: UIEvent<HTMLDivElement>) {
    const el = scroller.current;
    // Geometry changes can also reposition the viewport. Only explicit user
    // input pauses follow; keep observing scroll to detect a manual return.
    if (pinned.current || !el || event.target !== el) return;
    const movedDown = el.scrollTop > lastScrollTop.current;
    const gap = el.scrollHeight - el.clientHeight - el.scrollTop;
    lastScrollTop.current = el.scrollTop;
    if (movedDown && gap <= 2) resumeFollow();
  }
  function cardFor(index: number, message: Message): CardProps {
    // A toggle applies only to its phase. Collapse on the first answer text,
    // then respect a manual reopen throughout the remaining stream.
    const thinking = message.id === thinkingId;
    const manual =
      reasoning.key === reasoningKey ? reasoning.open[message.id] : undefined;
    return {
      message,
      recovery: message === latestReply ? recovery : undefined,
      onSource: message.handoff ? onSource : undefined,
      provider,
      reasoningOpen:
        manual?.thinking === thinking
          ? manual.open
          : thinking && index > collapseIndex && index > lastUserIndex,
      onReasoningToggle: toggleReasoning,
    };
  }
  return (
    <div
      className="message-scroll"
      onScrollCapture={trackScroll}
      onClickCapture={(event) => {
        if (!(event.target instanceof Element)) return;
        const summary = event.target.closest(".reasoning summary");
        const messageId =
          summary?.closest<HTMLElement>("[data-message-id]")?.dataset.messageId;
        if (messageId && messageId !== lastAssistantId) pauseFollow();
      }}
      onWheelCapture={(e) => {
        if (e.target instanceof Element && e.target.closest(".thought-preview"))
          return;
        if (e.deltaY < 0) pauseFollow();
        else if (e.deltaY > 0 && !pinned.current) {
          const el = scroller.current;
          if (el && el.scrollHeight - el.clientHeight - el.scrollTop <= 2)
            resumeFollow();
        }
      }}
      onTouchStartCapture={(e) => {
        touchStartY.current =
          e.touches.length === 1 ? e.touches[0].clientY : null;
      }}
      onTouchMoveCapture={(e) => {
        if (
          touchStartY.current !== null &&
          e.touches.length === 1 &&
          e.touches[0].clientY > touchStartY.current + 4
        )
          pauseFollow();
      }}
      onPointerDownCapture={(e) => {
        const el = scroller.current;
        if (el && e.pointerType !== "touch") {
          const gutter = el.offsetWidth - el.clientWidth;
          if (
            gutter > 0 &&
            e.clientX >= el.getBoundingClientRect().right - gutter
          )
            pauseFollow();
        }
      }}
      onKeyDownCapture={(e) => {
        if (["ArrowUp", "PageUp", "Home"].includes(e.key)) pauseFollow();
      }}
    >
      <Virtuoso
        scrollerRef={bindScroller}
        data={history}
        components={components}
        context={latestReply ? cardFor(messages.length - 1, latestReply) : null}
        initialTopMostItemIndex={{
          index: restoreIndex ?? "LAST",
          align: restoreIndex === undefined ? "end" : "start",
        }}
        totalListHeightChanged={scheduleFollow}
        rangeChanged={(range) => onRangeChange(range.startIndex)}
        computeItemKey={(_, message) => message.id}
        itemContent={(index, message) => (
          <ConversationMessage {...cardFor(index, message)} />
        )}
      />
      {showBottom && (
        <button className="bottom-button" onClick={resumeFollow}>
          <ArrowDown size={13} />
          {t("回到底部")}
        </button>
      )}
    </div>
  );
});
