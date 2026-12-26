import { composerDOM } from "./composer-dom.mjs";
import { delay } from "./web-provider.mjs";
const selector = '[role="textbox"][contenteditable="true"]';
export async function composerState(page) {
  return page
    .locator('button[aria-label="发送消息"]')
    .evaluateAll(composerDOM, { input: selector, snapshot: true });
}
export const normalized = (text) =>
  text
    .replace(/\r\n/g, "\n")
    .replace(/[\u200b\ufeff]/g, "")
    .trim();
export async function prepareQianwenMessage(
  page,
  text,
  { remoteId, cancelled = () => false, timeout = 20000, settleMs = 300 } = {},
) {
  const deadline = Date.now() + timeout;
  const editor = page.locator(selector).filter({ visible: true });
  let attempts = 0;
  while (Date.now() < deadline && attempts < 3 && !cancelled()) {
    if (
      remoteId &&
      new URL(page.url()).pathname !== `/chat/${encodeURIComponent(remoteId)}`
    )
      throw new Error("官网会话已切换，未发送消息。");
    const state = await composerState(page);
    if (!state.ready) {
      await delay(100);
      continue;
    }
    attempts++;
    let overwritten = false;
    try {
      // Real selection/deletion updates Slate's own document model. A direct
      // fill can be overwritten by asynchronous history/draft restoration.
      if (normalized(state.text) !== normalized(text)) {
        await editor.focus({ timeout: 2000 });
        await editor.press("ControlOrMeta+A", { timeout: 2000 });
        await editor.press("Backspace", { timeout: 2000 });
        await page.keyboard.insertText(text);
      }
      const attemptEnd = Math.min(deadline, Date.now() + 1800);
      let stableSince = 0;
      let textAccepted = false;
      while (Date.now() < attemptEnd && !cancelled()) {
        const current = await composerState(page);
        const matches =
          current.ready && normalized(current.text) === normalized(text);
        if (textAccepted && current.ready && !matches) {
          overwritten = true;
          break;
        }
        if (matches) textAccepted = true;
        if (
          current.ready &&
          current.enabled &&
          normalized(current.text) === normalized(text)
        ) {
          stableSince ||= Date.now();
          if (Date.now() - stableSince >= settleMs) return;
        } else stableSince = 0;
        await delay(75);
      }
    } catch (error) {
      if (page.isClosed()) throw new Error("官网窗口已关闭，未发送消息。");
    }
    // Retrying input is safe only here: no submit click or POST has occurred.
    await delay(overwritten ? 25 : 150);
  }
  if (cancelled()) return;
  throw new Error(
    "千问历史会话的输入框尚未就绪，消息未发送。内容已保留，请稍后重试。",
  );
}
