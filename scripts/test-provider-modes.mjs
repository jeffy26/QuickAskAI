// Exercise the real mode-switching code with the enabled/disabled attributes
// used by the websites. Local page only: no login, navigation or provider send.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { findBrowsers } from "../engine/browser.mjs";
import { Doubao } from "../engine/doubao.mjs";
import { Qianwen } from "../engine/qianwen.mjs";

const browser = await chromium.launch({
  executablePath: findBrowsers()[0].path,
  headless: true,
});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  // Catch accidental future navigation or fetches rather than contacting a site.
  await page.route("**/*", (route) => route.abort());
  for (const [Provider, expected, role] of [
    [Doubao, "专家", "menuitem"],
    [Qianwen, "思考研究", "menuitemcheckbox"],
  ]) {
    const provider = new Provider(".artifacts/unused-mode-fixture", () => {});
    provider.page = page;
    const fixture = async (optionAttributes = 'data-disabled="false"') => {
      await page.setContent(`
        <button id="model" data-testid="chat_input_action_model" data-disabled="false">快速</button>
        <script>(()=>{
          window.modeChanges=0;window.menuOpens=0;
          const model=document.querySelector('#model');
          model.onclick=()=>{
            window.menuOpens++;
            const menu=document.createElement('div');menu.setAttribute('role','menu');
            for(const label of ['快速',${JSON.stringify(expected)}]){
              const item=document.createElement('button');item.setAttribute('role',${JSON.stringify(role)});
              item.textContent=label;
              if(label==="专家") item.append(" 即将升级到工作模式");
              const template=document.createElement('template');
              template.innerHTML='<button ${optionAttributes}></button>';
              for(const attr of template.content.firstChild.attributes)item.setAttribute(attr.name,attr.value);
              item.onclick=()=>{window.modeChanges++;model.textContent=label;menu.remove();};
              menu.append(item);
            }
            document.body.append(menu);
          };
        })();</script>`);
    };
    await fixture();
    if (Provider === Doubao) await page.locator("#model").click();
    await provider.setThinking(true);
    assert.equal(await page.locator("#model").innerText(), expected);
    await provider.setThinking(true);
    assert.equal(await page.evaluate(() => window.menuOpens), 1);
    await provider.setThinking(false);
    assert.equal(await page.locator("#model").innerText(), "快速");
    assert.equal(await page.evaluate(() => window.modeChanges), 2);
    for (const attributes of [
      'data-disabled=""',
      'data-disabled="true"',
      'aria-disabled="true" data-disabled="false"',
      'disabled data-disabled="false"',
    ]) {
      await fixture(attributes);
      await assert.rejects(() => provider.setThinking(true), /未发送/);
      assert.equal(await page.locator("#model").innerText(), "快速");
      assert.equal(await page.evaluate(() => window.modeChanges), 0);
    }
    console.log(
      `${Provider.name}: enabled false attribute, mode switch both ways, unchanged mode, empty/true/ARIA/native disabled options passed`,
    );
  }
  assert.deepEqual(errors, []);
  console.log(
    "PROVIDER_MODES_OK: real provider mode code; local/headless only.",
  );
} finally {
  await browser.close();
}
