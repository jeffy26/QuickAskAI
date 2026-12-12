const comparable = (text = "") =>
  text
    .replace(/(^|\n)\s*[-+]\s+/g, "$1")
    .replace(/[`*_#~\\]/g, "")
    .replace(/\s+/g, "");

// The website can render behind the network, or retain only the final visible
// part of a message. A partial page read must not erase an observed full reply.
export function reconcileResponse(stream, page, previous) {
  const baseline = {
    content: stream?.content || previous?.content || "",
    reasoning: stream?.reasoning || previous?.reasoning || "",
    reasoningTitle: stream?.reasoningTitle || previous?.reasoningTitle || "",
  };
  if (!page) return baseline;
  const result = {
    ...page,
    content: page.content || baseline.content,
    reasoning: page.reasoning || baseline.reasoning,
    reasoningTitle:
      stream?.finished && stream.reasoningTitle
        ? stream.reasoningTitle
        : page.reasoningTitle || baseline.reasoningTitle,
  };
  for (const channel of ["content", "reasoning"]) {
    const known = comparable(baseline[channel]);
    const incoming = comparable(result[channel]);
    if (known.length > incoming.length && known.includes(incoming))
      result[channel] = baseline[channel];
  }
  if (
    stream?.reasoningTools?.some(
      (summary) => !result.reasoning.includes(summary),
    )
  )
    result.reasoning = baseline.reasoning;
  return result;
}
