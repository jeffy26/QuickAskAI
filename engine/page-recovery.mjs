import { clickWebsiteControl } from "./send-button.mjs";

export const dialogSelector = [
  "dialog[open]",
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[aria-modal="true"]',
  '[data-slot="dialog-content"]',
  ".semi-modal-content:not([role=dialog] *)",
  ".ant-modal-content:not([role=dialog] *)",
  '[class*="download" i][class*="modal" i]:has([data-testid="desktop_download_guide_popup_btn"])',
].join(",");

// Never dismiss arbitrary prompts by position, Escape or clicking the backdrop.
// Match the promotion and its harmless action inside the same visible dialog.
export async function clearPromotions(page, cancelled = () => false) {
  const dialogs = page
    .locator(dialogSelector)
    .filter({ visible: true })
    .filter({
      hasNot: page.locator(dialogSelector).filter({ visible: true }),
    });
  if (!(await dialogs.count())) return;
  const blocked = () => Error("网页弹窗需要手动处理，未发送消息。草稿已保留。");
  const offer = dialogs
    .filter({
      hasNot: page.locator(
        'input, textarea, iframe, [contenteditable="true"], [role="checkbox"]',
      ),
      hasNotText:
        /登录|验证码|验证身份|安全验证|授权|隐私|协议|同意|支付|删除|sign in|verify|consent/i,
    })
    .filter({
      hasText:
        /下载电脑版|下载桌面版|下载客户端|会员限时大优惠|download (?:the )?desktop app/i,
    });
  if ((await dialogs.count()) !== 1 || (await offer.count()) !== 1)
    throw blocked();
  const known = await offer
    .getByTestId("desktop_download_guide_popup_btn")
    .count();
  const text = await offer.innerText({ timeout: 500 });
  if (
    !known &&
    !/下次提醒我|使用完整功能|稍后再说|remind me later|会员限时大优惠[\s\S]*立即体验/i.test(
      text,
    )
  )
    throw blocked();
  const close = offer
    .getByRole("button", { name: /^(关闭|Close|×)$/i })
    .or(
      offer.locator(
        '[aria-label="关闭"], [aria-label="Close" i], [data-slot="dialog-close"]',
      ),
    )
    .filter({ visible: true });
  const later = offer
    .getByText(/^(下次提醒我|稍后再说|Remind me later)$/i)
    .filter({ visible: true });
  const action = (await close.count()) ? close : later;
  if ((await action.count()) !== 1) throw blocked();
  try {
    await clickWebsiteControl(page, {
      locator: action,
      cancelled,
      timeout: 750,
    });
    await dialogs.waitFor({ state: "hidden", timeout: 1500 });
  } catch (error) {
    if (cancelled()) throw error;
    if (await dialogs.count()) throw blocked();
  }
}

// A visible editor can still be behind a full-page mask. Do not type or
// submit through it, especially for providers using keyboard submission.
export async function checkEditor(page, selector) {
  const usable = await page
    .locator(selector)
    .filter({ visible: true })
    .first()
    .evaluateAll((nodes) =>
      nodes.some((node) => {
        if (
          !node.checkVisibility() ||
          node.closest('[inert], [aria-hidden="true"]')
        )
          return false;
        const rect = node.getBoundingClientRect();
        const x =
          (Math.max(0, rect.left) + Math.min(innerWidth, rect.right)) / 2;
        const y =
          (Math.max(0, rect.top) + Math.min(innerHeight, rect.bottom)) / 2;
        return node.contains(document.elementFromPoint(x, y));
      }),
    );
  if (!usable)
    throw Error("网页输入区被遮挡或尚未就绪，未发送消息。草稿已保留。");
}
