import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { findBrowsers } from "../engine/browser.mjs";
import { doubaoPageRound } from "../engine/doubao-page.mjs";
const browser = await chromium.launch({
  executablePath: findBrowsers()[0].path,
  headless: true,
});
try {
  const page = await browser.newPage();
  await page.setContent(`<div data-message-id="u"><div data-testid="message_text_content">户外活动</div></div>
  <div data-message-id="a"><div data-plugin-identifier="block_type:10040 | thinking_block.scene:undefined" class="message-node-cot-summary">
  <div data-thinking-box="title">正在思考</div><section id="steps"></section></div>
  <div id="answer"></div><div data-testid="control_bar_action_list"></div></div>
  <button data-testid="chat_input_send_button">发送</button>`);
  let result = await doubaoPageRound(page, { question: "户外活动" });
  assert.equal(result.reasoningTitle, "正在思考");
  assert.equal(result.content, "");
  await page.evaluate(() => {
    document.querySelector("#steps").innerHTML =
      '<div class="md-box-root">先查询。</div><div data-plugin-identifier="block_type:10025"><span>搜索 1 个关键词，参考 6 篇资料</span><p>关键词：示例天气</p><a href="https://weather.example/forecast">天气来源</a></div><div class="md-box-root">再分析。</div>';
    document.querySelector('[data-thinking-box="title"]').textContent =
      "已完成思考，参考 6 篇资料";
    document.querySelector("#answer").innerHTML =
      '<div class="md-box-root">完整回答</div>';
  });
  result = await doubaoPageRound(page, { question: "户外活动" });
  assert.equal(result.content, "完整回答");
  assert.match(result.reasoning, /搜索 1 个关键词，参考 6 篇资料/);
  assert.match(
    result.reasoning,
    /\[天气来源\]\(https:\/\/weather\.example\/forecast\)/,
  );
  assert.ok(
    result.reasoning.indexOf("先查询") <
      result.reasoning.indexOf("搜索 1 个关键词"),
  );
  assert.ok(
    result.reasoning.indexOf("搜索 1 个关键词") <
      result.reasoning.indexOf("再分析"),
  );
  assert.equal(result.reasoningTitle, "已完成思考，参考 6 篇资料");
  console.log(
    "DOUBAO_TOOLS_OK: native website attributes, immediate thinking title, ordered text/search/text, real query/source fields and answer separation. Local/headless only.",
  );
} finally {
  await browser.close();
}
