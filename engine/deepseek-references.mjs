// DeepSeek's public web client resolves [reference:n] against the *current*
// RESPONSE fragment's references, then follows typed fragment IDs and exact URLs.
// A missing result must remain unresolved; array positions are not source IDs.
function source(result) {
  if (!result || typeof result.url !== "string") return null;
  try {
    const url = new URL(result.url);
    if (!["https:", "http:"].includes(url.protocol)) return null;
    return {
      url: url.href,
      title: String(
        result.title || result.siteName || result.site_name || url.hostname,
      ),
    };
  } catch {
    return null;
  }
}

function resolveReference(reference, byId, visited = new Set()) {
  if (reference?.id == null) return [];
  const id = String(reference.id);
  if (visited.has(id)) return [];
  const fragment = byId.get(id);
  if (
    !fragment ||
    !(
      reference.type === fragment.type ||
      (reference.type === "SEARCH" && fragment.type === "TOOL_SEARCH")
    )
  )
    return [];
  visited = new Set(visited).add(id);
  if (["SEARCH", "TOOL_SEARCH"].includes(fragment.type)) {
    if (fragment.status === "FAILED" || !Array.isArray(reference.urls))
      return [];
    return reference.urls.flatMap((url) => {
      const result = fragment.results?.find((result) => result?.url === url);
      // The reference itself carries the exact destination, even if details
      // for this search result have not arrived or were omitted from history.
      const found = source(result ?? { url });
      return found ? [found] : [];
    });
  }
  if (fragment.type === "TOOL_OPEN") {
    const found = source(fragment.result);
    return found ? [found] : [];
  }
  const references = fragment.reference
    ? [fragment.reference]
    : fragment.references;
  return (Array.isArray(references) ? references : []).flatMap((ref) =>
    resolveReference(ref, byId, visited),
  );
}

// Keep code spans/fences verbatim, including unfinished code during streaming.
function replaceProse(text, replace) {
  let fence = null;
  let inlineRun = null;
  return text
    .split(/(?<=\n)/)
    .map((line) => {
      const match = line.match(/^ {0,3}(`{3,}|~{3,})/);
      if (match) {
        const run = match[1];
        if (!fence) fence = run;
        else if (
          run[0] === fence[0] &&
          run.length >= fence.length &&
          /^ {0,3}(?:`+|~+)\s*$/.test(line)
        )
          fence = null;
        return line;
      }
      if (fence || /^(?: {4}|\t)/.test(line)) return line;
      // Backtick runs delimit inline code. Unclosed runs are kept intact while streaming.
      let result = "",
        offset = 0;
      if (inlineRun) {
        const end = new RegExp("(?<!`)`{" + inlineRun + "}(?!`)").exec(line);
        if (!end) return line;
        offset = end.index + inlineRun;
        result = line.slice(0, offset);
        inlineRun = null;
      }
      const runs = /`+/g;
      runs.lastIndex = offset;
      let run;
      while ((run = runs.exec(line))) {
        result += line
          .slice(offset, run.index)
          .replace(/\[(reference|citation):(\d+)\]/g, replace);
        const end = new RegExp("(?<!`)`{" + run[0].length + "}(?!`)", "g");
        end.lastIndex = runs.lastIndex;
        const closing = end.exec(line);
        if (!closing) {
          inlineRun = run[0].length;
          return result + line.slice(run.index);
        }
        result += line.slice(run.index, end.lastIndex);
        offset = end.lastIndex;
        runs.lastIndex = offset;
      }
      return (
        result +
        line.slice(offset).replace(/\[(reference|citation):(\d+)\]/g, replace)
      );
    })
    .join("");
}

export function renderDeepSeekFragments(fragments, includeRequests = false) {
  const byId = new Map(
    fragments.filter((f) => f?.id != null).map((f) => [String(f.id), f]),
  );
  const citations = new Map();
  for (const fragment of fragments.filter((f) => f.type === "SEARCH"))
    for (const result of fragment.results || []) {
      const index = result.citeIndex ?? result.cite_index;
      if (index != null && !citations.has(Number(index)))
        citations.set(Number(index), result);
    }
  const numbers = new Map();
  const link = (result) => {
    if (!numbers.has(result.url)) numbers.set(result.url, numbers.size + 1);
    const title = result.title
      .replace(/[\r\n]/g, " ")
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"');
    const url = result.url.replace(/</g, "%3C").replace(/>/g, "%3E");
    return `[${numbers.get(result.url)}](<${url}> "${title}")`;
  };
  return fragments
    .filter(
      (f) => f.type === "RESPONSE" || (includeRequests && f.type === "REQUEST"),
    )
    .map((fragment) =>
      fragment.type === "REQUEST"
        ? fragment.content || ""
        : replaceProse(fragment.content || "", (raw, kind, index) => {
            const results =
              kind === "citation"
                ? [source(citations.get(Number(index)))].filter(Boolean)
                : resolveReference(fragment.references?.[Number(index)], byId);
            const unique = [
              ...new Map(
                results.map((result) => [result.url, result]),
              ).values(),
            ];
            return unique.length ? unique.map(link).join("") : raw;
          }),
    )
    .join("");
}
