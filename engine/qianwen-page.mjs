import { qianwenAnswer } from "../src/qianwenContent.ts";

// The verification UI is a cross-origin frame outside the chat round. Only
// observe its presence. Never enter, click, close or reload the challenge.
export async function hasQianwenVerification(page) {
  if (!page || page.isClosed()) return false;
  return (
    (await page
      .locator(
        'iframe#baxia-dialog-content, .baxia-dialog iframe, iframe[src*="/_____tmd_____/punish"]',
      )
      .filter({ visible: true })
      .count()) > 0
  );
}

export async function qianwenRoundIds(page) {
  return page
    .locator(".chat-round[data-chat]")
    .evaluateAll((nodes) => nodes.map((n) => n.getAttribute("data-chat")));
}

// Read only a matching question/answer pair from the current website session.
// A new send excludes every round present before submission, including an older
// round with exactly the same question. No clipboard or additional API request.
export async function readQianwenRound(
  page,
  {
    question,
    beforeIds = [],
    allowExisting = false,
    expectedCount,
    expectedSources = [],
  },
) {
  const result = await page.evaluate(
    ({
      question,
      beforeIds,
      allowExisting,
      expectedCount,
      expectedSources,
    }) => {
      const normalize = (value) =>
        (value || "")
          .replace(/\u200b|\ufeff/g, "")
          .replace(/\r\n/g, "\n")
          .trim();
      const rounds = [...document.querySelectorAll(".chat-round[data-chat]")];
      if (expectedCount !== undefined && rounds.length !== expectedCount)
        return null;
      const candidates = rounds.filter(
        (round) =>
          (allowExisting ||
            !beforeIds.includes(round.getAttribute("data-chat"))) &&
          normalize(round.querySelector(".question-text-card")?.innerText) ===
            normalize(question),
      );
      if (candidates.length !== 1) return null;
      const round = candidates[0];
      if (round !== rounds.at(-1)) return null;
      // An image-only question has empty text. Match the actual uploaded image
      // URLs as well as the new round, rather than accepting any empty round.
      const imageKey = (src) => {
        try {
          const url = new URL(src, location.href);
          return url.origin + url.pathname;
        } catch {
          return src;
        }
      };
      const thinking =
        '[class*="thinking-content"],[class*="thinkingContent-"]';
      const questionImages = [...round.querySelectorAll("img")]
        .filter((img) => !img.closest(".qk-markdown," + thinking))
        .map((img) => imageKey(img.getAttribute("src") || ""));
      for (const source of expectedSources) {
        const i = questionImages.indexOf(imageKey(source));
        if (i < 0) return null;
        questionImages.splice(i, 1);
      }
      const roots = [...round.querySelectorAll(".qk-markdown")];
      const thoughts = roots.filter((e) => e.closest(thinking));
      const answers = roots.filter((e) => !e.closest(thinking));
      if (!answers.length && !thoughts.length) return null;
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
          const text = code.textContent || "";
          const fence = "`".repeat(
            Math.max(3, ...(text.match(/`+/g) || []).map((s) => s.length + 1)),
          );
          return `\n\n${fence}${lang}\n${text.replace(/\n$/, "")}\n${fence}\n\n`;
        }
        if (tag === "code") return "`" + children() + "`";
        if (tag === "br") return "\n";
        if (tag === "strong" || tag === "b") return "**" + children() + "**";
        if (tag === "em" || tag === "i") return "*" + children() + "*";
        if (tag === "a") {
          const href = node.getAttribute("href") || "";
          return /^(https?:|mailto:)/i.test(href)
            ? `[${children()}](${href.replace(/[()]/g, encodeURIComponent)})`
            : children();
        }
        if (/^h[1-6]$/.test(tag))
          return (
            "\n\n" + "#".repeat(Number(tag[1])) + " " + children() + "\n\n"
          );
        if (tag === "li")
          return (
            "\n" +
            (node.parentElement?.tagName === "OL"
              ? `${[...node.parentElement.children].indexOf(node) + 1}. `
              : "- ") +
            children().trim()
          );
        if (tag === "ul" || tag === "ol") return "\n" + children() + "\n\n";
        if (tag === "blockquote")
          return (
            "\n\n" +
            children()
              .trim()
              .split("\n")
              .map((s) => "> " + s)
              .join("\n") +
            "\n\n"
          );
        if (tag === "table") {
          const rows = [...node.querySelectorAll("tr")].map((tr) =>
            [...tr.querySelectorAll("th,td")].map((td) =>
              md(td).trim().replace(/\|/g, "\\|").replace(/\n/g, " "),
            ),
          );
          if (!rows.length) return "";
          return (
            "\n\n" +
            rows
              .map(
                (row, i) =>
                  "| " +
                  row.join(" | ") +
                  " |" +
                  (i === 0
                    ? "\n| " + row.map(() => "---").join(" | ") + " |"
                    : ""),
              )
              .join("\n") +
            "\n\n"
          );
        }
        const text = children();
        return tag === "p" || node.classList.contains("qk-md-paragraph")
          ? "\n\n" + text + "\n\n"
          : text;
      };
      const content = answers
        .map(md)
        .join("\n\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
      const reasoning = thoughts
        .map((e) => md(e).trim())
        .filter(Boolean)
        .join("\n\n");
      const sendReady = [
        ...document.querySelectorAll('button[aria-label="发送消息"]'),
      ].some((e) => e.checkVisibility());
      const stopping = [
        ...document.querySelectorAll('button,[role="button"]'),
      ].some(
        (e) =>
          e.checkVisibility() &&
          /^停止(?:生成|回答|输出)?$/.test(
            e.getAttribute("aria-label") || e.textContent?.trim() || "",
          ),
      );
      return {
        roundId: round.getAttribute("data-chat"),
        content,
        reasoning,
        complete:
          !!content &&
          answers.every((e) => e.classList.contains("qk-markdown-complete")) &&
          sendReady &&
          !stopping,
      };
    },
    { question, beforeIds, allowExisting, expectedCount, expectedSources },
  );
  if (!result) return null;
  result.content = qianwenAnswer(result.content, !result.complete);
  if (!result.content) result.complete = false;
  return result;
}
