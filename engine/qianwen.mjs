import { join } from "node:path";
import { WebProvider, delay, restrictionFromText } from "./web-provider.mjs";
import { QianwenCapture } from "./qianwen-capture.mjs";
import { reconcileResponse } from "./response-snapshot.mjs";
import { generationProgress } from "./generation-progress.mjs";
import { clickSendButton, clickWebsiteControl } from "./send-button.mjs";
import { qianwenRoundIds, readQianwenRound } from "./qianwen-page.mjs";
import { prepareQianwenMessage, composerState } from "./qianwen-composer.mjs";
import {
  uploadQianwenImages,
  waitForQianwenImages,
} from "./qianwen-attachments.mjs";
const origin = "https://www.qianwen.com";
const input = '[role="textbox"][contenteditable="true"]:visible';
const reasoningGraceMs = 600;

async function closeMembershipOffer(page, cancelled) {
  const offer = page.getByRole("dialog").filter({
    has: page.getByRole("heading", { name: /会员限时大优惠/ }),
    hasText: "立即体验",
  });
  const close = offer.getByRole("button", { name: "关闭", exact: true });
  if ((await close.count()) !== 1) return;
  try {
    if (
      await offer.evaluateAll(
        (nodes) => nodes.length === 1 && nodes[0].dataset.state !== "closed",
      )
    ) {
      await clickWebsiteControl(page, {
        locator: close,
        cancelled,
        label: "千问会员优惠关闭按钮",
      });
    }
    // The page restores the composer's accessibility after the exit animation.
    await offer.waitFor({ state: "hidden", timeout: 1500 });
  } catch (error) {
    if (cancelled()) throw error;
    if (await offer.count())
      throw Error("千问会员优惠弹窗仍遮挡输入区，未发送消息。内容已保留。");
  }
}

// The newer toggle keeps its label in both states. Older clients display
// the active mode as the label of a menu button.
async function readThinking(control) {
  return control.evaluateAll((buttons) => {
    if (buttons.length !== 1) return null;
    const button = buttons[0];
    const label = (
      button.getAttribute("aria-label") || button.innerText
    ).trim();
    const pressed = button.getAttribute("aria-pressed");
    if (pressed === null) return { toggle: false, on: label === "思考研究" };
    if (label !== "思考研究" || !["true", "false"].includes(pressed))
      return null;
    return { toggle: true, on: pressed === "true" };
  });
}

