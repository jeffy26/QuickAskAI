// Limits refer to the source website's plain-text composer, not file uploads.
// Doubao accepts very large drafts without publishing a submission limit.
// Its fallback is a local safety policy, not a measured server maximum.
const profiles = {
  deepseek: { fallback: 2_621_440, margin: 0.1, tokens: 800_000 },
  qianwen: { fallback: 10_000, margin: 0.05 },
  doubao: { fallback: 100_000, margin: 0.1 },
};

// Only inspect the active editor and its own counter. A number in the
// transcript, a file quota or a model context label is not an input limit.
export async function composerLimit(page, provider, input) {
  return page
    .locator(input)
    .filter({ visible: true })
    .first()
    .evaluate(
      (editor, provider) => {
        const values = [];
        const add = (value) => {
          const n = Number(value);
          if (Number.isSafeInteger(n) && n > 0) values.push(n);
        };
        for (const key of ["maxlength", "data-maxlength", "data-max-length"])
          add(editor.getAttribute(key));
        if (
          provider === "deepseek" &&
          location.origin === "https://chat.deepseek.com"
        ) {
          try {
            const configs = JSON.parse(
              localStorage.getItem("__ds_remote_feature_store_model") || "null",
            )?.entries?.model_configs?.value;
            if (Array.isArray(configs))
              for (const config of configs)
                if (config?.enabled !== false)
                  add(config?.input_character_limit);
          } catch {
            // Storage may be disabled, or the site may change its schema.
          }
        }
        let parent = editor.parentElement;
        for (
          let level = 0;
          parent && level < 3;
          level++, parent = parent.parentElement
        ) {
          if (parent === document.body) break;
          for (const child of parent.children) {
            if (child.contains(editor) || !child.checkVisibility()) continue;
            const count = child.textContent
              .trim()
              .match(/^[\d,]+\s*\/\s*([\d,]{3,})$/);
            if (count) add(count[1].replaceAll(",", ""));
          }
        }
        return values.length ? Math.min(...values) : undefined;
      },
      provider,
      { timeout: 3000 },
    );
}

// Conservative estimate for mixed DeepSeek prompts. Reserve extra space for
// punctuation, non-BMP characters, reasoning and output rather than treating
// a million tokens as a million characters of every script.
function tokenThirds(code) {
  if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 32)
    return 1;
  if (code <= 127 || (code >= 0x4e00 && code <= 0x9fff)) return 3;
  return code > 0xffff ? 12 : 6;
}

export function planSummary(provider, prefix, transcript, liveLimit) {
  const profile = profiles[provider];
  const limit = liveLimit ?? profile.fallback;
  const capacity = Math.floor(limit * (1 - profile.margin)) - prefix.length;
  let available = (profile.tokens ?? Infinity) * 3;
  if (profile.tokens)
    for (const ch of prefix) available -= tokenThirds(ch.codePointAt(0));
  let end = 0;
  for (const ch of transcript) {
    if (end + ch.length > capacity) break;
    if (profile.tokens && (available -= tokenThirds(ch.codePointAt(0))) < 0)
      break;
    end += ch.length;
  }
  if (!end) throw Error("摘要提示词已达到网页输入上限，未发送消息。");
  if (end < transcript.length) {
    // Prefer complete messages, except when a single large reply would
    // leave most of the request empty. Keep the delimiter in the next slice.
    const boundary = transcript.lastIndexOf("\n", end);
    if (boundary >= end * 0.75) end = boundary;
  }
  return { text: prefix + transcript.slice(0, end), consumed: end };
}

// Some rich editors (notably Qwen) show their counter only near the limit.
// Re-evaluate it after staging real text, while no submit action is possible.
// If the site reveals a different limit, replace the draft once, never retry a send.
export async function stageSummary(
  adapter,
  task,
  write,
  transcript,
  cancelled,
) {
  const readLimit = () =>
    composerLimit(adapter.page, task.provider, adapter.input);
  const prefix = task.text;
  const initial = await readLimit();
  let part = planSummary(task.provider, prefix, transcript, initial);
  if (cancelled()) throw Error("已取消");
  task.text = part.text;
  let failure;
  try {
    await write();
  } catch (error) {
    failure = error;
  }
  if (cancelled()) throw Error("已取消");
  if (adapter.blocked || adapter.page?.isClosed())
    throw failure || Error("网页已关闭，未发送消息。");
  const live = await readLimit();
  if (live && live !== initial) {
    const adjusted = planSummary(task.provider, prefix, transcript, live);
    if (
      adjusted.consumed !== part.consumed &&
      (!failure || adjusted.consumed < part.consumed)
    ) {
      if (cancelled()) throw Error("已取消");
      task.text = adjusted.text;
      await write();
      part = adjusted;
      failure = null;
    }
  }
  if (failure) throw failure;
  if (cancelled()) throw Error("已取消");
  return part.consumed;
}
