import { randomUUID } from "node:crypto";
import { clickWebsiteControl } from "./send-button.mjs";
import { stageSummary } from "./handoff-input.mjs";

const sites = {
  deepseek: {
    origin: "https://chat.deepseek.com",
    path: "/a/chat/s/",
    fresh: /^\/(?:a\/chat\/?)?$/,
    user: '.ds-message, [data-message-author-role="user"]',
    row: (id) => 'a[href="/a/chat/s/' + id + '"]',
    more: '[role="button"].ds-button, button[aria-label="更多"]',
  },
  qianwen: {
    origin: "https://www.qianwen.com",
    path: "/chat/",
    fresh: /^\/$/,
    user: ".chat-round[data-chat] .question-text-card",
    row: (id) => 'div[data-session-id="' + id + '"]',
    more: 'button[data-session-switch-target="session-tools"],button[aria-label="更多"]',
  },
  doubao: {
    origin: "https://www.doubao.com",
    path: "/chat/",
    fresh: /^\/chat(?:\/new-thread\/create-by-msg)?\/?$/,
    user: '[data-testid="message_text_content"]',
    row: (id) => '[data-conversation-id="' + id + '"]',
    more: '[data-testid="chat_list_item_more_button"]',
  },
};

export async function ensureFresh(page, task) {
  if (!task.freshHandoff) return;
  const site = sites[task.provider];
  const url = new URL(page.url());
  if (
    !site ||
    url.origin !== site.origin ||
    !site.fresh.test(url.pathname) ||
    (await page.locator(site.user).count())
  )
    throw Error("未能确认新对话，未发送消息。");
}

// The only caller owns this temporary conversation. Never choose a sidebar entry by its
// title, position, recency or partial id. Recheck identity before each click.
export async function deleteTemporary(
  page,
  provider,
  sourceId,
  remoteId,
  marker,
) {
  const site = sites[provider];
  if (
    !site ||
    !remoteId ||
    !/^[a-zA-Z0-9_-]+$/.test(remoteId) ||
    String(sourceId) === String(remoteId) ||
    !marker ||
    page.isClosed()
  )
    return false;
  const row = page.locator(site.row(remoteId));
  const owned = async () => {
    const url = new URL(page.url());
    if (
      url.origin !== site.origin ||
      url.pathname.replace(/\/$/, "") !== site.path + remoteId ||
      (await row.count()) !== 1
    )
      return false;
    // The first message must be the unique request we just sent.
    const messages = page.locator(
      provider === "deepseek"
        ? ".ds-message, [data-message-author-role]"
        : site.user,
    );
    return messages.evaluateAll(
      (nodes, { marker, deep }) => {
        if (!nodes.length || nodes.length > (deep ? 2 : 1)) return false;
        return nodes[0].textContent.trimStart().startsWith(marker);
      },
      { marker, deep: provider === "deepseek" },
    );
  };
  const modal = page
    .locator(
      '[role="dialog"],[role="alertdialog"],.ds-modal,.semi-modal-content,.ant-modal-content',
    )
    .filter({ visible: true });
  if (
    !(await owned()) ||
    (await modal.count()) ||
    (await page.getByRole("menu").count())
  )
    return false;
  await clickWebsiteControl(page, { locator: row, hover: true, timeout: 900 });
  const more = row.locator(site.more).filter({ visible: true });
  if (!(await owned())) return false;
  await clickWebsiteControl(page, { locator: more, timeout: 1200 });
  const action =
    /^(删除|删除此?对话|删除此?会话|Delete|Delete chat|Delete conversation)$/i;
  const menu = page
    .locator(
      '[role="menu"],.ds-dropdown-menu,.ant-dropdown,.semi-dropdown,[data-radix-popper-content-wrapper]',
    )
    .filter({ visible: true });
  const remove = menu.getByText(action).filter({ visible: true });
  await remove.waitFor({ timeout: 1400 });
  if (!(await owned()) || (await modal.count())) return false;
  await clickWebsiteControl(page, { locator: remove, timeout: 900 });
  const confirmation = modal.filter({ hasText: /删除|delete/i });
  await confirmation.first().waitFor({ timeout: 1400 });
  if (
    !(await owned()) ||
    (await confirmation.count()) !== 1 ||
    (await confirmation
      .filter({ hasText: /全部|所有|清空|批量|delete all|clear all/i })
      .count())
  )
    return false;
  const confirm = confirmation.getByRole("button", {
    name: /^(确认删除|确定删除|删除此?对话|删除|确认|确定|Delete|Confirm)$/i,
  });
  await clickWebsiteControl(page, { locator: confirm, timeout: 900 });
  await row.waitFor({ state: "detached", timeout: 1800 });
  return true;
}

