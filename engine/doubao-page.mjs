import { composerDOM } from "./composer-dom.mjs";
import { clickWebsiteControl } from "./send-button.mjs";
export const doubaoInput =
  '[data-testid="chat_input"] textarea, [data-testid="chat_input"] [contenteditable="true"]';
export const doubaoSend = '[data-testid="chat_input_send_button"]';
export const doubaoStop = '[data-testid="chat_input_local_break_button"]';

export async function closeDoubaoDownloadOffer(page, cancelled) {
  const offer = page
    .locator('[role="dialog"], [data-slot="dialog-content"]')
    .filter({
      visible: true,
      has: page
        .getByTestId("desktop_download_guide_popup_btn")
        .filter({ visible: true }),
    });
  const close = offer
    .getByRole("button", { name: "关闭", exact: true })
    .filter({ visible: true });
  if ((await offer.count()) !== 1 || (await close.count()) !== 1) return;
  try {
    await clickWebsiteControl(page, {
      locator: close,
      label: "豆包电脑版推广的关闭按钮",
      cancelled,
    });
  } catch (error) {
    if (cancelled() || (await offer.count())) throw error;
  }
}

export async function doubaoComposerState(page) {
  return page
    .locator(doubaoSend)
    .evaluateAll(composerDOM, { input: doubaoInput, snapshot: true });
}
export async function doubaoPageRound(
  page,
  { question, beforeKeys = [], expectedImages = 0, baseline = false } = {},
) {
  return page.evaluate(
    ({ question, beforeKeys, expectedImages, baseline }) => {
      const normalize = (value) =>
        (value || "")
          .replace(/[\u200b\ufeff]/g, "")
          .replace(/\r\n/g, "\n")
          .trim();
      const wrapper =
        '[data-message-id],[data-testid="message-block-container"],[data-testid="union_message"],[class*="inner-item-"],[class*="top-item-"]';
      const markdown =
        '.flow-markdown-body,.md-box-root,[class*="md-box-root"]';
      const canonical = (node) =>
        node.closest(wrapper) ||
        node.closest(
          '[class*="bg-g-send-msg-bubble"],[data-testid="send_message"]',
        ) ||
        node;
      const roots = new Set(
        [
          ...document.querySelectorAll(
            '[data-testid="message_text_content"],[data-testid="send_message"],[class*="bg-g-send-msg-bubble"]',
          ),
        ]
          .filter(
            (e) =>
              !e.closest(
                '[data-testid="chat_input"],[data-testid="flow_chat_sidebar"]',
              ),
          )
          .map(canonical),
      );
      const turns = [...roots]
        .filter((root) => !root.matches(markdown) && !root.closest(markdown))
        .map((root) => {
          const text = normalize(
            root.querySelector('[data-testid="message_text_content"]')
              ?.textContent ||
              (root.matches('[data-testid="message_text_content"]')
                ? root.textContent
                : root.querySelector('[data-testid="message_content"]')
                    ?.textContent),
          );
          const images =
            root.querySelectorAll('[data-testid="message_image_content"] img')
              .length ||
            root.querySelectorAll('[data-testid="message_attachment_grid"] img')
              .length ||
            root.querySelectorAll(
              '[data-testid="attachment_file_item"][data-kind="image"]',
            ).length;
          const identity =
            root.getAttribute("data-message-id") ||
            root.getAttribute("data-id") ||
            root.id ||
            root.getAttribute("data-index");
          return {
            root,
            text,
            images,
            key: identity
              ? `id:${identity}`
              : `question:${text}|images:${images}`,
          };
        });
      turns.sort((a, b) =>
        a.root.compareDocumentPosition(b.root) &
        Node.DOCUMENT_POSITION_FOLLOWING
          ? -1
          : 1,
      );
      if (baseline) return turns.map((t) => t.key);
      const candidates = turns.filter(
        (t) =>
          !beforeKeys.includes(t.key) &&
          t.text === normalize(question) &&
          t.images >= expectedImages,
      );
      if (candidates.length !== 1 || candidates[0] !== turns.at(-1))
        return null;
      const user = candidates[0].root;
      let nodes = [...document.querySelectorAll(markdown)].filter(
        (node) =>
          !node.closest(
            '[data-testid="chat_input"],[data-testid="flow_chat_sidebar"]',
          ) &&
          !user.contains(node) &&
          !!(
            user.compareDocumentPosition(node) &
            Node.DOCUMENT_POSITION_FOLLOWING
          ),
      );
      nodes = nodes.filter(
        (node) =>
          !nodes.some((other) => other !== node && other.contains(node)),
      );
      const thinking =
        '[class*="thinking-content"],[class*="thinking_content"],[class*="thinking-body"],[class*="think-content"],[class*="reasoning-content"],[class*="cot-content"],[data-block-type="10040"],[data-testid="thinking_content"],.message-node-cot-summary,[data-plugin-identifier*="block_type:10040"]';
      const following = (node) =>
        !user.contains(node) &&
        !!(
          user.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING
        );
      const thoughtRoots = [...document.querySelectorAll(thinking)].filter(
        following,
      );
      const reasoningTitle = normalize(
        thoughtRoots
          .flatMap((root) => [
            ...root.querySelectorAll('[data-thinking-box="title"]'),
          ])
          .at(-1)?.textContent,
      );
      const searches = [
        ...document.querySelectorAll(
          '[data-plugin-identifier*="block_type:10025"],[data-testid="search_query_result"]',
        ),
      ].filter(following);
      if (!nodes.length && !reasoningTitle && !searches.length) return null;
      const thoughts = nodes.filter((node) => node.closest(thinking));
      const answers = nodes.filter((node) => !node.closest(thinking));
      const md = (node) => {
        if (node.nodeType === Node.TEXT_NODE) return node.textContent || "";
        if (!(node instanceof Element)) return "";
        const tag = node.tagName.toLowerCase();
        if (["script", "style", "button", "svg"].includes(tag)) return "";
        if (node.classList.contains("katex")) {
          const tex = node.querySelector(
            'annotation[encoding="application/x-tex"]',
          )?.textContent;
          if (tex)
            return node.closest(".katex-display")
              ? `\n\n$$${tex}$$\n\n`
              : `$${tex}$`;
        }
        const children = () => [...node.childNodes].map(md).join("");
        if (tag === "pre") {
          const code = node.querySelector("code") || node;
          const lang =
            [...code.classList]
              .find((c) => c.startsWith("language-"))
              ?.slice(9) || "";
          return `\n\n\`\`\`${lang}\n${code.textContent || ""}\n\`\`\`\n\n`;
        }
        if (tag === "code") return `\`${children()}\``;
        if (/^h[1-6]$/.test(tag))
          return `\n\n${"#".repeat(Number(tag[1]))} ${children()}\n\n`;
        if (["strong", "b"].includes(tag)) return `**${children()}**`;
        if (["em", "i"].includes(tag)) return `*${children()}*`;
        if (tag === "br") return "\n";
        if (tag === "a")
          return `[${children()}](${node.getAttribute("href") || ""})`;
        if (tag === "li") return `\n- ${children().trim()}`;
        if (tag === "blockquote")
          return `\n\n> ${children().trim().replace(/\n/g, "\n> ")}\n\n`;
        if (tag === "table") {
          const rows = [...node.querySelectorAll("tr")].map((row) =>
            [...row.querySelectorAll("th,td")].map((cell) =>
              md(cell).trim().replace(/\|/g, "\\|"),
            ),
          );
          return (
            "\n\n" +
            rows
              .map(
                (row, i) =>
                  "| " +
                  row.join(" | ") +
                  " |" +
                  (!i ? "\n| " + row.map(() => "---").join(" | ") + " |" : ""),
              )
              .join("\n") +
            "\n\n"
          );
        }
        const text = children();
        return ["p", "ul", "ol"].includes(tag) ? `\n\n${text}\n\n` : text;
      };
      const content = answers
        .map(md)
        .join("\n\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
      const steps = [
        ...thoughts.filter(
          (node) => !searches.some((search) => search.contains(node)),
        ),
        ...searches,
      ];
      steps.sort((a, b) =>
        a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING
          ? -1
          : 1,
      );
      const reasoning = steps
        .map((node) =>
          searches.includes(node)
            ? "> " + md(node).trim().replace(/\n/g, "\n> ")
            : normalize(node.textContent),
        )
        .filter(Boolean)
        .join("\n\n");
      const stopping = [
        ...document.querySelectorAll(
          '[data-testid="chat_input_local_break_button"]',
        ),
      ].some((node) => node.checkVisibility());
      const sendVisible = [
        ...document.querySelectorAll('[data-testid="chat_input_send_button"]'),
      ].some((node) => node.checkVisibility());
      const actionBar = nodes.some((node) =>
        canonical(node).querySelector(
          '[data-testid="control_bar_action_list"],[data-foundation-type="receive-message-action-bar"]',
        ),
      );
      return {
        content,
        reasoning,
        reasoningTitle,
        complete: !!content && actionBar && sendVisible && !stopping,
      };
    },
    { question, beforeKeys, expectedImages, baseline },
  );
}
