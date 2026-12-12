import { findBrowsers, launchBrowser } from "./browser.mjs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
const browsers = findBrowsers();
console.log(JSON.stringify({ browsers }, null, 2));
const profile = await mkdtemp(join(tmpdir(), "quickask-probe-"));
let context;
try {
  context = await launchBrowser(profile, browsers[0]?.path);
  const page = context.pages()[0];
  await page.goto("data:text/html,<title>QuickAskAI local probe</title><textarea></textarea>", {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  console.log(
    JSON.stringify({
      title: await page.title(),
      url: page.url(),
      composer: await page.locator("textarea").count(),
      body: (await page.locator("body").innerText()).slice(0, 600),
    }),
  );
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  console.log("CDP Network enabled. No credentials imported.");
} finally {
  await context?.close();
  await rm(profile, { recursive: true, force: true });
}
