import readline from "node:readline";
import { mkdir } from "node:fs/promises";
import { Qianwen } from "./qianwen.mjs";
import { Doubao } from "./doubao.mjs";
import { TaskRunner } from "./task-runner.mjs";
import { join } from "node:path";
import { retirePackages } from "./legacy-files.mjs";
import { DeepSeek } from "./deepseek.mjs";
import { findBrowsers } from "./browser.mjs";
import { exportChat } from "./export.mjs";
const dir = process.argv[2];
if (typeof __QUICKASK_LEGACY__ !== "undefined" && process.platform === "win32") {
  void retirePackages(join(import.meta.dirname, "node_modules"), __QUICKASK_LEGACY__).catch(() => {});
}
if (!dir) throw new Error("Application data directory required");
await mkdir(dir, { recursive: true });
const write = (x) =>
  process.stdout.write(JSON.stringify({ version: 1, ...x }) + "\n");
const emit = (event) => write({ event });
const providers = {
  deepseek: new DeepSeek(dir, (e) => emit({ ...e, provider: "deepseek" })),
  qianwen: new Qianwen(join(dir, "providers", "qianwen"), (e) =>
    emit({ ...e, provider: "qianwen" }),
  ),
  doubao: new Doubao(join(dir, "providers", "doubao"), (e) =>
    emit({ ...e, provider: "doubao" }),
  ),
};
const runner = new TaskRunner(providers, emit);
let settings = {};
let initialization = Promise.resolve();
async function command(method, params = {}) {
  switch (method) {
    case "initialize":
      settings = params;
      runner.updateSettings(params);
      await Promise.all(
        Object.values(providers).map((p) => p.configure(params)),
      );
      for (const [id, p] of Object.entries(providers))
        if (p.blocked)
          emit({ kind: "connection", provider: id, status: "restricted" });
      return {
        browsers: findBrowsers(),
        capabilities: {
          deepseek: { text: true, images: true, cancel: true, resume: true },
          qianwen: { text: true, images: true, cancel: true, resume: true },
          doubao: { text: true, images: true, cancel: true, resume: true },
        },
        protocol: 1,
      };
    case "login":
    case "showPage":
    case "check":
      return runner.control(params.provider, method, params.remoteConversationId);
    case "warm":
      return runner.warm(
        params.provider,
        params.remoteConversationId,
        params.thinking,
        params.loginOnly === true,
      );
    case "send":
      return runner.submit(params);
    case "summarize":
      return runner.summarize(params);
    case "cancel":
      await runner.cancel(params.requestId);
      return {};
    case "export":
      return exportChat({
        ...params,
        browserPath: settings.browserPath,
        language: settings.language,
      });
    case "shutdown":
      runner.queue.length = 0;
      if (runner.running) await runner.cancel(runner.running.requestId);
      await runner.close();
      setTimeout(() => process.exit(0), 50);
      return {};
    default:
      throw new Error("Unknown engine method");
  }
}
readline
  .createInterface({ input: process.stdin, crlfDelay: Infinity })
  .on("line", async (line) => {
    let request;
    try {
      request = JSON.parse(line);
      if (request.version !== 1) throw new Error("Engine protocol mismatch");
      // The native host writes initialize and the first request back-to-back.
      // Load persisted restrictions before ANY following provider operation.
      let result;
      if (request.method === "initialize") {
        initialization = initialization.then(() =>
          command(request.method, request.params),
        );
        result = await initialization;
      } else {
        await initialization;
        result = await command(request.method, request.params);
      }
      write({ id: request.id, result });
    } catch (e) {
      write({ id: request?.id, error: e.message });
    }
  })
  .on("close", async () => {
    await runner.close();
    process.exit(0);
  });
process.on("uncaughtException", async () => {
  emit({ kind: "fatal", detail: "后台引擎意外退出，请重新启动应用。" });
  await runner.close();
  process.exit(1);
});
