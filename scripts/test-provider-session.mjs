// Cold-start real dedicated profiles against a loopback-only login fixture.
// These are disposable profiles, never the app's or user's browser data.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { findBrowsers } from "../engine/browser.mjs";
import { Doubao } from "../engine/doubao.mjs";
import { Qianwen } from "../engine/qianwen.mjs";

const selected = process.argv.includes("--edge")
  ? findBrowsers().find((item) => item.name === "Edge")
  : findBrowsers()[0];
assert.ok(selected);
const root = await mkdtemp(join(tmpdir(), "quickask-session-"));
const server = createServer((req, res) => {
  const [, action, id] = req.url.split("/");
  if (!["qianwen", "doubao"].includes(id)) {
    res.writeHead(404).end();
    return;
  }
  const fresh = action === "login";
  const restored = req.headers.cookie === "fixture=" + id;
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  if (fresh)
    res.setHeader(
      "Set-Cookie",
      "fixture=" + id + "; Max-Age=3600; Path=/; HttpOnly; SameSite=Lax",
    );
  res.end(`<!doctype html><meta charset="utf-8">
    <button data-testid="to_login_button" id="guest">登录</button>
    <button data-testid="chat_header_avatar_button" id="account" hidden>账号</button>
    <div class="chat-round"><span>登录</span></div>
    <section data-testid="chat_input"><div role="textbox" contenteditable="true" style="min-height:60px"></div></section>
    <script>
      window.priorStorage = localStorage.getItem('fixture');
      window.hasCookie = ${!!req.headers.cookie};
      window.restored = ${restored} && priorStorage === "${id}";
      if (${fresh}) localStorage.setItem("fixture", "${id}");
      window.clicks = 0;
      document.onclick = () => window.clicks++;
      window.hydrate = () => {
        guest.hidden = false;
        account.hidden = true;
        setTimeout(() => { guest.hidden = true; account.hidden = false; }, 450);
      };
    </script>`);
});
await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
const site = "http://127.0.0.1:" + server.address().port;
async function checkWindow(provider, visible) {
  assert.equal(provider.context.managedVisible, visible);
  const page = provider.page;
  // Windows hides via Win32, not Chromium's minimized state.
  if (process.platform !== "win32") {
    const session = await page.context().newCDPSession(page);
    try {
      const { bounds } = await session.send("Browser.getWindowForTarget");
      assert.equal(bounds.windowState === "minimized", !visible);
    } finally {
      await session.detach();
    }
  }
}

async function windowCycle(provider) {
  const { context, page } = provider;
  await checkWindow(provider, false);
  await page.evaluate(() => {
    window.sameDocument = true;
    document.querySelector("[contenteditable]").textContent = "draft";
  });
  await provider.showPage();
  await checkWindow(provider, true);
  await page.evaluate(() => window.hydrate());
  assert.equal((await provider.check()).connected, true);
  await checkWindow(provider, false);
  assert.equal((await provider.login()).connected, true);
  await checkWindow(provider, false);
  assert.equal(provider.context, context);
  assert.equal(provider.page, page);
  assert.equal(context.pages().length, 1);
  assert.ok(await page.evaluate(() => window.sameDocument));
  assert.equal(await page.locator("[contenteditable]").textContent(), "draft");
  console.log(selected.name, provider.name, "WINDOW_REUSE_OK");
}
try {
  for (const phase of ["login", "resume"]) {
    for (const [id, Provider] of [
      ["qianwen", Qianwen],
      ["doubao", Doubao],
    ]) {
      const events = [];
      const provider = new Provider(join(root, id), (event) =>
        events.push(event),
      );
      provider.origin = site;
      try {
        await provider.configure({ browserPath: selected.path });
        await provider.open(false);
        if (process.argv.includes("--managed"))
          assert.equal(provider.context.managedVisible, false);
        const page = provider.page;
        await page.goto(site + "/" + phase + "/" + id);
        if (phase === "login") {
          assert.equal(await page.evaluate(() => window.hasCookie), false);
          assert.equal(await page.evaluate(() => window.priorStorage), null);
          if (process.argv.includes("--window-cycle"))
            await windowCycle(provider);
          continue;
        }
        assert.equal(
          await page.evaluate(() => window.restored),
          true,
          id + " lost persisted state",
        );
        // Simulate a guest header while the site reads the saved account.
        await page.evaluate(() => window.hydrate());
        assert.deepEqual(await provider.check(), { connected: true });
        await page.evaluate(() => window.hydrate());
        await provider.showLogin();
        assert.equal(await page.evaluate(() => window.clicks), 0);
        await page.evaluate(() => window.hydrate());
        await provider.confirmLogin();
        assert.ok(!events.some(({ status }) => status === "needs_login"));
        assert.equal(provider.page, page);
        // A genuine sign-out must not be hidden by cache or grace period.
        await page.evaluate(() => {
          document.querySelector("#guest").hidden = false;
          document.querySelector("#account").hidden = true;
        });
        await assert.rejects(provider.check(), { code: "LOGIN_REQUIRED" });
        assert.equal(events.at(-1).status, "needs_login");
        if (id === "qianwen") {
          // A verification frame replacing the guest header must still pause
          // requests, even with an editor and a valid persistent session.
          await page.evaluate(() => {
            window.hydrate();
            setTimeout(() => {
              const frame = document.createElement("iframe");
              frame.id = "baxia-dialog-content";
              document.body.append(frame);
            }, 300);
          });
          await assert.rejects(provider.check(), /安全验证/);
          assert.equal(events.at(-1).status, "restricted");
          assert.equal(await page.evaluate(() => window.clicks), 0);
        }
        console.log(selected.name, id, "SESSION_RESTORE_OK");
      } finally {
        await provider.close();
      }
    }
  }
} finally {
  server.close();
  assert.equal(dirname(resolve(root)), resolve(tmpdir()));
  await rm(root, {
    recursive: true,
    force: true,
    maxRetries: 8,
    retryDelay: 250,
  });
}
