// Local-only rendering of the real login form and built styles. No auth service is called.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile, readdir, mkdir } from "node:fs/promises";
import path from "node:path";
const require = createRequire(import.meta.url);
const esbuild = require(path.resolve("node_modules/.pnpm/esbuild@0.28.2/node_modules/esbuild"));
const { chromium } = require("@playwright/test");
const before = process.argv.includes("--before");
const out = path.resolve(".playwright-mcp/darb-login");
await mkdir(out, { recursive: true });
const build = await esbuild.build({ stdin: { contents: `import React from "react"; import {createRoot} from "react-dom/client"; import {LoginForm} from "./src/components/sections/auth-forms"; createRoot(document.getElementById("root")).render(<main><section className="auth-section auth-login"><div className="ph-container auth-inner"><div className="auth-card has-art"><div className="auth-card-main"><LoginForm beta /></div><div className="auth-art"><img alt="" src="http://fixture.local/decorative" /></div></div></div></section></main>);`, resolveDir:process.cwd(), loader:"tsx" }, bundle:true, write:false, platform:"browser", format:"iife", jsx:"automatic", plugins:[{name:"stubs",setup(b){
  b.onResolve({filter:/^next\/link$/},()=>({path:"next-link",namespace:"stub"}));
  b.onResolve({filter:/^@\/lib\/auth\/actions$/},()=>({path:"actions",namespace:"stub"}));
  b.onLoad({filter:/.*/,namespace:"stub"},({path:p})=>({contents:p === "actions" ? "export async function signInAction(){return {error:null}}; export async function requestPasswordResetAction(){}; export async function updatePasswordAction(){}" : "import React from 'react'; export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>}",loader:"tsx",resolveDir:process.cwd()}));
}}] });
const files = await readdir(".next/static/css");
const css = (await Promise.all(files.map((file) => readFile(path.join(".next/static/css",file),"utf8")))).join("\n");
const browser = await chromium.launch({executablePath:process.env.CHROMIUM ?? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",headless:true});
try {
  for (const width of [320,375,390,430,768,1440]) {
    const page=await browser.newPage({viewport:{width,height:850},deviceScaleFactor:1});
    await page.route("http://fixture.local/decorative", (route) => route.fulfill({ path:"public/assets/art/PH-SIGNUP-01.jpg", contentType:"image/jpeg" }));
    await page.setContent(`<html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div id="root"></div></body></html>`);
    if (before) await page.evaluate(() => {
      const strip = (group) => { for (let i = group.cssRules.length - 1; i >= 0; i--) { const rule = group.cssRules[i]; if (rule.selectorText?.includes(".auth-login")) group.deleteRule(i); else if (rule.cssRules) strip(rule); } };
      for (const sheet of document.styleSheets) strip(sheet);
    });
    await page.addScriptTag({content:build.outputFiles[0].text});
    await page.getByRole("heading",{name:"Welcome back."}).waitFor();
    await page.locator(".auth-art img").evaluate((img) => img.decode());
    const measure = await page.evaluate(() => {
      const rect=(selector)=>document.querySelector(selector).getBoundingClientRect().toJSON();
      const heading=document.querySelector(".auth-card h1");
      return {viewport:innerWidth,doc:document.documentElement.scrollWidth,card:rect(".auth-card"),heading:rect(".auth-card h1"),headingScroll:heading.scrollWidth,main:rect(".auth-card-main"),email:rect("#l-email"),password:rect("#l-password"),button:rect("button[type=submit]"),art:getComputedStyle(document.querySelector(".auth-art")).display};
    });
    await page.screenshot({path:path.join(out,`${before?"before":"after"}-${width}.png`),fullPage:true});
    console.log(`${before?"before":"after"} ${width}: input=${Math.round(measure.email.width)} art=${measure.art} overflow=${measure.doc-measure.viewport}`);
    if (!before) {
      assert.ok(measure.doc<=width,`horizontal overflow at ${width}`);
      assert.ok(measure.headingScroll<=measure.heading.width+1,`heading clipped at ${width}`);
      if (width<=768) {
        assert.equal(measure.art,"none");
        assert.ok(measure.email.width>=Math.min(220,width-60));
        assert.ok(measure.email.height>=44 && measure.password.height>=44 && measure.button.height>=44);
        assert.ok(Math.abs(measure.button.width-measure.email.width)<2);
      } else assert.notEqual(measure.art,"none");
      assert.ok(await page.getByRole("link",{name:"Forgot your password?"}).isVisible());
      assert.ok(await page.getByRole("link",{name:"Back to Darb Beta"}).isVisible());
      await page.setViewportSize({width,height:420});
      await page.locator("#l-password").focus();
      assert.ok(await page.evaluate(()=>document.documentElement.scrollHeight>innerHeight),"short viewport must scroll");
      await page.locator("#l-password").scrollIntoViewIfNeeded();
      await page.evaluate(()=>{document.documentElement.dir="rtl"; document.documentElement.lang="ar"});
      await page.locator("#l-password").fill("تجربة كلمة المرور");
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"RTL overflow");
      if(width===390) await page.screenshot({path:path.join(out,"after-rtl-390.png"),fullPage:true});
    }
    await page.close();
  }
} finally { await browser.close(); }
