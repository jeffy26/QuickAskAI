import { createHash } from "node:crypto";
import { summarize } from "./handoff.mjs";
import { interactiveTurn } from "./artifact-instructions.mjs";
const idleTimeoutMs = 4 * 60 * 60 * 1000;

export class TaskRunner {
  constructor(providers, emit) {
    this.providers = providers;
    this.emit = emit;
    this.running = null;
    this.queue = [];
    this.seen = new Map();
    this.recent = new Map();
    this.idle = null;
    this.settings = {};
    this.controlBusy = false;
    this.warming = null;
  }
  provider(id) {
    const provider = this.providers[id];
    if (!provider) throw new Error("请选择有效的供应商。");
    return provider;
  }
  notify(task, event) {
    if (
      event.kind === "error" &&
      event.status === "not_sent" &&
      event.pageIssue
    )
      this.recent.delete(this.seen.get(task.requestId));
    this.emit({
      ...event,
      provider: task.provider,
      conversationId: task.conversationId,
      requestId: task.requestId,
    });
  }
  submit(task) {
    const provider = this.provider(task.provider);
    if (
      !task.requestId ||
      !task.conversationId ||
      typeof task.text !== "string"
    )
      throw new Error("无效的发送请求。");
    const fingerprint = createHash("sha256")
      .update(
        JSON.stringify([
          task.provider,
          task.conversationId,
          task.remoteConversationId,
          task.text,
          task.attachments,
          task.thinking,
        ]),
      )
      .digest("hex");
    if (this.seen.has(task.requestId)) {
      if (this.seen.get(task.requestId) !== fingerprint)
        throw new Error("请求编号已被其他消息使用。");
      return { accepted: true, duplicate: true };
    }
    if (this.controlBusy) throw new Error("请等待登录或连接检查完成。");
    provider.assertAvailable();
    if (this.queue.length >= 8)
      throw new Error("等待中的消息较多，请稍后发送。");
    if (
      this.running?.conversationId === task.conversationId ||
      this.queue.some((t) => t.conversationId === task.conversationId)
    )
      throw new Error("该对话已有消息正在处理。");
    if (Date.now() - (this.recent.get(fingerprint) || 0) < 10000)
      throw new Error("已忽略重复提交，请等待回复。");
    this.seen.set(task.requestId, fingerprint);
    this.recent.set(fingerprint, Date.now());
    if (this.seen.size > 2000) this.seen.delete(this.seen.keys().next().value);
    for (const [key, time] of this.recent)
      if (Date.now() - time > 10000) this.recent.delete(key);
    this.queue.push(task);
    this.notify(task, { kind: "queued" });
    this.pump();
    return { accepted: true };
  }
  async pump() {
    if (this.running || !this.queue.length || this.controlBusy) return;
    clearTimeout(this.idle);
    const task = (this.running = this.queue.shift());
    const provider = this.provider(task.provider);
    try {
      provider.assertAvailable();
      this.notify(task, { kind: "preparing" });
      if (this.warming) {
        this.notify(task, {
          kind: "progress",
          phase: "connecting",
          at: Date.now(),
        });
        this.awaitingWarm = task.requestId;
        try {
          await this.warming;
        } finally {
          this.awaitingWarm = null;
        }
        if (task.cancelledBeforeStart) return;
      }
      provider.needsAttention = false;
      // Only normal sends reach this queue. Temporary handoff summaries
      // use a separate provider and must remain plain Markdown.
      await provider.generate(interactiveTurn(task), (e) =>
        this.notify(task, e),
      );
    } catch (error) {
      this.notify(task, {
        kind: "error",
        status: "error",
        detail: error.message,
      });
    } finally {
      if (provider.blocked) {
        this.queue = this.queue.filter((t) => {
          if (t.provider !== task.provider) return true;
          this.notify(t, {
            kind: "error",
            status: "not_sent",
            detail: "供应商已限制访问，已取消排队，未发送。",
          });
          return false;
        });
      }
      this.running = null;
      if (this.queue.length) this.pump();
      else this.scheduleIdle();
    }
  }
  updateSettings(settings) {
    const changed = this.settings.memoryMode !== settings.memoryMode;
    this.settings = settings;
    if (changed && !this.running && !this.controlBusy && !this.warming)
      this.scheduleIdle();
  }
  scheduleIdle() {
    clearTimeout(this.idle);
    if (this.settings.memoryMode !== "ready")
      this.idle = setTimeout(() => this.close(), idleTimeoutMs).unref();
  }
  async warm(id, remoteId, thinking, loginOnly = false) {
    // A platform switch during another provider's check must not lose the
    // request. Sends and explicit controls still take priority.
    if (loginOnly && this.warming && this.warmingProvider !== id)
      await this.warming;
    if (this.running || this.controlBusy || this.warming)
      return { skipped: true };
    const provider = this.provider(id);
    if (
      provider.blocked ||
      provider.needsAttention ||
      provider.loginBusy ||
      typeof provider.ready !== "function"
    )
      return { skipped: true };
    clearTimeout(this.idle);
    const warming = Promise.resolve()
      .then(async () => {
        if (loginOnly) {
          await provider.check({ refresh: true });
          return;
        }
        await provider.ready(remoteId);
        if (typeof thinking === "boolean" && provider.setThinking)
          await provider.setThinking(thinking);
      })
      .then(
        () => ({ warmed: true }),
        () => ({ warmed: false }),
      );
    this.warming = warming;
    this.warmingProvider = id;
    try {
      return await warming;
    } finally {
      if (this.warming === warming) {
        this.warming = null;
        this.warmingProvider = null;
      }
      if (!this.running && !this.controlBusy) this.scheduleIdle();
    }
  }
  async control(id, method) {
    if (this.running || this.controlBusy)
      throw new Error("请等待当前操作结束。");
    this.controlBusy = true;
    clearTimeout(this.idle);
    try {
      if (this.warming) await this.warming;
      return await this.provider(id)[method]();
    } finally {
      this.controlBusy = false;
      this.scheduleIdle();
      this.pump();
    }
  }
  async summarize(params) {
    const source = this.provider(params.provider);
    if (
      !params.requestId ||
      typeof params.text !== "string" ||
      !params.text.trim() ||
      typeof params.transcript !== "string" ||
      !params.transcript.length ||
      typeof params.thinking !== "boolean" ||
      this.running ||
      this.controlBusy
    )
      throw Error("请等待当前操作结束。");
    const job = { requestId: params.requestId, cancelled: false };
    this.summaryJob = job;
    this.controlBusy = true;
    clearTimeout(this.idle);
    try {
      if (this.warming) await this.warming;
      if (job.cancelled) throw Error("已取消");
      return await summarize(source, params, job, this.emit);
    } finally {
      this.summaryJob = null;
      this.controlBusy = false;
      this.scheduleIdle();
      this.pump();
    }
  }
  async cancel(requestId) {
    if (this.summaryJob && this.summaryJob.requestId === requestId) {
      this.summaryJob.cancelled = true;
      await this.summaryJob.cancel?.();
      return;
    }
    const index = this.queue.findIndex((t) => t.requestId === requestId);
    if (index >= 0) {
      this.recent.delete(this.seen.get(requestId));
      this.notify(this.queue.splice(index, 1)[0], {
        kind: "interrupted",
        detail: "已取消排队。",
      });
    } else if (this.running?.requestId === requestId) {
      if (this.awaitingWarm === requestId) {
        this.running.cancelledBeforeStart = true;
        this.recent.delete(this.seen.get(requestId));
        this.notify(this.running, {
          kind: "interrupted",
          detail: "已取消，未发送消息。",
        });
      } else {
        const provider = this.provider(this.running.provider);
        // The login page has no active answer to stop. Cancel the pending
        // send without touching any control in the user's browser.
        if (provider.loginBusy) provider.cancelled = true;
        else await provider.cancel();
      }
    }
  }
  async close() {
    clearTimeout(this.idle);
    if (this.warming) await this.warming;
    clearTimeout(this.idle);
    await Promise.all(Object.values(this.providers).map((p) => p.close()));
  }
}