export class Qianwen extends WebProvider {
  constructor(dir, emit) {
    super(dir, emit, {
      name: "千问",
      origin,
      profile: join(dir, "browser-profile"),
      input,
    });
    this.cancelled = false;
  }
  async loggedIn() {
    return (
      (await this.page.locator(input).count()) > 0 &&
      (await this.page
        .getByText("登录", { exact: true })
        .filter({ visible: true })
        .count()) === 0
    );
  }
  async showLogin() {
    await this.page.locator(input).first().waitFor();
    const login = this.page
      .getByText("登录", { exact: true })
      .filter({ visible: true });
    if (await login.count()) await login.first().click();
  }
  async ready(remoteId, phase = () => {}) {
    this.assertAvailable();
    phase("connecting");
    const target = remoteId
      ? `${origin}/chat/${encodeURIComponent(remoteId)}`
      : `${origin}/`;
    await this.open(false, target);
    const pageState = this.pageState();
    const navigated = this.page.url() !== target;
    if (navigated) {
      phase("navigating");
      await this.page.goto(target, { waitUntil: "domcontentloaded" });
    }
    await this.page.locator(input).first().waitFor({ timeout: 20000 });
    await this.inspectRestriction();
    if (!(await this.loggedIn())) {
      this.emit({
        kind: "connection",
        status: "needs_login",
        detail: "请先连接千问完成登录。",
      });
      throw new Error("千问尚未登录，请在右下角登录。");
    }
    this.emit({ kind: "connection", status: "ready" });
    if (
      remoteId &&
      new URL(this.page.url()).pathname !==
        `/chat/${encodeURIComponent(remoteId)}`
    )
      throw new Error("千问官网会话不可访问，未自动新建或发送。");
    if (remoteId)
      await this.page
        .locator(".chat-round[data-chat]")
        .first()
        .waitFor({ state: "attached", timeout: 20000 });
    return {
      settleMs:
        !navigated &&
        this.lastCompletedPage === this.page &&
        this.lastCompletedRemote === remoteId &&
        this.lastCompletedEpoch === pageState.epoch
          ? 0
          : 300,
    };
  }
  async setThinking(on, cancelled = () => false) {
    const expected = on ? "思考研究" : "快速";
    const composer = this.page.locator("[data-qw-chat-input-position]").filter({
      has: this.page.locator(input),
    });
    const scope = (await composer.count()) === 1 ? composer : this.page;
    const control = scope
      .getByRole("button", {
        name: /^(快速|思考研究)$/,
      })
      .filter({ visible: true });
    const dismissOffer = () => closeMembershipOffer(this.page, cancelled);
    const deadline = Date.now() + 5000;
    let state;
    do {
      if (cancelled()) throw Error("已取消，未发送消息。");
      await dismissOffer();
      state = await readThinking(control);
      if (state) break;
      if (await this.page.getByRole("dialog").count())
        throw Error("千问有待处理的弹窗，未发送消息。请在官网确认。");
      await delay(80);
    } while (Date.now() < deadline);
    if (!state) throw Error("无法确认千问的模式，未发送消息。");
    if (state.on === on) return;
    await clickWebsiteControl(this.page, {
      locator: control,
      cancelled,
      onBlocked: dismissOffer,
      label: "千问模式按钮",
    });
    if (!state.toggle) {
      const option = this.page.getByRole("menuitemcheckbox", {
        name: on ? /思考研究/ : /快速/,
      });
      await clickWebsiteControl(this.page, {
        locator: option,
        cancelled,
        timeout: 5000,
        label: "千问模式选项",
      });
    }
    const end = Date.now() + 2500;
    while (Date.now() < end) {
      if (cancelled()) throw Error("已取消，未发送消息。");
      const current = await readThinking(control);
      if (current?.toggle === state.toggle && current.on === on) return;
      await delay(50);
    }
    throw Error(`千问未切换到「${expected}」，未发送消息。内容已保留。`);
  }
  async cancel() {
    this.cancelled = true;
    this.cancelPromise = (async () => {
      if (!this.page) return false;
      const button = this.page.getByRole("button", {
        name: /停止(生成|回答|输出)?|Stop generating/i,
      });
      if (!(await button.count())) return false;
      await button.first().click();
      return true;
    })().catch(() => false);
    return this.cancelPromise;
  }
  async generate(task, notify) {
    const progress = generationProgress(task, notify, "qianwen");
    notify = progress.notify;
    this.cancelled = false;
    const thinking = task.thinking !== false;
    const cancelled = () => this.cancelled;
    let submitted = false,
      clicked = false,
      cdp,
      capture,
      seq = 0,
      lastEmit = 0,
      pageAnswer = null,
      result = null,
      usedPage = false,
      emitTimer,
      pendingValue,
      latestReasoning = "",
      publishedValue;
    const snapshot = (value) => {
      clearTimeout(emitTimer);
      emitTimer = undefined;
      lastEmit = Date.now();
      latestReasoning = value?.reasoning || latestReasoning;
      publishedValue = {
        content:
          value?.content ||
          pageAnswer?.content ||
          capture?.stream.content ||
          "",
        reasoning: latestReasoning,
      };
      notify({
        kind: "delta",
        seq: ++seq,
        content:
          value?.content ||
          pageAnswer?.content ||
          capture?.stream.content ||
          "",
        reasoning: latestReasoning,
      });
    };
    let lastRemote = task.remoteConversationId;
    const remote = () => {
      const id =
        this.page?.url().match(/\/chat\/([^/?#]+)/)?.[1] ||
        capture?.stream.remoteId;
      if (id && id !== lastRemote) {
        lastRemote = id;
        notify({ kind: "remote", remoteConversationId: id });
      }
      return id;
    };
    try {
      const readiness = await this.ready(
        task.remoteConversationId,
        progress.phase,
      );
      if (this.cancelled) {
        notify({ kind: "interrupted", detail: "已取消，未发送消息。" });
        return;
      }
      progress.phase("mode");
      await this.setThinking(thinking, cancelled);
      if (task.attachments?.length) notify({ kind: "uploading" });
      const sources = await uploadQianwenImages(this.page, task.attachments, {
        cancelled: () => this.cancelled,
        mark: progress.mark,
      });
      progress.phase("input");
      await prepareQianwenMessage(this.page, task.text, {
        ...readiness,
        remoteId: task.remoteConversationId,
        cancelled: () => this.cancelled,
      });
      const beforeIds = await qianwenRoundIds(this.page);
      cdp = await this.context.newCDPSession(this.page);
      capture = new QianwenCapture(
        cdp,
        (value) => {
          pendingValue = value;
          if (Date.now() - lastEmit >= 32) snapshot(value);
          else if (!emitTimer)
            emitTimer = setTimeout(
              () => snapshot(pendingValue),
              32 - (Date.now() - lastEmit),
            );
        },
        (detail) => this.block(detail),
        () => {
          submitted = true;
          notify({ kind: "submitted" });
        },
      );
      await capture.start();
      await this.inspectRestriction();
      const finalInput = await composerState(this.page);
      if (!finalInput.enabled || finalInput.text.trim() !== task.text.trim())
        await prepareQianwenMessage(this.page, task.text, {
          ...readiness,
          remoteId: task.remoteConversationId,
          cancelled: () => this.cancelled,
        });
      if (this.cancelled) {
        notify({ kind: "interrupted", detail: "已取消，未发送消息。" });
        return;
      }
      // Image upload and restored drafts can change the selected mode.
      await this.setThinking(thinking, cancelled);
      await waitForQianwenImages(this.page, task.attachments?.length || 0, {
        cancelled: () => this.cancelled,
        sources,
        stableMs: 0,
        timeout: 3000,
      });
      notify({ kind: "prepared" });
      progress.phase("submitting");
      notify({ kind: "generating" });
      capture.armed = true;
      await clickSendButton(this.page, {
        button: 'button[aria-label="发送消息"]',
        input: '[role="textbox"][contenteditable="true"]',
        text: task.text,
        expectedPath: task.remoteConversationId
          ? `/chat/${encodeURIComponent(task.remoteConversationId)}`
          : undefined,
        cancelled,
        onBlocked: () => closeMembershipOffer(this.page, cancelled),
      });
      clicked = true;
      const started = Date.now(),
        deadline = started + 300000;
      let lastRead = 0,
        stableKey = "",
        stableSince = 0,
        reasoningUntil = 0,
        recoverySince = 0,
        published = "";
      while (Date.now() < deadline && !this.cancelled) {
        remote();
        if (capture.fatal)
          throw capture.error || new Error("千问拒绝了本次请求。");
        const streamReady =
          capture.done &&
          !capture.error &&
          capture.stream.finished &&
          !!capture.stream.content;
        if (streamReady) {
          const reasoning =
            capture.stream.reasoning ||
            pageAnswer?.reasoning ||
            latestReasoning;
          reasoningUntil ||= Date.now() + reasoningGraceMs;
          if (!thinking || reasoning.trim() || Date.now() >= reasoningUntil) {
            result = { content: capture.stream.content, reasoning };
            break;
          }
        }
        const needsPage =
          streamReady ||
          capture.fallback ||
          capture.error ||
          (capture.done && !capture.stream.finished) ||
          (Date.now() - started > 200 && !capture.stream.content);
        if (needsPage && Date.now() - lastRead >= 64) {
          lastRead = Date.now();
          try {
            pageAnswer = await readQianwenRound(this.page, {
              question: task.text,
              beforeIds,
              expectedSources: sources,
            });
          } catch (error) {
            if (!streamReady) throw error;
            // A missing optional page supplement must not invalidate a complete reply.
            result = capture.stream;
            break;
          }
          if (!streamReady && (pageAnswer?.content || pageAnswer?.reasoning)) {
            pageAnswer = reconcileResponse(
              capture.stream,
              pageAnswer,
              publishedValue,
            );
            const key = pageAnswer.content + "\n" + pageAnswer.reasoning;
            if (key !== published) {
              published = key;
              snapshot(pageAnswer);
            }
            if (pageAnswer.complete) {
              if (key !== stableKey) {
                stableKey = key;
                stableSince = Date.now();
              } else if (
                Date.now() - stableSince >=
                (thinking && !pageAnswer.reasoning?.trim()
                  ? reasoningGraceMs
                  : 160)
              ) {
                result = pageAnswer;
                usedPage = true;
                break;
              }
            } else {
              stableKey = "";
              stableSince = 0;
            }
          }
        }
        if (capture.done) {
          recoverySince ||= Date.now();
          if (Date.now() - recoverySince > 15000) break;
        }
        await delay(32);
      }
      const remoteConversationId = remote();
      if (this.cancelled) {
        snapshot(pageAnswer?.content ? pageAnswer : capture.stream);
        notify({
          kind: "interrupted",
          detail: (await this.cancelPromise)
            ? "已停止官网生成，部分内容已保存。"
            : "已停止接收，无法确认官网停止。",
        });
        return;
      }
      if (!result?.content || !remoteConversationId) {
        if (capture.error)
          console.error(`[qianwen/receive] ${capture.error.message}`);
        snapshot(pageAnswer?.content ? pageAnswer : capture.stream);
        throw new Error(
          "回复接收未能完成，已保留部分内容。官网可能已经生成，请查看官网，未自动重发。",
        );
      }
      if (
        task.remoteConversationId &&
        task.remoteConversationId !== remoteConversationId
      )
        throw new Error("官网会话标识发生变化，请检查官网对话。");
      snapshot(result);
      this.lastCompletedPage = this.page;
      this.lastCompletedRemote = remoteConversationId;
      this.lastCompletedEpoch = this.pageState().epoch;
      notify({
        kind: "completed",
        remoteConversationId,
        ...(usedPage ? { detail: "已从官网同步回复。" } : {}),
      });
      this.emit({ kind: "connection", status: "ready" });
    } catch (error) {
      if (this.cancelled && !submitted && !clicked) {
        notify({ kind: "interrupted", detail: "已取消，未发送消息。" });
        return;
      }
      if (!submitted && !clicked) {
        console.error(
          `[qianwen/prepare] ${error.name || "Error"}: ${error.message.split(/\r?\n/)[0]}`,
        );
      }
      const detail = restrictionFromText(error.message);
      if (detail && !this.blocked) await this.block(detail).catch(() => {});
      notify({
        kind: "error",
        detail:
          !submitted &&
          !clicked &&
          !/未发送|已暂停|登录|限制|频繁/.test(error.message)
            ? "千问官网尚未接受输入，消息未发送。内容已保留，请重试。"
            : error.message,
        status: submitted || clicked ? "uncertain" : "not_sent",
      });
    } finally {
      clearTimeout(emitTimer);
      capture?.dispose();
      await cdp?.detach().catch(() => {});
    }
  }
}
