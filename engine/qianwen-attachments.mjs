import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { delay } from "./web-provider.mjs";
import { clickWebsiteControl, hoverWebsiteControl } from "./send-button.mjs";

// These are website UI elements, scoped to the active composer. ImageBox
// renders a spinner during upload and an img only after the upload succeeds.
// No website state, credentials or private upload APIs are accessed.
const scope = "[data-qw-chat-input-position]";
const editor = '[role="textbox"][contenteditable="true"]';
const image = '[data-component="ImageBox"]';
const wrapper = '[class*="imageBoxWrapper-"]';
const file = '[class*="fileBox-"]';
const close = '[class*="closeIcon-"]';

async function composer(page, required = false) {
  const root = page.locator(scope).filter({
    has: page.locator(editor).filter({ visible: true }),
  });
  if ((await root.count()) === 1) return root;
  if (required || (await page.locator(image).count()))
    throw new Error("千问附件输入区域已变化，未发送消息。");
  return null;
}

export async function qianwenAttachmentState(page, required = false) {
  const root = await composer(page, required);
  if (!root) return { count: 0, ready: true, sources: [] };
  return root.evaluate(
    (root, { image, wrapper, file }) => {
      const boxes = [...root.querySelectorAll(image)];
      const cards = boxes.map((box) => box.closest(wrapper) || box);
      const failed = boxes.some((box) =>
        /失败|不支持|超出|failed/i.test(
          (box.getAttribute("aria-label") || "") + box.textContent,
        ),
      );
      const unsupported = cards.some((card) =>
        /imageBoxExceeded-|unsupportedMixedUploadItem-/.test(card.className),
      );
      const sources = boxes.map((box) => {
        const img = box.querySelector('img[alt="avatar"]');
        return img?.getAttribute("src") || "";
      });
      const busy = boxes.some((box) =>
        box.querySelector(
          '[class*="loadingIcon-"],[class*="loadingAnim-"],[aria-busy="true"]',
        ),
      );
      return {
        count: boxes.length,
        ready: !busy && !failed && !unsupported && sources.every(Boolean),
        failed,
        unsupported,
        files: root.querySelectorAll(file).length,
        sources,
      };
    },
    { image, wrapper, file },
  );
}

export async function clearQianwenAttachments(page, cancelled = () => false) {
  const root = await composer(page);
  if (!root) return;
  // Clear only unsent attachments in the current composer, including leftovers
  // from a failed preparation or a draft restored while switching history.
  for (let i = 0; i < 20; i++) {
    if (cancelled()) throw new Error("已取消，未发送消息。");
    const cards = root.locator(`${wrapper},${file}`);
    if (!(await cards.count())) {
      if (await root.locator(image).count())
        throw new Error("千问附件删除入口已变化，未发送消息。");
      return;
    }
    const card = cards.first(),
      remove = card.locator(close);
    if ((await remove.count()) !== 1)
      throw new Error("无法清理千问输入框中的旧附件，未发送消息。");
    const count = await cards.count();
    await hoverWebsiteControl(page, {
      locator: card,
      cancelled,
      label: "千问附件卡片",
    });
    await clickWebsiteControl(page, {
      locator: remove,
      cancelled,
      timeout: 3000,
      label: "千问附件移除按钮",
    });
    const end = Date.now() + 3000;
    while ((await cards.count()) >= count && Date.now() < end) await delay(75);
    if ((await cards.count()) >= count)
      throw new Error("千问旧附件尚未移除，未发送消息。");
  }
  throw new Error("千问输入框中的旧附件过多，未发送消息。");
}

export async function waitForQianwenImages(
  page,
  count,
  {
    cancelled = () => false,
    timeout = 60000,
    sources,
    stableMs = 300,
    composerReady,
  } = {},
) {
  const deadline = Date.now() + timeout;
  let stableSince = 0;
  let stableKey = "";
  while (Date.now() < deadline) {
    if (cancelled()) throw new Error("已取消，未发送消息。");
    const state = await qianwenAttachmentState(page, count > 0);
    if (state.failed)
      throw new Error(
        "千问图片上传失败，未发送消息。文字和图片已保留，请重试。",
      );
    if (state.unsupported || state.files)
      throw new Error("千问当前模式不支持这些附件或图片数量，未发送消息。");
    if (
      state.count === count &&
      state.ready &&
      (!sources || JSON.stringify(sources) === JSON.stringify(state.sources)) &&
      (!composerReady || (await composerReady()))
    ) {
      const key = JSON.stringify(state.sources);
      if (key !== stableKey) {
        stableSince = 0;
        stableKey = key;
      }
      stableSince ||= Date.now();
      if (count === 0 || Date.now() - stableSince >= stableMs)
        return state.sources;
    } else stableSince = 0;
    await delay(100);
  }
  throw new Error(
    composerReady
      ? "千问图片、输入框或模式尚未就绪，未发送消息。内容已保留。"
      : "千问图片尚未上传完成或附件已变化，未发送消息。内容已保留。",
  );
}

export async function uploadQianwenImages(
  page,
  attachments = [],
  { cancelled = () => false, timeout = 60000, mark = () => {} } = {},
) {
  if (attachments.length > 4)
    throw new Error("最多添加 4 张图片，未发送消息。");
  const payloads = [];
  for (const attachment of attachments) {
    if (!["image/png", "image/jpeg", "image/webp"].includes(attachment.mime))
      throw new Error("千问支持 PNG/JPEG/WebP 图片，未发送消息。");
    const buffer = await readFile(attachment.path);
    if (!buffer.length || buffer.length > 10 * 1024 * 1024)
      throw new Error("图片为空或超过 10 MiB，未发送消息。");
    payloads.push({
      name: basename(attachment.name),
      mimeType: attachment.mime,
      buffer,
    });
  }
  await clearQianwenAttachments(page, cancelled);
  if (!payloads.length) return [];
  const root = await composer(page, true);
  let uploaded = 0,
    sources = [];
  while (uploaded < payloads.length) {
    if (cancelled()) throw new Error("已取消，未发送消息。");
    mark("upload-controls");
    await clickWebsiteControl(page, {
      locator: root.getByRole("button", { name: "添加附件", exact: true }),
      cancelled,
      timeout: 5000,
      label: "千问添加附件按钮",
    });
    const menu = page.getByRole("menuitem", { name: "上传图片", exact: true });
    // The website creates the file input on demand; a resident input is not
    // required. Subscribe before the click so the chooser cannot be missed.
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser", { timeout: 10000 }),
      clickWebsiteControl(page, {
        locator: menu,
        cancelled,
        timeout: 5000,
        label: "千问上传图片菜单",
      }),
    ]);
    const batch = chooser.isMultiple()
      ? payloads.slice(uploaded)
      : [payloads[uploaded]];
    await chooser.setFiles(batch, { timeout: 10000 });
    mark("files-selected");
    uploaded += batch.length;
    sources = await waitForQianwenImages(page, uploaded, {
      cancelled,
      timeout,
    });
    mark("upload-ready");
  }
  return sources;
}
