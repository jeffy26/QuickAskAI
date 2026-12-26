import { clearPromotions } from "./page-recovery.mjs";
import { ensureFresh } from "./handoff.mjs";
import { join } from "node:path";
import {
  WebProvider,
  delay,
  isNavigationContextError,
  restrictionFromText,
} from "./web-provider.mjs";
import { DoubaoCapture } from "./doubao-capture.mjs";
import { isTemporaryDoubaoId } from "./doubao-protocol.mjs";
import { reconcileResponse } from "./response-snapshot.mjs";
import { generationProgress } from "./generation-progress.mjs";
import { clickSendButton, clickWebsiteControl } from "./send-button.mjs";
import {
  doubaoInput,
  doubaoSend,
  doubaoStop,
  doubaoComposerState,
  doubaoPageRound,
} from "./doubao-page.mjs";
import {
  uploadDoubaoImages,
  waitDoubaoAttachments,
  clearDoubaoAttachments,
} from "./doubao-attachments.mjs";
const origin = "https://www.doubao.com";
const home = origin + "/chat/";
const fresh = origin + "/chat/new-thread/create-by-msg";
export class Doubao extends WebProvider {
  constructor(dir, emit) {
    super(dir, emit, {
      name: "豆包",
      origin: home,
      profile: join(dir, "browser-profile"),
      input: doubaoInput,
      keepWindow: true,
    });
    this.cancelled = false;
  }
  async loginState() {
    return this.page.evaluate((inputSelector) => {
      const visible = (node) => node.checkVisibility();
      const loginVisible = [
        ...document.querySelectorAll('[data-testid="to_login_button"]'),
      ].some(visible);
      const accountVisible = [
        ...document.querySelectorAll(
          '[data-testid="chat_header_avatar_button"]',
        ),
      ].some(visible);
      const inputReady = [...document.querySelectorAll(inputSelector)].some(
        visible,
      );
      const dialog = [
        ...document.querySelectorAll(
          '[role="dialog"],[data-slot="dialog-content"]',
        ),
      ]
        .filter(visible)
        .find(
          (node) =>
            /登录|登入|扫码|二维码|验证码|手机号|安全验证|sign\s*in|log\s*in/i.test(
              node.textContent || "",
            ) ||
            !!node.querySelector(
              'input[type="password"],input[autocomplete="one-time-code"],[class*="login"],[class*="Login"],[data-testid*="login"]',
            ),
        );
      return {
        loginVisible,
        dialogOpen: !!dialog,
        loggedIn: inputReady && accountVisible && !loginVisible && !dialog,
      };
    }, doubaoInput);
  }
  async loggedIn() {
    return (await this.loginState()).loggedIn;
  }
  loginPrompt() {
    return super
      .loginPrompt()
      .or(this.page.locator('[data-testid="to_login_button"]:visible'))
      .or(
        this.page
          .locator('[role="dialog"]:visible')
          .filter({ hasText: /扫码登录|手机号登录/ }),
      );
  }
  async confirmLogin() {
    await this.page
      .locator(
        '[data-testid="to_login_button"],[data-testid="chat_header_avatar_button"]',
      )
      .filter({ visible: true })
      .first()
      .waitFor({ timeout: 10000 });
    await this.inspectRestriction();
    await super.confirmLogin();
  }
  async showLogin() {
    const button = this.page
      .locator('[data-testid="to_login_button"]')
      .filter({ visible: true });
    await this.page.locator(doubaoInput).first().waitFor({ timeout: 20000 });
    let state = await this.loginState();
    if (state.dialogOpen || state.loggedIn) return;
    await this.page
      .locator(
        '[data-testid="to_login_button"],[data-testid="chat_header_avatar_button"],[role="dialog"]',
      )
      .filter({ visible: true })
      .first()
      .waitFor({ timeout: 20000 });
    state = await this.loginState();
    if (state.dialogOpen || state.loggedIn) return;
    if (state.loginVisible && (await this.loginPromptPersists(button))) {
      state = await this.loginState();
      if (state.dialogOpen || state.loggedIn || !state.loginVisible) return;
      try {
        await button.click({ timeout: 1500 });
      } catch (error) {
        // The website can open its modal automatically between the state
        // check and click. Reuse it instead of clicking through the overlay.
        if (!(await this.loginState()).dialogOpen) {
          console.error(`[doubao/login] ${error.message.split(/\r?\n/)[0]}`);
          // A loading/intercepted CTA must not cancel the user's manual login.
          // Keep observing authentication while the real window stays open.
          this.emit({
            kind: "connection",
            status: "login",
            detail: "请在浏览器中手动点击登录并完成豆包登录。",
          });
        }
      }
    }
  }
  async inspectRestriction() {
    await super.inspectRestriction();
    if (
      await this.page
        .locator('iframe[src*="captcha"],[id^="captcha_container"]')
        .filter({ visible: true })
        .count()
    )
      await this.block("请完成安全验证，请在登录窗口手动处理后检查连接。");
  }
  remoteId() {
    const url = new URL(this.page.url());
    const id =
      url.origin === origin
        ? url.pathname.match(/^\/chat\/([A-Za-z0-9_-]+)\/?$/)?.[1]
        : null;
    return id &&
      !isTemporaryDoubaoId(id) &&
      !["new-thread", "create-image", "settings", "recent", "new"].includes(id)
      ? id
      : null;
  }
  async ready(remoteId, phase = () => {}) {
    this.assertAvailable();
    if (isTemporaryDoubaoId(remoteId))
      throw new Error("豆包未确认原会话编号，未发送消息。请到官网核对原对话。");
    phase("connecting");
    const target = remoteId ? `${home}${encodeURIComponent(remoteId)}` : fresh;
    await this.open(false, target);
    const pageState = this.pageState();
    const navigated =
      this.page.url().replace(/\/$/, "") !== target.replace(/\/$/, "");
    if (navigated) {
      phase("navigating");
      await this.page.goto(target, { waitUntil: "domcontentloaded" });
    }
    await this.waitForComposer();
    await this.confirmLogin();
    if (remoteId && this.remoteId() !== remoteId)
      throw new Error("豆包官网历史会话不可访问，未自动新建或发送。");
    if (!remoteId && this.remoteId())
      throw new Error("豆包新对话入口未就绪，未复用已有会话或发送消息。");
    if (remoteId)
      await this.page
        .locator(
          '[data-testid="message_text_content"],.flow-markdown-body,.md-box-root',
        )
        .first()
        .waitFor({ state: "attached", timeout: 20000 });
    this.emit({ kind: "connection", status: "ready" });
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
    const control = this.page.locator(
      '[data-testid="chat_input_action_model"]',
    );
    // The initial skeleton has the same test id, but no mode label yet.
    await control.filter({ hasText: /\S/ }).waitFor({ timeout: 15000 });
    const expected = on ? "专家" : "快速";
    // The accessible name also contains the subheading, e.g.
    // "专家 即将升级到工作模式". Only match a complete primary label.
    const menu = this.page
      .getByRole("menu")
      .filter({
        has: this.page
          .locator("[data-model-menu-scroll-list]")
          .or(this.page.getByRole("menuitem", { name: /^快速(?:\s|$)/ })),
      })
      .filter({ visible: true });
    const dismiss = () => clearPromotions(this.page, cancelled);
    const selected = async () =>
      (await control.innerText()).trim() === expected;
    try {
      await dismiss();
      if (await selected()) return;
      if (!(await menu.count()))
        await clickWebsiteControl(this.page, {
          locator: control,
          cancelled,
          onBlocked: dismiss,
          label: "豆包模式按钮",
        });
      const option = menu.getByRole("menuitem", {
        name: on ? /^专家(?:\s|$)/ : /^快速(?:\s|$)/,
      });
      await clickWebsiteControl(this.page, {
        locator: option,
        cancelled,
        onBlocked: dismiss,
        label: "豆包模式选项",
      });
      const end = Date.now() + 2500;
      while (Date.now() < end && !cancelled()) {
        if (await selected()) return;
        await delay(50);
      }
      throw Error("豆包模式尚未切换完成，未发送消息。");
    } finally {
      // A failed warmup can leave the menu holding the entire page inert.
      // Never send Escape to an unrelated modal or the editor.
      if (
        await menu
          .evaluateAll(
            (nodes) =>
              nodes.length === 1 && nodes[0].contains(document.activeElement),
          )
          .catch(() => false)
      ) {
        await this.page.keyboard.press("Escape");
        await menu.waitFor({ state: "hidden", timeout: 1000 });
      }
    }
  }
  async prepare(task, { settleMs = 300, requireEnabled = true } = {}) {
    const editor = this.page.locator(doubaoInput).filter({ visible: true });
    for (let attempt = 0; attempt < 3 && !this.cancelled; attempt++) {
      if (
        task.remoteConversationId &&
        this.remoteId() !== task.remoteConversationId
      )
        throw new Error("豆包官网会话已切换，未发送消息。");
      const current = await doubaoComposerState(this.page);
      // An empty rich editor can already contain uploaded image nodes.
      // Selecting all and deleting it would also remove those attachments.
      if (!current.ready || current.text.trim() !== task.text.trim()) {
        await editor.focus();
        await editor.press("ControlOrMeta+A");
        await editor.press("Backspace");
        if (task.text) await this.page.keyboard.insertText(task.text);
      }
      let stable = 0;
      let textAccepted = false;
      const end = Date.now() + 2500;
      while (Date.now() < end && !this.cancelled) {
        const state = await doubaoComposerState(this.page);
        const matches = state.ready && state.text.trim() === task.text.trim();
        if (textAccepted && state.ready && !matches) break;
        if (matches) textAccepted = true;
        if (
          state.ready &&
          (!requireEnabled || state.enabled) &&
          state.text.trim() === task.text.trim()
        ) {
          stable ||= Date.now();
          if (Date.now() - stable >= settleMs) return;
        } else stable = 0;
        await delay(75);
      }
    }
    if (!this.cancelled)
      throw new Error(
        "豆包输入框尚未接受内容，未发送消息。草稿已保留，请重试。",
      );
  }
  async cancel() {
    this.cancelled = true;
    this.cancelPromise = (async () => {
      if (!this.page) return false;
      const stop = this.page.locator(doubaoStop).filter({ visible: true });
      if (!(await stop.count())) return false;
      await stop.click();
      return true;
    })().catch(() => false);
    return this.cancelPromise;
  }
  async generate(task, notify) {
    const progress = generationProgress(task, notify, "doubao");
    notify = progress.notify;
    this.cancelled = false;
    let submitted = false,
      clicked = false,
      cdp,
      capture,
      seq = 0,
      lastKey = "",
      timer,
      pending,
      lastEmit = 0,
      publishedValue;
    let remoteId = task.remoteConversationId,
      pageAnswer,
      result,
      submittedPage,
      replaced = false;
    const onDocument = () => {
      replaced = true;
    };
    const snapshot = (value) => {
      if (!value) return;
      // The stream callback (and the error handler) can run before the next
      // polling iteration verifies the conversation ID.
      const streamId = capture?.stream.remoteId;
      const expected = remoteId || (this.page && this.remoteId());
      if (streamId && expected && streamId !== expected) return;
      clearTimeout(timer);
      timer = null;
      const key =
        (value.content || "") +
        "\0" +
        (value.reasoning || "") +
        "\0" +
        (value.reasoningTitle || "");
      if (key === lastKey) return;
      lastKey = key;
      lastEmit = Date.now();
      publishedValue = {
        content: value.content || "",
        reasoning: value.reasoning || "",
        reasoningTitle: value.reasoningTitle || "",
      };
      notify({
        kind: "delta",
        seq: ++seq,
        content: value.content || "",
        reasoning: value.reasoning || "",
        reasoningTitle: value.reasoningTitle || "",
      });
    };
    const verifyConversation = () => {
      const fromPage = this.remoteId(),
        fromStream = capture?.stream.remoteId;
      if (
        remoteId &&
        ((fromPage && fromPage !== remoteId) ||
          (fromStream && fromStream !== remoteId))
      )
        throw new Error(
          "豆包返回了不同的官网会话，已保留内容，请检查官网，未自动重发。",
        );
      if (fromPage && fromStream && fromPage !== fromStream)
        throw new Error(
          "豆包网页与回复的会话标识不一致，请检查官网，未自动重发。",
        );
      const id = fromPage || fromStream;
      if (id && id !== remoteId) {
        remoteId = id;
        notify({ kind: "remote", remoteConversationId: id });
      }
      return fromPage;
    };
    try {
      const readiness = await this.readyForSend(task, progress.phase);
      if (this.cancelled) {
        notify({ kind: "interrupted", detail: "已取消，未发送消息。" });
        return;
      }
      const options = { cancelled: () => this.cancelled, mark: progress.mark };
      await ensureFresh(this.page, task);
      progress.phase("mode");
      await this.setThinking(task.thinking !== false, options.cancelled);
      await this.ensureEditor(options.cancelled);
      await clearDoubaoAttachments(this.page, options.cancelled);
      progress.phase("input");
      // Finish all text replacement before uploading into the rich editor.
      await this.writeInput(task, () =>
        this.prepare(task, {
          ...readiness,
          requireEnabled: !task.attachments?.length,
        }),
      );
      if (task.attachments?.length) notify({ kind: "uploading" });
      await uploadDoubaoImages(this.page, task.attachments, options);
      const beforeKeys = await doubaoPageRound(this.page, { baseline: true });
      cdp = await this.context.newCDPSession(this.page);
      capture = new DoubaoCapture(
        cdp,
        (value) => {
          pending = value;
          if (Date.now() - lastEmit >= 32) snapshot(value);
          else if (!timer)
            timer = setTimeout(
              () => {
                timer = null;
                snapshot(pending);
              },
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
      await this.confirmLogin();
      const state = await doubaoComposerState(this.page);
      if (!state.enabled || state.text.trim() !== task.text.trim())
        await this.prepare(task, readiness);
      await waitDoubaoAttachments(this.page, task.attachments || [], {
        ...options,
        stableMs: 0,
        timeout: 3000,
      });
      if (this.cancelled) {
        notify({ kind: "interrupted", detail: "已取消，未发送消息。" });
        return;
      }
      await ensureFresh(this.page, task);
      notify({ kind: "prepared" });
      progress.phase("submitting");
      submittedPage = this.page;
      submittedPage.once("domcontentloaded", onDocument);
      capture.armed = true;
      await clickSendButton(this.page, {
        button: doubaoSend,
        input: doubaoInput,
        text: task.text,
        expectedPath: task.remoteConversationId
          ? `/chat/${encodeURIComponent(task.remoteConversationId)}`
          : undefined,
        cancelled: options.cancelled,
        onBlocked: () => clearPromotions(this.page, options.cancelled),
      });
      clicked = true;
      notify({ kind: "generating" });
      const started = Date.now(),
        end = started + 300000;
      let lastRead = 0,
        stableKey = "",
        stableSince = 0,
        networkFinishedAt = 0;
      while (Date.now() < end && !this.cancelled) {
        const pageId = verifyConversation();
        if (capture.fatal)
          throw capture.error || new Error("豆包拒绝了本次请求。");
        // When the new document takes over before the response headers,
        // only the matching, completed website round can confirm delivery.
        const responseLost =
          replaced &&
          submitted &&
          !capture.requestId &&
          capture.candidates.size === 1;
        if (
          capture.done &&
          !capture.error &&
          capture.stream.finished &&
          capture.stream.content &&
          remoteId
        ) {
          // Reconcile protocol revisions with the website's verified round.
          networkFinishedAt ||= Date.now();
          if (Date.now() - networkFinishedAt >= 800) {
            result = capture.stream;
            break;
          }
        }
        if (
          pageId &&
          Date.now() - lastRead >= 64 &&
          (capture.fallback ||
            capture.error ||
            !capture.stream.content ||
            capture.done)
        ) {
          lastRead = Date.now();
          // A new chat may replace the document during this read. Keep the
          // original network listener and deadline. Never replay the click.
          let round;
          try {
            round = await doubaoPageRound(this.page, {
              question: task.text,
              beforeKeys,
              expectedImages: task.attachments?.length || 0,
            });
          } catch (error) {
            if (!isNavigationContextError(error) || this.page.isClosed())
              throw error;
          }
          // Validate the tab again after the await, before publishing any DOM text.
          pageAnswer = verifyConversation() === pageId ? round : null;
          if (!pageAnswer?.complete) stableKey = "";
          if (capture.fatal || this.cancelled) continue;
          if (
            pageAnswer?.content ||
            pageAnswer?.reasoning ||
            pageAnswer?.reasoningTitle
          ) {
            pageAnswer = reconcileResponse(
              capture.stream,
              pageAnswer,
              publishedValue,
            );
            if (
              capture.stream.reasoning &&
              (!pageAnswer.reasoning ||
                capture.stream.reasoning.startsWith(pageAnswer.reasoning))
            )
              pageAnswer.reasoning = capture.stream.reasoning;
            // A hidden tab can render behind the network stream. Do not erase
            // an already streamed answer with a thinking-only DOM snapshot.
            if (
              !capture.stream.content ||
              capture.fallback ||
              capture.error ||
              pageAnswer.complete
            )
              snapshot(pageAnswer);
            if (
              submitted &&
              (capture.done || responseLost) &&
              pageAnswer.complete &&
              remoteId
            ) {
              const key = pageAnswer.content + "\0" + pageAnswer.reasoning;
              if (key !== stableKey) {
                stableKey = key;
                stableSince = Date.now();
              } else if (
                (!capture.error && !responseLost) ||
                Date.now() - stableSince >= 160
              ) {
                result = pageAnswer;
                break;
              }
            }
          }
        }
        if (!submitted && Date.now() - started > 10000)
          throw new Error(
            "豆包尚未确认提交，请到官网核对后再重试，未自动重发。",
          );
        if (
          (capture.done || responseLost) &&
          Date.now() - started > 20000 &&
          (!remoteId || (!pageAnswer?.content && !capture.stream.content))
        )
          throw new Error("豆包回复无法读取，请到官网查看，未自动重发。");
        await delay(32);
      }
      if (this.cancelled) {
        snapshot(pageAnswer?.content ? pageAnswer : capture.stream);
        notify({
          kind: "interrupted",
          detail: (await this.cancelPromise)
            ? "已停止官网生成，部分内容已保存。"
            : "已停止接收，请在官网确认生成状态。",
        });
        return;
      }
      if (!result?.content || !remoteId)
        throw new Error(
          "未收到豆包完整回复或官网会话标识，已保留部分内容，请核对官网，未自动重发。",
        );
      clearTimeout(timer);
      snapshot(result);
      this.lastCompletedPage = this.page;
      this.lastCompletedRemote = remoteId;
      this.lastCompletedEpoch = this.pageState().epoch;
      notify({ kind: "completed", remoteConversationId: remoteId });
    } catch (error) {
      clearTimeout(timer);
      snapshot(pageAnswer?.content ? pageAnswer : capture?.stream);
      console.error(
        `[doubao] ${error.message.split(/\r?\n/)[0].slice(0, 200)}`,
      );
      if (this.cancelled && !submitted && !clicked) {
        notify({ kind: "interrupted", detail: "已取消，未发送消息。" });
        return;
      }
      const restriction = restrictionFromText(error.message);
      if (restriction && !this.blocked)
        await this.block(restriction).catch(() => {});
      notify({
        kind: "error",
        status: submitted || clicked ? "uncertain" : "not_sent",
        pageIssue:
          !submitted && !clicked ? await this.pageIssue(error) : undefined,
        detail:
          !submitted &&
          !clicked &&
          !/未发送|登录|验证|限制|已暂停/.test(error.message)
            ? "豆包网页尚未就绪，未发送消息。请检查连接，草稿已保留。"
            : error.message,
      });
    } finally {
      clearTimeout(timer);
      submittedPage?.off("domcontentloaded", onDocument);
      capture?.dispose();
      await cdp?.detach().catch(() => {});
    }
  }
}
