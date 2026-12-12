// Local, headless visual fixture: no provider, desktop window or account.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { findBrowsers } from "../engine/browser.mjs";
await mkdir(".artifacts", { recursive: true });
await writeFile(".artifacts/loading-preview.html", '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><div id="root"></div><script type="module" src="/.artifacts/loading-preview.tsx"></script></html>');
await writeFile(".artifacts/loading-preview.tsx", `
import React from 'react';import {createRoot} from 'react-dom/client';
import {LoadingIndicator} from '/src/LoadingIndicator';import {ProviderLogo} from '/src/ProviderLogo';import '/src/style.css';
createRoot(document.getElementById('root')).render(<main style={{padding:32,background:'#f7f8fc',height:'100vh'}}>
  <section style={{background:'white',padding:24,borderRadius:20,border:'1px solid #e7eaf1'}}>
    <div className="message-role">你<small className="delivery-status"><LoadingIndicator size={12}/>发送中</small></div>
    <p style={{fontSize:15,margin:'16px 0 32px'}}>帮我看看这张图片</p>
    <div className="message-role"><ProviderLogo provider="qianwen"/>千问</div>
    <div className="response-loading"><LoadingIndicator size={24} label="等待回复"/></div>
  </section>
  <section style={{marginTop:20,background:'#252939',padding:24,borderRadius:20,color:'#d8dbea'}}>
    <div style={{display:'flex',alignItems:'center',gap:8,fontSize:12}}>发送中 <LoadingIndicator size={16}/></div>
    <div style={{paddingTop:16}}><LoadingIndicator size={24} label="等待回复"/></div>
  </section>
</main>);
`);
const server = await createServer({server:{host:"127.0.0.1",port:1423,strictPort:true}});
await server.listen();
const browser = await chromium.launch({executablePath:findBrowsers()[0].path,headless:true});
try {
  const page = await browser.newPage({viewport:{width:520,height:390}});
  await page.emulateMedia({reducedMotion:"no-preference"});
  await page.goto("http://127.0.0.1:1423/.artifacts/loading-preview.html");
  await page.locator(".loading-dot").first().waitFor();
  const sample = () => page.locator(".loading-indicator").first().evaluate(svg=>({
    box:{width:svg.getBoundingClientRect().width,height:svg.getBoundingClientRect().height},
    dots:[...svg.querySelectorAll('.loading-dot')].map(dot=>{
      const style=getComputedStyle(dot);return {matrix:style.transform,opacity:style.opacity,name:style.animationName};
    })
  }));
  const frames=[];
  for(let i=0;i<7;i++){frames.push(await sample());await page.waitForTimeout(100);}
  assert.ok(new Set(frames.map(frame=>frame.dots[0].matrix)).size>3,"Dots must move across actual rendered frames");
  assert.ok(new Set(frames.map(frame=>frame.dots[0].opacity)).size>3);
  assert.equal(new Set(frames.map(frame=>JSON.stringify(frame.box))).size,1,"Animation must not change layout bounds");
  assert.ok(frames.every(frame=>frame.dots.every(dot=>dot.name==='ask-dot-flow')));
  const fills=await page.locator('svg.loading-indicator circle').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('fill')));
  assert.ok(fills.every(fill=>fill?.startsWith('url(#loading-')));
  const ids=await page.locator('svg.loading-indicator defs [id]').evaluateAll(nodes=>nodes.map(node=>node.id));
  assert.equal(new Set(ids).size,ids.length,"Each SVG instance needs its own gradient IDs");
  await page.screenshot({path:'.artifacts/waiting-animation-0.1.20.png'});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.waitForTimeout(80);
  const reduced=[];
  for(let i=0;i<5;i++){reduced.push(await sample());await page.waitForTimeout(120);}
  assert.ok(reduced.every(frame=>frame.dots.every(dot=>dot.name==='ask-dot-fade'&&dot.matrix==='none')));
  assert.ok(new Set(reduced.map(frame=>frame.dots[0].opacity)).size>2,"Reduced-motion mode still needs a subtle activity cue");
  console.log('LOADING_ANIMATION_OK: changing transforms/opacity, stable bounds, unique SVG gradients, and nonspatial breathing in reduced-motion mode. Local/headless only.');
} finally {
  await browser.close();await server.close();
}
