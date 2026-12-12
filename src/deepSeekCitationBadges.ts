import type { Element, Root } from "hast";
import type { VFile } from "vfile";

function citationNumber(node: Root["children"][number], markdown: string) {
  if (node.type !== "element" || node.tagName !== "a") return;
  const [label] = node.children;
  const { href, title } = node.properties;
  const start = node.position?.start.offset;
  if (
    node.children.length === 1 &&
    label?.type === "text" &&
    /^[1-9]\d*$/.test(label.value) &&
    typeof href === "string" &&
    /^https?:\/\//i.test(href) &&
    typeof title === "string" &&
    start !== undefined &&
    markdown.startsWith(`[${label.value}](<`, start)
  )
    return label.value;
}

// The adapter emits `[n](<url> "title")`. Keep that Markdown for copy/export
// and decorate only these links in the displayed DeepSeek reply.
export function deepSeekCitationBadges() {
  return (tree: Root, file: VFile) => {
    const markdown = String(file);
    function visit(parent: Root | Element) {
      const children = parent.children;
      for (let index = 0; index < children.length;) {
        const node = children[index];
        const number = citationNumber(node, markdown);
        if (!number) {
          if (node.type === "element") visit(node);
          index++;
          continue;
        }

        const badges: Element[] = [];
        let end = index;
        while (end < children.length) {
          const link = children[end];
          const label = citationNumber(link, markdown);
          if (link.type !== "element" || !label) break;
          link.properties.className = ["citation-badge"];
          link.properties.ariaLabel = `引用 ${label} · ${link.properties.title}`;
          badges.push(link);
          end++;
        }
        const next = children[end];
        const punctuation =
          next?.type === "text"
            ? next.value.match(/^(?:[。！？；，、：…]+|[.!?,;:]+(?=\s|$))/)?.[0]
            : undefined;
        const group: Element = {
          type: "element",
          tagName: "span",
          properties: { className: ["citation-run"] },
          children: badges,
        };
        if (punctuation && next.type === "text") {
          next.value = next.value.slice(punctuation.length);
          children.splice(
            index,
            end - index,
            { type: "text", value: punctuation },
            group,
          );
          index += 2;
        } else {
          children.splice(index, end - index, group);
          index++;
        }
      }
    }
    if (markdown.includes("](<http")) visit(tree);
  };
}
