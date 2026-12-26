import { join } from "node:path";
import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import {
  hiddenPagePreview,
  launchManagedBrowser,
  setBrowserVisibility,
} from "./browser.mjs";
import { resolveBrowser } from "./browser-discovery.mjs";
import {
  checkEditor,
  clearPromotions,
  dialogSelector,
} from "./page-recovery.mjs";

export const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// A locator timeout can be an overlay or a changed site. Only explicit
// transport failures should be labelled as a network problem.
export function connectionFailure(error) {
  if (error.code === "LOGIN_REQUIRED") return "needs_login";
  if (error.code === "NETWORK_UNAVAILABLE") return "network_error";
  if (
    /net::ERR_(?:INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|CONNECTION_|NETWORK_|ADDRESS_|PROXY_|TUNNEL_|TIMED_OUT|DNS_|SSL_|CERT_)|(?:page\.(?:goto|reload):|Navigation).*Timeout|\b(?:ENOTFOUND|ECONNRESET|ETIMEDOUT)\b/i.test(
      error.message,
    )
  )
    return "network_error";
  if (
    /Timeout|未就绪|未准备|遮挡|弹窗|验证|模式|未接受|入口|页面|网页|未找到|官网控件/i.test(
      error.message,
    )
  )
    return "page_error";
  return "offline";
}
// Only retry read-only observations invalidated by document navigation.
// Closed windows, service restrictions and other protocol errors remain fatal.
export function isNavigationContextError(error) {
  return /Execution context was destroyed|Cannot find context with (?:specified id|id \d+)/i.test(
    error?.message || "",
  );
}
export function restrictionFromText(text = "") {
  const match = text.match(
    /(?:你的|您的|该)?(?:账号|帐号|账户)已被(?:禁言|封禁|限制)[^\n]{0,120}|(?:操作|请求|访问)(?:过于|太)?频繁[^\n]{0,80}|请求次数(?:已)?(?:达到|超过)[^\n]{0,80}|请完成(?:安全|人机|滑块)验证[^\n]{0,80}/,
  );
  return match?.[0] || null;
}
export class WebProvider {
  constructor(dir, emit, { name, origin, profile, input, keepWindow = false }) {
    Object.assign(this, {
      dir,
      emit,
      name,
      origin,
      profile,
      input,
      keepWindow,
    });
    this.settings = {};
    this.context = null;
    this.page = null;
    this.visible = false;
    this.closing = null;
    this.pageStates = new WeakMap();
    this.loginBusy = false;
    this.blocked = null;
    this.restrictionFile = join(dir, "restriction.json");
  }
  async configure(settings) {
    if (this.context && settings.browserPath !== this.settings.browserPath)
      await this.close();
    this.settings = settings;
    try {
      this.blocked = JSON.parse(
        await readFile(this.restrictionFile, "utf8"),
      ).detail;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  assertAvailable() {
    if (this.blocked)
      throw new Error(
        `${this.name}已暂停请求：${this.blocked}。请先在官网确认恢复，再点击右下角的重新检查。`,
      );
    if (this.loginBusy) throw new Error("请先完成登录。");
  }
  async block(detail) {
    this.blocked = detail;
    await mkdir(this.dir, { recursive: true });
    await writeFile(
      this.restrictionFile,
      JSON.stringify({ detail, detectedAt: Date.now() }),
    );
    this.emit({
      kind: "connection",
      status: "restricted",
      detail: `${this.name}：${detail}，已暂停后续请求。`,
    });
    throw new Error(`${this.name}：${detail}，未自动重试。`);
  }
  async inspectRestriction() {
    // Exact service-notice phrases only, rather than generic words such as "封号"
    // that can legitimately appear in a user's question or model response.
    const notices = await this.page.evaluate(() => {
      if (!document.body) return "";
      const walker = document.createTreeWalker(
        document.body,
        NodeFilter.SHOW_TEXT,
      );
      const texts = [];
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (
          node.parentElement?.closest(
            'script,style,textarea,[contenteditable],.ds-markdown,.qk-markdown,.flow-markdown-body,.md-box-root,[data-testid="message_text_content"],[data-testid="attachment_file_item"],[data-testid="message_nested_content_file_name"],[data-message-id],[data-message-author-role],article',
          )
        )
          continue;
        if (node.parentElement?.checkVisibility() && node.textContent?.trim())
          texts.push(node.textContent);
      }
      return texts.join("\n");
    });
    const detail = restrictionFromText(notices);
    if (detail) await this.block(detail);
  }
  async clearRestriction() {
    this.blocked = null;
    await rm(this.restrictionFile, { force: true });
  }
  async createContext(visible, initialUrl) {
    let browser;
    try {
      browser = resolveBrowser(this.settings.browserPath);
    } catch (error) {
      if (!visible)
        this.emit({
          kind: "connection",
          status: "offline",
          detail: error.message,
        });
      throw error;
    }
    const legacyBrowser = process.platform === "win32" ? "Edge" : "Chrome";
    // Keep the old profile available for the original browser.
    const profile =
      browser.name && browser.name !== legacyBrowser
        ? this.profile + "-" + browser.name.toLowerCase()
        : this.profile;
    return launchManagedBrowser(profile, browser.path, visible, initialUrl, {
      keepWindow: this.keepWindow,
    });
  }
  pageState(page = this.page) {
    let state = this.pageStates.get(page);
    if (!state) {
      state = { epoch: 0 };
      this.pageStates.set(page, state);
      page.on("framenavigated", (frame) => {
        if (frame === page.mainFrame()) state.epoch++;
      });
    }
    return state;
  }
  async open(
    visible = false,
    initialUrl = "about:blank",
    { requireHidden = false } = {},
  ) {
    // The idle timer can fire just before a resume. Don't reattach to a
    // browser that is still flushing this profile and about to disconnect.
    if (this.closing) await this.closing;
    // A completed handoff may still be cleaning up this provider's tab.
    // Do not let it navigate away from a subsequent send or manual login.
    if (this.handoffCleanup) {
      await this.handoffCleanup;
      this.handoffCleanup = null;
    }
    if (this.context && this.context.browser()?.isConnected() === false) {
      this.context = null;
      this.page = null;
    }
    if (this.context && !this.context.setVisible && this.visible !== visible)
      await this.close();
    if (!this.context) {
      if (!visible) this.emit({ kind: "connection", status: "connecting" });
      const context = await this.createContext(visible, initialUrl);
      this.context = context;
      this.visible = visible;
      context.on("close", () => {
        if (this.context === context) {
          this.context = null;
          this.page = null;
        }
      });
    }
    const recovered = !this.page || this.page.isClosed();
    if (recovered) {
      const pages = this.context.pages();
      this.page =
        pages.find((p) => this.isProviderPage(p.url())) ||
        pages.find((p) => p.url() === "about:blank");
      if (!this.page && initialUrl !== "about:blank") {
        this.page = await this.context
          .waitForEvent("page", { timeout: 1500 })
          .catch(() => null);
      }
      // Opening an extra native tab can raise the entire hidden browser.
      if (requireHidden && !this.page)
        throw Error("后台网页尚未就绪，请重新检查连接后再交接。");
      this.page ||= await this.context.newPage();
    }
    this.page.setDefaultTimeout(15000);
    // A closed last tab may leave an Edge process but no native window. Recover
    // the page first, then apply visibility to the window that actually exists.
    // Explicit login must also restore a manually minimized/hidden window;
    // managedVisible only records our last command, not the user's actions.
    if (
      this.context.setVisible &&
      (visible ||
        requireHidden ||
        recovered ||
        this.context.managedVisible !== visible)
    ) {
      const applied = await setBrowserVisibility(
        this.context,
        visible,
        this.page,
      );
      if (requireHidden && !applied)
        throw Error("无法隐藏专属浏览器，已停止交接，未发送摘要。");
      if (visible && !applied)
        throw new Error("无法显示登录窗口，请再次连接；登录资料已保留。");
    }
    this.visible = visible;
  }
  isProviderPage(value) {
    try {
      return new URL(value).origin === new URL(this.origin).origin;
    } catch {
      return false;
    }
  }
  async close() {
    if (this.closing) return this.closing;
    const context = this.context;
    if (!context) return;
    this.context = null;
    this.page = null;
    this.closing = context.close().catch(() => {});
    try {
      await this.closing;
    } finally {
      this.closing = null;
    }
  }
  async loggedIn() {
    return (
      this.isProviderPage(this.page.url()) &&
      (await this.page.locator(this.input).count()) > 0 &&
      !(await this.loginPrompt().count())
    );
  }
  loginPrompt() {
    return this.page
      .locator(
        'input[type="password"], form input[autocomplete="one-time-code"]',
      )
      .filter({ visible: true });
  }
  // The initial HTML can show a guest CTA until the site's own session
  // restore finishes. Never reload, click, or discard a profile to test it.
  async loginPromptPersists(prompt = this.loginPrompt()) {
    if (!(await prompt.count())) return false;
    const deadline = Date.now() + 2000;
    do {
      await delay(150);
      if (!(await prompt.count())) break;
    } while (Date.now() < deadline);
    // A challenge may have appeared on top of a guest CTA during hydration.
    await this.inspectRestriction();
    const persistent = (await prompt.count()) > 0;
    if (!persistent)
      console.warn(`[session] ${this.name} transient login prompt cleared`);
    return persistent;
  }
  requireLogin() {
    console.error(`[session] ${this.name} login required`);
    throw Object.assign(Error(`${this.name}尚未登录，请在右下角登录。`), {
      code: "LOGIN_REQUIRED",
    });
  }
  // A cached login can expire before the next send. Re-enter only the
  // readiness check, never a file upload, editor interaction or submission.
  async readyForSend(task, progress) {
    try {
      return await this.ready(task.remoteConversationId, progress);
    } catch (error) {
      if (
        error.code !== "LOGIN_REQUIRED" ||
        !task.loginIfNeeded ||
        this.cancelled ||
        this.blocked
      )
        throw error;
      const result = await this.login(() => this.cancelled);
      if (this.cancelled) throw Error("已取消，未发送消息。");
      if (!result?.connected) throw error;
      return this.ready(task.remoteConversationId, progress);
    }
  }
  async confirmLogin() {
    // A previously loaded page may still have a working editor while offline.
    if (await this.page.evaluate(() => navigator.onLine === false))
      throw Object.assign(Error("网络异常，未发送消息。草稿已保留。"), {
        code: "NETWORK_UNAVAILABLE",
      });
    if (await this.loggedIn()) return;
    if (await this.loginPromptPersists()) this.requireLogin();
    if (await this.loggedIn()) return;
    throw Error("网页尚未就绪，无法确认登录状态，未发送消息。");
  }
  async waitForComposer() {
    const editor = this.page
      .locator(this.input)
      .filter({ visible: true })
      .first();
    const dialog = this.page.locator(dialogSelector).filter({ visible: true });
    const login = this.loginPrompt();
    await editor.or(dialog).or(login).first().waitFor({ timeout: 20000 });
    await this.inspectRestriction();
    if (await this.loginPromptPersists(login)) this.requireLogin();
    await clearPromotions(this.page);
    await editor.waitFor({ timeout: 20000 });
  }
  async ensureEditor(cancelled) {
    await clearPromotions(this.page, cancelled);
    await checkEditor(this.page, this.input);
  }
  // Temporary handoff chats override this step to fit the current composer.
  // The callback must only edit the draft, never submit it.
  async writeInput(task, write) {
    await write();
  }
  // Readiness failures and verification prompts can include a viewport
  // snapshot. It is transient UI state, never an attachment or a file on disk.
  async pageIssue(error) {
    const page = this.page;
    const status = connectionFailure(error);
    if (!this.blocked && status !== "offline")
      this.emit({ kind: "connection", status });
    if (
      status !== "page_error" ||
      !page ||
      page.isClosed() ||
      !this.isProviderPage(page.url())
    )
      return undefined;
    this.needsAttention = true;
    if (this.keepWindow && this.context?.setVisible && !this.visible) {
      const url = page.url();
      const image = await hiddenPagePreview(page).catch(() => null);
      if (page.isClosed() || page.url() !== url) return {};
      if (image && Buffer.byteLength(image, "base64") <= 1024 * 1024)
        return { image };
    }
    // Windows may suspend the first frame while hidden. Retry capture only,
    // at native scale, without reloading or replaying any page interaction.
    for (const scale of ["css", "device"]) {
      if (page.isClosed() || !this.isProviderPage(page.url())) break;
      const image = await page
        .screenshot({
          type: "jpeg",
          quality: scale === "css" ? 68 : 52,
          scale,
          timeout: scale === "css" ? 4500 : 3000,
        })
        .catch(() => null);
      if (
        image?.length &&
        image.length <= 1024 * 1024 &&
        this.isProviderPage(page.url())
      )
        return { image: image.toString("base64") };
    }
    return {};
  }
  async showPage(preferredUrl) {
    // login() hides the window as soon as authentication is confirmed.
    // Leave the current tab available until the user checks or sends again.
    const current = this.page?.url();
    const requested = this.isProviderPage(preferredUrl) ? preferredUrl : null;
    const target =
      requested || (this.isProviderPage(current) ? current : this.origin);
    await this.open(true, target);
    if (
      !this.isProviderPage(this.page.url()) ||
      (requested && this.page.url() !== requested)
    )
      await this.page.goto(target, { waitUntil: "domcontentloaded" });
    this.needsAttention = true;
    await this.page.bringToFront();
    return { opened: true };
  }
  async showLogin() {}
  async login(cancelled = () => false) {
    if (this.loginBusy) throw new Error("登录窗口已经打开。");
    this.loginBusy = true;
    let loginPage,
      revision = 0;
    const navigated = (frame) => {
      if (frame === loginPage.mainFrame()) revision++;
    };
    try {
      // Open the provider URL immediately, even before CDP has attached. An
      // unsuccessful attachment must not strand the user on about:blank.
      await this.open(true, this.origin);
      if (cancelled()) throw Error("已取消，未发送消息。");
      loginPage = this.page;
      loginPage.on("framenavigated", navigated);
      this.emit({
        kind: "connection",
        status: "login",
        detail: `请在浏览器中完成${this.name}登录。`,
      });
      try {
        if (!this.isProviderPage(this.page.url()))
          await this.page.goto(this.origin, {
            waitUntil: "domcontentloaded",
            timeout: 45000,
          });
        else
          await this.page.waitForLoadState("domcontentloaded", {
            timeout: 45000,
          });
        await this.page.bringToFront();
        await this.showLogin();
      } catch (error) {
        // Login can redirect while the initial dialog is being observed.
        // Do not replay clicks; continue observing the new document instead.
        if (!isNavigationContextError(error)) throw error;
      }
      const deadline = Date.now() + 300000;
      while (Date.now() < deadline) {
        if (cancelled()) throw Error("已取消，未发送消息。");
        if (!this.page || this.page.isClosed())
          throw new Error("登录窗口已关闭。");
        const observedRevision = revision;
        try {
          await this.inspectRestriction();
          if (await this.loggedIn()) {
            await delay(600);
            // Confirm twice in the same document; a redirect resets the
            // confirmation even if both the old and new page appear logged in.
            if (revision !== observedRevision || !(await this.loggedIn()))
              continue;
            await this.inspectRestriction();
            if (revision !== observedRevision) continue;
            await this.clearRestriction();
            this.needsAttention = false;
            // Preserve the authenticated browser session in the background.
            if (this.context.setVisible) await this.open(false);
            else await this.close();
            const warning = this.context?.visibilityWarning || undefined;
            this.emit({
              kind: "connection",
              status: "ready",
              detail: `已连接${this.name}${warning ? "；" + warning : ""}`,
            });
            return { connected: true, warning };
          }
        } catch (error) {
          if (!this.page || this.page.isClosed())
            throw new Error("登录窗口已关闭。");
          if (!isNavigationContextError(error)) throw error;
          await delay(200);
          continue;
        }
        await delay(1000);
      }
      throw Object.assign(Error("登录超时，请重新连接。"), {
        code: "LOGIN_TIMEOUT",
      });
    } catch (error) {
      if (
        !this.blocked &&
        (cancelled() || loginPage?.isClosed() || error.code === "LOGIN_TIMEOUT")
      ) {
        this.emit({ kind: "connection", status: "needs_login" });
        const message = cancelled()
          ? "已取消，未发送消息。"
          : loginPage?.isClosed()
            ? "登录窗口已关闭。"
            : error.message;
        throw Object.assign(Error(message), { code: "LOGIN_REQUIRED" });
      }
      const reason = error.message
        .replace(/\u001b\[[0-9;]*m/g, "")
        .split(/\r?\n|Call log:/)[0]
        .trim();
      console.error(`[${this.name}/login] ${reason}`);
      const detail = `无法打开${this.name}登录页面：${reason}`;
      this.emit({
        kind: "connection",
        status: this.blocked ? "restricted" : connectionFailure(error),
        detail,
      });
      throw new Error(detail);
    } finally {
      loginPage?.off("framenavigated", navigated);
      this.loginBusy = false;
    }
  }
  async check({ refresh = false } = {}) {
    try {
      return await this.checkPage(refresh);
    } catch (error) {
      const status = this.blocked ? "restricted" : connectionFailure(error);
      this.emit({ kind: "connection", status });
      if (status === "network_error") throw Error("网络异常");
      if (status === "page_error") throw Error("网页异常");
      throw error;
    }
  }
  async checkPage(refresh) {
    if (this.loginBusy) throw new Error("请先完成登录。");
    const manual =
      this.needsAttention && this.visible && this.page && !this.page.isClosed();
    if (!manual) await this.open();
    if (!this.isProviderPage(this.page.url()))
      await this.page.goto(this.origin, {
        waitUntil: "domcontentloaded",
        timeout: 15000,
      });
    // After expiry a long-lived tab may still show an obsolete avatar.
    // Keep a user's manual recovery tab intact while they work.
    else if (!manual && (this.blocked || refresh))
      await this.page.reload({ waitUntil: "domcontentloaded" });
    await this.waitForComposer();
    await this.confirmLogin();
    await checkEditor(this.page, this.input);
    if (this.blocked) await this.clearRestriction();
    this.needsAttention = false;
    if (manual) {
      if (this.context.setVisible) await this.open(false);
      else await this.close();
    }
    this.emit({ kind: "connection", status: "ready" });
    return { connected: true };
  }
}
