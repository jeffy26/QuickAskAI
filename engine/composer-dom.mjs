// Self-contained DOM reader, shared by preparation and the final click guard.
// Rich editors expose placeholder/zero-width/attachment nodes through innerText;
// those nodes are not the question the user is sending.
export function composerDOM(
  nodes,
  { input, text, expectedPath, snapshot = false },
) {
  const target = nodes.filter((node) => node.checkVisibility());
  const button = target.length === 1 ? target[0] : null;
  const editor =
    input &&
    [...document.querySelectorAll(input)].find((node) =>
      node.checkVisibility(),
    );
  const read = (node) => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent;
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    if (
      node.matches(
        '[data-slate-placeholder],[data-slate-zero-width],[contenteditable="false"],[data-testid="attachment_file_item"]',
      )
    )
      return "";
    // Doubao's empty ProseMirror paragraph already contributes a newline.
    // Its caret placeholder must not add a second one to the input check.
    if (node.tagName === "BR")
      return node.classList.contains("ProseMirror-trailingBreak") ? "" : "\n";
    const value = [...node.childNodes].map(read).join("");
    return value + (/^(P|DIV|LI)$/.test(node.tagName) ? "\n" : "");
  };
  let value = null;
  if (
    editor instanceof HTMLTextAreaElement ||
    editor instanceof HTMLInputElement
  )
    value = editor.value;
  else if (editor) {
    if (editor.getAttribute("data-slate-editor") === "true") {
      const blocks = [...editor.children].filter(
        (node) => node.getAttribute("data-slate-node") === "element",
      );
      if (blocks.length)
        value = blocks.map((node) => read(node).replace(/\n$/, "")).join("\n");
    } else value = [...editor.childNodes].map(read).join("").replace(/\n$/, "");
  }
  const normalize = (value) =>
    value
      .replace(/[\u200b\ufeff]/g, "")
      .replace(/\r\n/g, "\n")
      .trim();
  if (value !== null) value = value.replace(/[\u200b\ufeff]/g, "");
  const dataDisabled = button?.getAttribute("data-disabled");
  const enabled =
    !!button &&
    !button.matches(":disabled") &&
    button.getAttribute("aria-disabled") !== "true" &&
    !(dataDisabled !== null && dataDisabled.trim().toLowerCase() !== "false") &&
    !button.closest("[inert]");
  if (snapshot) return { ready: value !== null, text: value || "", enabled };
  if (expectedPath && location.pathname !== expectedPath)
    return { ready: false, changed: true };
  if (input && (value === null || normalize(value) !== normalize(text)))
    return { ready: false, changed: true };
  if (!enabled) return { ready: false };
  let rect = button.getBoundingClientRect();
  if (
    rect.top < 0 ||
    rect.bottom > innerHeight ||
    rect.left < 0 ||
    rect.right > innerWidth
  ) {
    button.scrollIntoView({
      block: "center",
      inline: "nearest",
      behavior: "instant",
    });
    rect = button.getBoundingClientRect();
  }
  const x = rect.left + rect.width / 2,
    y = rect.top + rect.height / 2;
  const hit = document.elementFromPoint(x, y);
  if (
    rect.width <= 0 ||
    rect.height <= 0 ||
    x < 0 ||
    y < 0 ||
    x >= innerWidth ||
    y >= innerHeight ||
    !hit ||
    !(hit === button || button.contains(hit))
  )
    return { ready: false };
  return { ready: true, x, y };
}
