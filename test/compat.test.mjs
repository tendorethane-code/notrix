// The reader in real old Chrome builds (the engines of old Android System WebViews), not only in today's Chromium.
// Run 50439655845 showed why: on WebView 124 every page was 0 px tall (PDF.js 6 sizes pages with CSS round(),
// missing before Chrome 125) and on WebView 113 the canvas showed at pixel size (nested CSS dropped before 120),
// while the emulator smoke only checked that the screen was not blank.
// Needs OLD_CHROMES=<path>[,<path>...] (Chrome for Testing binaries; scripts/old-chromes.sh downloads 113 and 124).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { serve } from "../scripts/serve.mjs";

const here = dirname(fileURLToPath(import.meta.url));
let chromium = null;
try {
  ({ chromium } = createRequire(import.meta.url)("playwright"));
} catch {}
const exes = (process.env.OLD_CHROMES || "").split(",").map((s) => s.trim()).filter(Boolean);
const skip = !chromium ? "playwright not installed"
  : !existsSync(join(here, "../web/vendor/pdfjs/pdf.min.mjs")) ? "run npm run vendor first"
  : !exes.length ? "OLD_CHROMES not set (scripts/old-chromes.sh)" : false;

let srv, base;
before(async () => {
  if (skip) return;
  srv = await serve(0);
  base = `http://127.0.0.1:${srv.address().port}/`;
});
after(() => srv?.close());

const harmless = /Transport destroyed|renderView: Error: pdfPage is not loaded/;

async function open(exe, file, size) {
  const browser = await chromium.launch({ executablePath: exe });
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true });
  const pdf = readFileSync(join(here, "fixtures", file));
  const served = [];
  await ctx.route("**/doc/**", (r) => {
    const u = new URL(r.request().url());
    const head = { "Content-Type": "application/pdf", "Cache-Control": "no-store", "X-Doc-Length": String(pdf.length) };
    if (!u.searchParams.has("from")) return served.push("full"), r.fulfill({ status: 200, headers: head, body: pdf });
    const from = +u.searchParams.get("from"), to = Math.min(+u.searchParams.get("to"), pdf.length - 1);
    served.push(`${from}-${to}`);
    return r.fulfill({ status: 200, headers: head, body: pdf.subarray(from, to + 1) });
  });
  const page = await ctx.newPage();
  const logs = [];
  const errors = [];
  page.on("console", (m) => (logs.push(m.text()), m.type() === "error" && !harmless.test(m.text()) && errors.push(m.text())));
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(([size, name]) => {
    const doc = { id: name, name, size, opened: Date.now(), external: true };
    window.BacaNative = { rpc(j) {
      const q = JSON.parse(j);
      if (q.m === "ready") return JSON.stringify({ insets: { top: 48, bottom: 24 }, systemDark: false, rangeFrom: 100000, webview: navigator.userAgent.match(/Chrome\/([\d.]+)/)[1], version: "t", pending: doc });
      if (q.m === "recents") return JSON.stringify({ list: [doc] });
      return null;
    } };
  }, [size ?? pdf.length, file]);
  await page.goto(base);
  await page.waitForFunction(() => window.__baca?.firstRendered, null, { timeout: 30000 });
  return { browser, page, logs, errors, served };
}

// Page box, canvas box and scroll extent, measured like the emulator smoke does.
const geometry = (page) => page.evaluate(() => {
  const c = document.getElementById("viewerContainer");
  const pg = document.querySelector(".page");
  const cv = pg.querySelector("canvas");
  const r = (e) => e.getBoundingClientRect();
  return { cw: c.clientWidth, ch: c.clientHeight, sh: c.scrollHeight, pw: r(pg).width, ph: r(pg).height, vw: r(cv).width, vh: r(cv).height, round: CSS.supports("width", "round(down, 1px, 1px)") };
});

for (const exe of exes) {
  const name = exe.match(/(\d{3})[^/]*\/chrome-linux64/)?.[1] || exe;
  test(`compat ${name}: pages have the right size, fit the width and scroll`, { skip }, async () => {
    const { browser, page, logs, errors } = await open(exe, "buku.pdf");
    try {
      const g = await geometry(page);
      assert.ok(g.pw > g.cw * 0.95 && g.pw <= g.cw + 1, `page fits the width: ${JSON.stringify(g)}`);
      assert.ok(Math.abs(g.ph / g.pw - 841.8898 / 595.2756) < 0.02, `A4 proportions: ${JSON.stringify(g)}`);
      assert.ok(Math.abs(g.vw - g.pw) < 2 && Math.abs(g.vh - g.ph) < 2, `canvas covers the page: ${JSON.stringify(g)}`);
      assert.ok(g.sh > g.ch * 20, `40 pages scroll: ${JSON.stringify(g)}`);
      if (!g.round) assert.ok(logs.some((l) => /css round\(\) lowered/.test(l)), "round() fallback used");
      await page.evaluate(() => (document.getElementById("viewerContainer").scrollTop = 3000));
      await page.waitForFunction(() => window.__baca.viewer.currentPageNumber > 1, null, { timeout: 5000 });
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });

  test(`compat ${name}: a big file opens by parts and a far page draws`, { skip }, async () => {
    const { browser, page, logs, errors, served } = await open(exe, "tebal.pdf");
    try {
      assert.ok(logs.some((l) => /open ok pages=400 host=android partial/.test(l)), "by parts");
      await page.evaluate(() => (window.__baca.viewer.currentPageNumber = 300));
      await page.waitForSelector(".page[data-page-number='300'] canvas", { timeout: 15000 });
      assert.ok(!served.includes("full"), String(served));
      const g = await page.evaluate(() => document.querySelector(".page[data-page-number='300']").getBoundingClientRect().height);
      assert.ok(g > 300, `page 300 has a height (${g})`);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });
}
