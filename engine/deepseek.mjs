import { join } from "node:path";
import { ensureFresh } from "./handoff.mjs";
import { WebProvider } from "./web-provider.mjs";
import { CompletionStream } from "./protocol.mjs";
import { renderDeepSeekFragments } from "./deepseek-references.mjs";
import { originalQuestion } from "./artifact-instructions.mjs";
import { ChatCapture } from "./chat-capture.mjs";
const origin = "https://chat.deepseek.com";
const input = 'textarea:visible, [contenteditable="true"]:visible';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export class DeepSeek extends WebProvider {
  constructor(dir, emit) {
    super(dir, emit, {
      name: "DeepSeek",
      origin,
      profile: join(dir, "browser-profile"),
      input,
    });
    this.cancelled = false;
  }
  loginPrompt() {
    return super.loginPrompt().or(
      this.page.getByRole("button", {
        name: /^(登录|立即登录|Log in|Sign in)$/i,
      }),
    );
  }
  async ready(remoteId, notify) {
    this.assertAvailable();
    await this.open();
    const sameSession =
      remoteId &&
      new URL(this.page.url()).pathname ===
        `/a/chat/s/${encodeURIComponent(remoteId)}`;
    if (sameSession) {
      await this.inspectRestriction();
      if (await this.loggedIn()) return;
    }
    const history =
      remoteId && notify
        ? this.page
            .waitForResponse(
              (r) =>
                r.url().includes("/chat/history_messages") &&
                r.request().method() === "GET",
              { timeout: 15000 },
            )
            .then((r) => r.json())
            .catch(() => null)
        : null;
    await this.page.goto(
      remoteId ? `${origin}/a/chat/s/${encodeURIComponent(remoteId)}` : origin,
      { waitUntil: "domcontentloaded" },
    );
    await this.waitForComposer();
    await this.confirmLogin();
    if (remoteId && !this.page.url().includes(`/s/${remoteId}`))
      throw new Error("官网会话不可访问，已保留本地记录，请新建对话。");
    if (history) {
      const payload = await history;
      const data = payload?.data?.biz_data;
      if (
        payload?.code !== 0 ||
        !Array.isArray(data?.chat_messages) ||
        data?.chat_session?.id !== remoteId
      )
        throw new Error("无法核对官网会话，请检查连接后再继续，未自动发送。");
      notify({
        kind: "sync",
        messages: data.chat_messages
          .filter((m) => ["USER", "ASSISTANT"].includes(m.role))
          .map((m) => {
            const content = (m.fragments || [])
              .filter((f) => ["REQUEST", "RESPONSE"].includes(f.type))
              .map((f) => f.content || "")
              .join("");
            return {
              id: `remote-${m.message_id}`,
              remoteMessageId: String(m.message_id),
              role: m.role === "USER" ? "user" : "assistant",
              content: m.role === "USER" ? originalQuestion(content) : content,
              resolvedContent:
                m.role === "USER"
                  ? undefined
                  : renderDeepSeekFragments(m.fragments || [], true),
              reasoning: (m.fragments || [])
                .filter((f) => ["THINK", "THINKING"].includes(f.type))
                .map((f) => f.content || "")
                .join(""),
              status: m.status === "FINISHED" ? "complete" : "interrupted",
            };
          }),
      });
    }
  }
  async modes() {
    if (!this.page) return [];
    return this.page.evaluate(() =>
      [...document.querySelectorAll('button,[role="button"],.ds-button')]
        .map((e) => e.textContent?.trim())
        .filter(
          (s) =>
            s && s.length < 24 && /深度思考|DeepThink|联网搜索|Search/.test(s),
        )
        .filter((x, i, a) => a.indexOf(x) === i),
    );
  }
  async setThinking(on) {
    const controls = this.page.getByText(
      /^(深度思考(?:\s*\([^)]*\))?|DeepThink(?:\s*\([^)]*\))?)$/i,
    );
    if (!(await controls.count())) {
      if (on) throw new Error("当前网页未找到思考模式，未发送消息。");
      return;
    }
    const control = controls.first();
    const selected = await control.evaluate((el) => {
      const b =
        el.closest('button,[role="button"],[aria-pressed],.ds-button') || el;
      return (
        b.getAttribute("aria-pressed") === "true" ||
        b.getAttribute("aria-checked") === "true" ||
        /selected|active|checked/.test(b.className)
      );
    });
    if (selected !== on) {
      await control.click();
      const verified = await control.evaluate((el) => {
        const b =
          el.closest('button,[role="button"],[aria-pressed],.ds-button') || el;
        return (
          b.getAttribute("aria-pressed") === "true" ||
          b.getAttribute("aria-checked") === "true" ||
          /selected|active|checked/.test(b.className)
        );
      });
      if (verified !== on) throw new Error("无法确认官网模式，未发送消息。");
    }
  }
  async cancel() {
    this.cancelled = true;
    this.cancelPromise = (async () => {
      if (!this.page) return false;
      const labelled = this.page.getByRole("button", {
        name: /停止生成|Stop generating/i,
      });
      if (await labelled.count()) {
        await labelled.first().click();
        return true;
      }
      // Current DeepSeek stop control is an unlabeled square icon in the primary button.
      const stop = this.page
        .locator(".ds-button--primary")
        .filter({ has: this.page.locator('svg path[d^="M2 4.88"]') });
      if (await stop.count()) {
        await stop.first().click();
        return true;
      }
      return false;
    })().catch(() => false);
    return this.cancelPromise;
  }
  async generate(task, notify) {
    this.cancelled = false;
    let submitted = false;
    let cdp;
    let capture;
    let seq = 0;
    let lastEmit = 0;
    let remoteId = task.remoteConversationId;
    const remote = () => {
      const id = this.page?.url().match(/\/a\/chat\/s\/([^/?#]+)/)?.[1];
      if (id && id !== remoteId) {
        remoteId = id;
        notify({ kind: "remote", remoteConversationId: id });
      }
    };
    try {
      await this.readyForSend(task, notify);
      await ensureFresh(this.page, task);
      this.emit({ kind: "connection", status: "ready" });
      if (this.cancelled) {
        notify({ kind: "interrupted", detail: "已取消，未发送消息。" });
        return;
      }
      // Do not silently modify the service's mode unless it is explicitly requested.
      await this.ensureEditor(() => this.cancelled);
      if (task.thinking !== undefined) await this.setThinking(task.thinking);
      if (task.attachments?.length) {
        const files = this.page.locator('input[type="file"]');
        if (!(await files.count()))
          throw new Error("当前网页未提供文件上传入口。");
        await files.first().setInputFiles(task.attachments.map((a) => a.path));
        notify({ kind: "uploading" });
        await sleep(1200);
        await this.page.waitForFunction(
          () =>
            !/上传中|解析中|处理中|Uploading|Processing/.test(
              document.body.innerText,
            ),
          {},
          { timeout: 60000 },
        );
      }
      await this.writeInput(task, () =>
        this.page.locator(input).first().fill(task.text),
      );
      cdp = await this.context.newCDPSession(this.page);
      const publish = () =>
        notify({
          kind: "delta",
          seq: ++seq,
          content: capture.stream.content,
          reasoning: capture.stream.reasoning,
          remoteMessageId: capture.stream.responseMessageId,
        });
      capture = new ChatCapture(
        cdp,
        () => {
          if (Date.now() - lastEmit > 40) {
            lastEmit = Date.now();
            publish();
          }
        },
        (detail) => this.block(detail),
        () => {
          submitted = true;
        },
        {
          Stream: CompletionStream,
          name: "DeepSeek",
          matches(value) {
            const url = new URL(value);
            return (
              url.origin === origin && url.pathname.endsWith("/chat/completion")
            );
          },
        },
      );
      await capture.start();
      this.page.on(
        "response",
        (this.sessionListener = async (r) => {
          if (/chat_session\/create/.test(r.url()))
            try {
              const data = await r.json();
              const id =
                data?.data?.biz_data?.id ||
                data?.data?.biz_data?.chat_session?.id;
              if (id) {
                remoteId = id;
                notify({ kind: "remote", remoteConversationId: id });
              }
            } catch {}
        }),
      );
      notify({ kind: "generating" });
      await this.inspectRestriction();
      await this.confirmLogin();
      await this.ensureEditor(() => this.cancelled);
      if (this.cancelled) throw new Error("已取消，未发送消息。");
      await ensureFresh(this.page, task);
      if (task.freshHandoff || task.hasArtifactInstructions) {
        const actual = await this.page
          .locator(input)
          .first()
          .evaluate((node) => node.value ?? node.innerText);
        if (actual.replace(/\r\n/g, "\n") !== task.text.replace(/\r\n/g, "\n"))
          throw Error(
            task.freshHandoff
              ? "DeepSeek 未完整接收交接内容，未发送消息。"
              : "DeepSeek 未完整接收输入，未发送消息。",
          );
      }
      notify({ kind: "prepared" });
      submitted = true;
      capture.armed = true;
      await this.page.locator(input).first().press("Enter");
      const deadline = Date.now() + 300000;
      while (!capture.done && !this.cancelled && Date.now() < deadline) {
        remote();
        await sleep(80);
      }
      remote();
      publish();
      if (this.cancelled) {
        const stopped = await this.cancelPromise;
        notify({
          kind: "interrupted",
          detail: stopped
            ? "已停止官网生成，部分内容已保存。"
            : "本地已停止接收；无法确认官网停止，请打开登录窗口检查。",
        });
        return;
      }
      if (capture.error) throw capture.error;
      if (!capture.done || !capture.stream.finished)
        throw new Error("未收到完整结束标记，回复已保留，请检查官网。");
      if (!capture.stream.content)
        throw new Error("官网未返回可识别的正文，可能需要更新适配器。");
      if (!remoteId) throw new Error("未能保存官网会话标识，回复已保留。");
      notify({ kind: "completed", remoteConversationId: remoteId });
      this.emit({ kind: "connection", status: "ready" });
    } catch (err) {
      notify({
        kind: "error",
        detail: err.message,
        status: submitted ? "uncertain" : "not_sent",
        pageIssue:
          !submitted && !this.cancelled ? await this.pageIssue(err) : undefined,
      });
    } finally {
      capture?.dispose();
      if (this.sessionListener)
        this.page?.off("response", this.sessionListener);
      await cdp?.detach().catch(() => {});
    }
  }
}
