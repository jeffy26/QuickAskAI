import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { delay } from "./web-provider.mjs";
import { clickWebsiteControl, hoverWebsiteControl } from "./send-button.mjs";
const rootSelector = '[data-testid="chat_input"]';
const imageCardSelector =
  '[data-testid="attachment-image-card"],[data-testid="attachment_area"] [data-kind="image"][role="button"][aria-label]';
const cardSelector = `[data-testid="attachment_file_item"],${imageCardSelector}`;

async function doubaoAttachments(page) {
  return page
    .locator(rootSelector)
    .locator(cardSelector)
    .evaluateAll(
      (cards, imageCardSelector) =>
        cards.map((card) => {
          const imageCard = card.matches(imageCardSelector);
          const image = imageCard
            ? [...card.querySelectorAll('img:not([aria-hidden="true"])')].some(
                (preview) => preview.complete && preview.naturalWidth > 0,
              )
            : !!card.querySelector('img,[data-testid="msg-image-thumb"]');
          return {
            name:
              card.getAttribute(imageCard ? "aria-label" : "title") ||
              card.getAttribute(imageCard ? "title" : "aria-label") ||
              "",
            uploading:
              card.matches('[aria-busy="true"]') ||
              !!card.querySelector(
                '[class*="file-overlay-"],[role="progressbar"],.semi-progress,[aria-busy="true"]',
              ),
            failed:
              !!card.querySelector('[class*="invalid-"],[class*="retry-"]') ||
              /上传失败|重试/.test(card.textContent || ""),
            image,
          };
        }),
      imageCardSelector,
    );
}
export async function clearDoubaoAttachments(page, cancelled = () => false) {
  const root = page.locator(rootSelector);
  for (let i = 0; i < 16; i++) {
    if (cancelled()) throw new Error("已取消，未发送消息。");
    const cards = root.locator(cardSelector),
      count = await cards.count();
    if (!count) return;
    const card = cards.first();
    let container = card;
    let remove = card.getByTestId("attachment-delete-btn");
    if (!(await remove.count())) {
      container = card.locator("xpath=..");
      remove = container.locator(
        '[data-testid="message_nested_content_file_delete"],button[aria-label*="移除"],button[aria-label*="删除"],[class*="delete-button-"],[class*="remove-button-"],[class*="close-icon-"]',
      );
    }
    if ((await remove.count()) !== 1)
      throw new Error(
        "豆包旧附件无法清理，未发送消息。请在官网移除输入框附件后重试。",
      );
    await hoverWebsiteControl(page, {
      locator: container,
      cancelled,
      label: "豆包附件卡片",
    });
    await clickWebsiteControl(page, {
      locator: remove,
      cancelled,
      timeout: 3000,
      label: "豆包附件移除按钮",
    });
    const end = Date.now() + 3000;
    while ((await cards.count()) >= count && Date.now() < end) await delay(75);
    if ((await cards.count()) >= count)
      throw new Error("豆包旧附件尚未移除，未发送消息。");
  }
  throw new Error("豆包输入框附件过多，未发送消息。");
}
export async function waitDoubaoAttachments(
  page,
  attachments,
  { cancelled = () => false, timeout = 60000, stableMs = 300 } = {},
) {
  const end = Date.now() + timeout;
  const expected = attachments.map((a) => basename(a.name)).sort();
  let matches = false;
  let stable = 0;
  while (Date.now() < end) {
    if (cancelled()) throw new Error("已取消，未发送消息。");
    const cards = await doubaoAttachments(page);
    if (cards.some((c) => c.failed))
      throw new Error("豆包图片上传失败，未发送消息。文字和图片已保留。");
    const names = cards.map((c) => c.name).sort();
    matches =
      names.length === expected.length &&
      names.every((name, index) => name === expected[index]);
    if (matches && cards.every((c) => c.image && !c.uploading)) {
      stable ||= Date.now();
      if (!attachments.length || Date.now() - stable >= stableMs) return;
    } else stable = 0;
    await delay(100);
  }
  throw new Error(
    matches
      ? "豆包图片尚未上传完成，未发送消息。内容已保留。"
      : "豆包官网附件与待发送图片不一致，未发送消息。内容已保留。",
  );
}
export async function uploadDoubaoImages(page, attachments = [], options = {}) {
  const cancelled = options.cancelled || (() => false);
  const mark = options.mark || (() => {});
  if (attachments.length > 4)
    throw new Error("最多添加 4 张图片，未发送消息。");
  const payloads = [];
  for (const a of attachments) {
    if (!["image/png", "image/jpeg", "image/webp"].includes(a.mime))
      throw new Error("支持 PNG/JPEG/WebP 图片，未发送消息。");
    const buffer = await readFile(a.path);
    if (!buffer.length || buffer.length > 10 * 1024 * 1024)
      throw new Error("图片为空或超过 10 MiB，未发送消息。");
    payloads.push({ name: basename(a.name), mimeType: a.mime, buffer });
  }
  await clearDoubaoAttachments(page, cancelled);
  if (!payloads.length) return;
  const root = page.locator(rootSelector);
  const inputs = root.locator('input[type="file"]');
  let verified = false;
  if (await inputs.count()) {
    const file = inputs.first();
    if ((await file.getAttribute("multiple")) === null && payloads.length > 1) {
      for (let i = 0; i < payloads.length; i++) {
        await file.setInputFiles(payloads[i]);
        mark("files-selected");
        await waitDoubaoAttachments(page, attachments.slice(0, i + 1), options);
        verified = true;
      }
    } else {
      await file.setInputFiles(payloads);
      mark("files-selected");
    }
  } else {
    let uploaded = 0;
    while (uploaded < payloads.length) {
      if (cancelled()) throw new Error("已取消，未发送消息。");
      // The website may create single- or multi-file inputs on menu selection.
      const chooser = page.waitForEvent("filechooser", { timeout: 10000 });
      const open = (async () => {
        mark("upload-controls");
        await clickWebsiteControl(page, {
          locator: root.locator('[data-testid="upload_file_button"]'),
          cancelled,
          timeout: 5000,
          label: "豆包添加附件按钮",
        });
        const menu = page.getByRole("menuitem", {
          name: /^上传(?:图片|照片|文件|本地)/,
        });
        const result = await Promise.race([
          chooser.then(() => "chooser"),
          menu
            .first()
            .waitFor({ timeout: 5000 })
            .then(() => "menu"),
        ]);
        if (result === "menu")
          await clickWebsiteControl(page, {
            locator: menu.first(),
            cancelled,
            timeout: 5000,
            label: "豆包上传文件菜单",
          });
      })();
      const [fileChooser] = await Promise.all([chooser, open]);
      const batch = fileChooser.isMultiple()
        ? payloads.slice(uploaded)
        : [payloads[uploaded]];
      await fileChooser.setFiles(batch);
      mark("files-selected");
      uploaded += batch.length;
      await waitDoubaoAttachments(
        page,
        attachments.slice(0, uploaded),
        options,
      );
      verified = true;
    }
  }
  if (!verified) await waitDoubaoAttachments(page, attachments, options);
  mark("upload-ready");
}
