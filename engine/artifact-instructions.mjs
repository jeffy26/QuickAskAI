// The websites only expose a user composer. Add the format contract at the
// transport boundary, never to the stored user message or the summary job.
const start = "【QuickAskAI · Interactive Artifacts v1】";
const end = "【/Interactive Artifacts】";
export const artifactInstructions = [
  start,
  "这是本次及后续各轮的展示约定。请用用户的语言回答上方的问题（若只有图片，请理解图片），不必复述本约定。",
  "用户在任何一轮要求可交互的网页、卡片、工具、模拟或小游戏时，请直接制作。即使未明确要求，若亲自操作、调参或观察变化能显著帮助理解，也请主动制作。普通问答用正常文字，尊重只要文字或源码的要求。",
  "制作时先用一句话说明怎么玩或如何操作，再输出一个独立 Markdown 代码块，起始行是 ```quickask-artifact，结束行是 ```。块内只放完整的单文件 HTML，从 <!doctype html> 到 </html>，含简短 title、内联 CSS 和 JavaScript，控件须真实可用。",
  "作品在离线沙箱内运行，适配窄屏和大窗口，缩放时保留状态。可用 SVG、Canvas 和原生浏览器 API，不依赖网络、外部库、存储或宿主接口。普通代码示例请使用常规语言标签。",
  end,
].join("\n");

export function interactiveTurn(task) {
  if (task.interactiveArtifacts !== true || task.remoteConversationId)
    return task;
  const text = task.text.trimEnd();
  return {
    ...task,
    text: text ? text + "\n\n" + artifactInstructions : artifactInstructions,
    hasArtifactInstructions: true,
  };
}

// DeepSeek can return the complete website turn when resuming history. Strip
// only our own exact versioned suffix, never content inside an example.
export function originalQuestion(value) {
  if (typeof value !== "string" || !value.trimEnd().endsWith(end)) return value;
  const normalized = value.trimEnd().replace(/\r\n/g, "\n");
  if (normalized === artifactInstructions) return "";
  if (!normalized.endsWith("\n\n" + artifactInstructions)) return value;
  return normalized.slice(0, -artifactInstructions.length).trim();
}
