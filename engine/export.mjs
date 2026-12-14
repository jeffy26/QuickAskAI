import { Marked } from "marked";
import hljs from "highlight.js";
import katex from "katex";
import { readFile, writeFile, mkdir, copyFile } from "node:fs/promises";
import { join, dirname, basename } from "node:path";
import { chromium } from "playwright-core";
import { resolveBrowser } from "./browser-discovery.mjs";
import translations from "../src/locales.json" with { type: "json" };
export const escape = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
function safeHref(href) {
  return /^(https?:|mailto:)/i.test(href || "") ? href : "#";
}
const md = new Marked({
  renderer: {
    html: ({ text }) => escape(text),
    link: ({ href, text }) =>
      `<a href="${escape(safeHref(href))}">${escape(text)}</a>`,
    image: () => "<em>[外部图片未嵌入]</em>",
    code: ({ text, lang }) =>
      `<pre><code>${lang && hljs.getLanguage(lang) ? hljs.highlight(text, { language: lang }).value : escape(text)}</code></pre>`,
  },
  extensions: [
    {
      name: "mathBlock",
      level: "block",
      start: (s) => s.indexOf("$$"),
      tokenizer(s) {
        const m = /^\$\$\s*\n?([\s\S]+?)\$\$\s*(?:\n|$)/.exec(s);
        if (m) return { type: "mathBlock", raw: m[0], text: m[1] };
      },
      renderer: (t) =>
        katex.renderToString(t.text, {
          displayMode: true,
          throwOnError: false,
        }),
    },
    {
      name: "mathInline",
      level: "inline",
      start: (s) => s.indexOf("$"),
      tokenizer(s) {
        const m = /^\$([^$\n]+)\$/.exec(s);
        if (m) return { type: "mathInline", raw: m[0], text: m[1] };
      },
      renderer: (t) => katex.renderToString(t.text, { throwOnError: false }),
    },
  ],
});
export async function exportChat({
  conversation,
  path,
  format,
  includeReasoning,
  browserPath,
  language = "zh",
}) {
  const t = (key) => translations[key]?.[language] ?? key;
  const providerName = t(
    { deepseek: "DeepSeek", qianwen: "千问", doubao: "豆包" }[
      conversation.provider
    ] || conversation.provider,
  );
  await mkdir(dirname(path), { recursive: true });
  const messages = conversation.messages.filter(
    (m) => m.role === "user" || m.content || m.reasoning || m.reasoningTitle,
  );
  if (format === "md") {
    const assets = path.replace(/\.md$/i, "") + "_assets";
    let output = `# ${conversation.title}\n\n${new Date().toLocaleString(language)} · ${providerName}\n\n`;
    for (const m of messages) {
      output += `## ${m.role === "user" ? t("我") : providerName}\n\n${m.content}\n\n`;
      if (includeReasoning && (m.reasoning || m.reasoningTitle))
        output += `<details><summary>${escape(m.reasoningTitle || t("思考过程"))}</summary>\n\n${m.reasoning || ""}\n\n</details>\n\n`;
      for (const a of m.attachments || []) {
        await mkdir(assets, { recursive: true });
        await copyFile(a.path, join(assets, basename(a.path)));
        output += `![${t("附件")}](${encodeURIComponent(basename(assets))}/${encodeURIComponent(basename(a.path))})\n\n`;
      }
    }
    await writeFile(path, output);
    return { path };
  }
  let body = "";
  for (const m of messages) {
    let images = "";
    for (const a of m.attachments || [])
      images += `<img alt="${t("附件")}" src="data:${a.mime};base64,${(await readFile(a.path)).toString("base64")}">`;
    body += `<section><div class="role">${m.role === "user" ? t("我") : providerName}</div>${images}${await md.parse(m.content)}${includeReasoning && (m.reasoning || m.reasoningTitle) ? `<aside>${m.reasoningTitle ? `<p>${escape(m.reasoningTitle)}</p>` : ""}${await md.parse(m.reasoning || "")}</aside>` : ""}</section>`;
  }
  const bundled = typeof __QUICKASK_KATEX__ !== "undefined";
  const cssUrl = bundled ? null : new URL("./katex.min.css", import.meta.resolve("katex"));
  let katexCss = bundled ? __QUICKASK_KATEX__ : await readFile(cssUrl, "utf8");
  for (const match of [...katexCss.matchAll(/url\((fonts\/[^)]+)\)/g)]) {
    const data = await readFile(new URL(match[1], cssUrl));
    const mime = match[1].endsWith(".woff2")
      ? "font/woff2"
      : match[1].endsWith(".woff")
        ? "font/woff"
        : "font/ttf";
    katexCss = katexCss.replace(
      match[0],
      `url(data:${mime};base64,${data.toString("base64")})`,
    );
  }
  const html = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:"><style>${katexCss}\n@page{size:A4;margin:19mm}body{font:14px/1.85 'Segoe UI','Microsoft YaHei',sans-serif;color:#25324a}h1{font-size:28px;letter-spacing:-1px}header{border-bottom:2px solid #5770db;padding-bottom:18px}small,.role{color:#66758a}.role{font-size:11px;letter-spacing:2px;margin-bottom:10px}section{padding:22px 0;border-bottom:1px solid #e5e8ef}pre{background:#f4f6fa;padding:14px;white-space:pre-wrap;overflow-wrap:anywhere}code{font-family:Consolas,monospace;font-size:12px}table{border-collapse:collapse;width:100%;table-layout:fixed}td,th{border:1px solid #dce1ea;padding:7px;overflow-wrap:anywhere}img{max-width:100%;max-height:500px}h1,h2,h3,.role{break-after:avoid}a{color:#4561bf}aside{border-left:3px solid #ccd4ec;padding-left:15px;color:#66758a}.katex-display{overflow-wrap:anywhere}</style><header><small>QuickAskAI</small><h1>${escape(conversation.title)}</h1><small>${providerName} · ${escape(new Date().toLocaleString(language))}</small></header>${body}`;
  const { path: executablePath } = resolveBrowser(browserPath);
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);
    await page.pdf({
      path,
      format: "A4",
      printBackground: true,
      preferCSSPageSize: true,
      displayHeaderFooter: true,
      headerTemplate: "<span></span>",
      footerTemplate:
        '<div style="font-size:9px;width:100%;text-align:center;color:#8791a3">QuickAskAI · <span class="pageNumber"></span> / <span class="totalPages"></span></div>',
    });
  } finally {
    await browser.close();
  }
  return { path };
}
