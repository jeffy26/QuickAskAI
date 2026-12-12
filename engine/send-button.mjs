import { composerDOM } from "./composer-dom.mjs";
// A hidden browser may suspend animation frames. Send with trusted pointer
// input after checking the current editor, disabled state and hit target, rather
// than waiting for two animation frames or forcing a click through an overlay.
export async function clickWebsiteControl(
  page,
  {
    button,
    locator,
    input,
    text,
    expectedPath,
    label = "官网控件",
    timeout = 2000,
    hover = false,
    cancelled = () => false,
    onBlocked,
  },
) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (cancelled()) throw Error("已取消，未发送消息。");
    const state = await (locator || page.locator(button)).evaluateAll(
      composerDOM,
      { input, text, expectedPath },
    );
    if (state.ready) {
      if (cancelled()) throw Error("已取消，未发送消息。");
      if (hover) await page.mouse.move(state.x, state.y);
      else await page.mouse.click(state.x, state.y);
      return;
    }
    if (state.changed) break;
    await onBlocked?.();
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw Error(
    input
      ? "官网发送入口被遮挡、未就绪或输入已变化，未发送消息。内容已保留。"
      : `${label}被遮挡、未就绪或已禁用，未发送消息。内容已保留。`,
  );
}
export function hoverWebsiteControl(page, options) {
  return clickWebsiteControl(page, { ...options, hover: true });
}
export async function clickSendButton(page, options) {
  if (!options.input || typeof options.text !== "string")
    throw Error("无效的发送输入，未发送消息。");
  return clickWebsiteControl(page, options);
}
