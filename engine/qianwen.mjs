import { clearPromotions } from "./page-recovery.mjs";
import { ensureFresh } from "./handoff.mjs";
import { join } from "node:path";
import { WebProvider, delay, restrictionFromText } from "./web-provider.mjs";
import { QianwenCapture } from "./qianwen-capture.mjs";
import { reconcileResponse } from "./response-snapshot.mjs";
import { generationProgress } from "./generation-progress.mjs";
import { clickSendButton, clickWebsiteControl } from "./send-button.mjs";
import {
  hasQianwenVerification,
  qianwenRoundIds,
  readQianwenRound,
} from "./qianwen-page.mjs";
import {
  prepareQianwenMessage,
  composerState,
  normalized,
} from "./qianwen-composer.mjs";
import {
  uploadQianwenImages,
  waitForQianwenImages,
} from "./qianwen-attachments.mjs";
const origin = "https://www.qianwen.com";
const input = '[role="textbox"][contenteditable="true"]:visible';
const reasoningGraceMs = 600;
const verificationReason = "网页需要安全验证";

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
      keepWindow: true,
    });
    this.cancelled = false;
  }
  loginButton() {
    return this.page
      .getByText("登录", { exact: true })
      .filter({ visible: true })
      .and(
        this.page.locator(
          ":not(.qk-markdown *, .chat-round *, [contenteditable], [contenteditable] *)",
        ),
      );
  }
  loginPrompt() {
    return super.loginPrompt().or(this.loginButton());
  }
  async showLogin() {
    await this.page.locator(input).first().waitFor();
    const login = this.loginButton().and(
      this.page.locator(':not([role="dialog"] *)'),
    );
    if (await this.loginPromptPersists(login))
      await login.first().click({ timeout: 1500 });
  }
  async checkVerification() {
    if (!(await hasQianwenVerification(this.page))) return;
    this.needsAttention = true;
    if (!this.blocked) {
      console.error("[session] 千问 security verification required");
      await this.block(verificationReason);
    }
    throw Error("请先在千问网页完成安全验证。");
  }
  async inspectRestriction() {
    await this.checkVerification();
    await super.inspectRestriction();
  }
  async checkPage(refresh) {
    // A refresh could remove the verification prompt before the user sees it.
    await this.checkVerification();
    return super.checkPage(refresh);
  }
  async showPage(remoteId) {
    // A saved uncertain turn can outlive the original tab. Prefer the live
    // verification dialog, otherwise open only the saved Qianwen chat.
    const target =
      typeof remoteId === "string" &&
      /^[a-zA-Z0-9_-]+$/.test(remoteId) &&
      !(await hasQianwenVerification(this.page))
        ? `${origin}/chat/${remoteId}`
        : undefined;
    return super.showPage(target);
  }
  async ready(remoteId, phase = () => {}) {
    this.assertAvailable();
    await this.checkVerification();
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
    await this.waitForComposer();
    await this.confirmLogin();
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
    const dismissOffer = () => clearPromotions(this.page, cancelled);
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
    if (state.on === on) return control;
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
      if (current?.toggle === state.toggle && current.on === on) return control;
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
      const readiness = await this.readyForSend(task, progress.phase);
      if (this.cancelled) {
        notify({ kind: "interrupted", detail: "已取消，未发送消息。" });
        return;
      }
      await ensureFresh(this.page, task);
      progress.phase("mode");
      await this.setThinking(thinking, cancelled);
      await this.ensureEditor(cancelled);
      if (task.attachments?.length) notify({ kind: "uploading" });
      const sources = await uploadQianwenImages(this.page, task.attachments, {
        cancelled: () => this.cancelled,
        mark: progress.mark,
      });
      progress.phase("input");
      await this.writeInput(task, () =>
        prepareQianwenMessage(this.page, task.text, {
          ...readiness,
          remoteId: task.remoteConversationId,
          cancelled: () => this.cancelled,
        }),
      );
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
      if (
        !finalInput.enabled ||
        normalized(finalInput.text) !== normalized(task.text)
      )
        await prepareQianwenMessage(this.page, task.text, {
          ...readiness,
          remoteId: task.remoteConversationId,
          cancelled: () => this.cancelled,
        });
      if (this.cancelled) {
        notify({ kind: "interrupted", detail: "已取消，未发送消息。" });
        return;
      }
      // The fast path for a warm, text-only conversation must not skip
      // stabilization after upload. The site can restore an old draft or
      // change the active mode after the preview first appears.
      await this.confirmLogin();
      const mode = await this.setThinking(thinking, cancelled);
      const verifyComposer = () =>
        waitForQianwenImages(this.page, task.attachments?.length || 0, {
          cancelled,
          sources,
          timeout: 3000,
          composerReady: sources.length
            ? async () => {
                await this.checkVerification();
                const current = await composerState(this.page);
                return (
                  current.ready &&
                  current.enabled &&
                  normalized(current.text) === normalized(task.text) &&
                  (await readThinking(mode))?.on === thinking
                );
              }
            : undefined,
        });
      await verifyComposer();
      await ensureFresh(this.page, task);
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
        onBlocked: async () => {
          await clearPromotions(this.page, cancelled);
          if (sources.length) await verifyComposer();
        },
      });
      clicked = true;
      const started = Date.now(),
        deadline = started + 300000;
      let lastRead = 0,
        lastVerificationCheck = 0,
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
        // The initial POST can finish with an empty 200 while the site still
        // displays "Stop answering". The dialog may mount after that response.
        if (
          !streamReady &&
          (!capture.stream.content || capture.done) &&
          Date.now() - lastVerificationCheck >= 250
        ) {
          lastVerificationCheck = Date.now();
          await this.checkVerification();
        }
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
          publishedValue.content || publishedValue.reasoning
            ? "回复接收未能完成，已保留部分内容。官网可能已经生成，请查看官网，未自动重发。"
            : "未收到千问回复，请核对官网记录。消息未自动重发。",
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
      // A frame can also appear in the middle of an upload or input action,
      // before the response loop gets its first opportunity to observe it.
      if (!this.blocked && !this.cancelled)
        await this.checkVerification().catch(() => {});
      if (this.blocked === verificationReason) {
        const pending = submitted || clicked;
        notify({
          kind: "error",
          status: pending ? "uncertain" : "not_sent",
          detail: pending
            ? "千问要求安全验证，暂时无法确认消息是否送达。未自动重发。"
            : "千问要求安全验证，消息未发送。草稿已保留。",
          pageIssue: await this.pageIssue(Error(verificationReason)),
        });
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
        pageIssue:
          !submitted && !clicked ? await this.pageIssue(error) : undefined,
      });
    } finally {
      clearTimeout(emitTimer);
      capture?.dispose();
      await cdp?.detach().catch(() => {});
    }
  }
}