async function cleanup(page, params, remoteId, marker, restoreUrl) {
  try {
    if (
      remoteId &&
      !(await deleteTemporary(
        page,
        params.provider,
        params.sourceRemoteId,
        remoteId,
        marker,
      ))
    )
      console.warn("[handoff] Could not verify temporary conversation cleanup");
  } catch {
    console.warn("[handoff] Temporary conversation cleanup unavailable");
  } finally {
    if (!page.isClosed() && page.url() !== restoreUrl)
      await page.goto(restoreUrl, {
        waitUntil: "domcontentloaded",
        timeout: 10000,
      });
  }
}

export async function summarize(source, params, job, emit) {
  source.assertAvailable();
  await source.open(false, "about:blank", { requireHidden: true });
  if (job.cancelled) throw Error("已取消");
  // New browser tabs may raise a hidden window. A new website conversation
  // only needs a fresh editor in the existing background tab.
  const page = source.page;
  const restoreUrl = source.isProviderPage(page.url())
    ? page.url()
    : "about:blank";
  const marker = "QA-Handoff-" + randomUUID();
  let remoteId, latest, terminal, consumed;
  try {
    // Reset even if the previous page already had the provider's home URL.
    // Each adapter must navigate to, and validate, an empty new conversation.
    if (page.url() !== "about:blank")
      await page.goto("about:blank", { waitUntil: "commit", timeout: 5000 });
    if (job.cancelled) throw Error("已取消");
    const temp = new source.constructor(source.dir, source.emit);
    Object.assign(temp, {
      page,
      context: source.context,
      settings: source.settings,
      visible: false,
    });
    temp.block = (detail) => source.block(detail);
    // Never send through a different tab if this one disappears.
    temp.open = async () => {
      if (page.isClosed()) throw Error("临时页面已关闭");
    };
    page.setDefaultTimeout(15000);
    job.cancel = () => temp.cancel();
    const prefix = marker + "\n" + params.text;
    // Plan inside the fresh chat, after the provider has selected its mode.
    // The marker, instructions and actual previous summary all count.
    temp.writeInput = async (task, write) => {
      consumed = await stageSummary(
        temp,
        task,
        write,
        params.transcript,
        () => job.cancelled,
      );
      emit({ kind: "handoff", requestId: params.requestId, consumed });
    };
    await temp.generate(
      {
        provider: params.provider,
        requestId: params.requestId,
        text: prefix,
        thinking: params.thinking,
        freshHandoff: true,
        attachments: [],
      },
      (event) => {
        if (event.remoteConversationId) remoteId = event.remoteConversationId;
        if (event.kind === "delta" && !job.cancelled) {
          latest = event.content;
          emit({
            kind: "handoff",
            requestId: params.requestId,
            content: event.content,
            reasoning: event.reasoning,
            reasoningTitle: event.reasoningTitle,
          });
        }
        if (["completed", "error", "interrupted"].includes(event.kind))
          terminal = event;
      },
    );
    if (job.cancelled || terminal?.kind === "interrupted")
      throw Error("已取消");
    if (
      !consumed ||
      terminal?.kind !== "completed" ||
      !latest?.trim() ||
      !remoteId ||
      String(remoteId) === String(params.sourceRemoteId) ||
      latest.includes(marker)
    )
      throw Error(terminal?.detail || "未收到完整摘要");
    return { summary: latest.trim(), consumed };
  } finally {
    job.cancel = undefined;
    // Delivery uses another provider and never waits for this cleanup.
    source.handoffCleanup = cleanup(
      page,
      params,
      remoteId,
      marker,
      restoreUrl,
    ).catch(() => console.warn("[handoff] Could not restore the browser tab"));
  }
}
