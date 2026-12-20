// End-to-end: the real web app in mobile Chromium (Playwright), with the browser host.
// Run: npm test   (needs `npm run vendor` first; skips if Playwright is not installed)
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { existsSync } from "node:fs";
import { serve } from "../scripts/serve.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const fx = (n) => join(here, "fixtures", n);
let chromium = null;
try {
  ({ chromium } = createRequire(import.meta.url)("playwright"));
} catch {}
const skip = !chromium ? "playwright not installed" : !existsSync(join(here, "../web/vendor/pdfjs/pdf.min.mjs")) ? "run npm run vendor first" : false;

let srv, browser, base;
before(async () => {
  if (skip) return;
  srv = await serve(0);
  base = `http://127.0.0.1:${srv.address().port}/`;
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  srv?.close();
});

async function phone(width = 360, height = 760, colorScheme = "light") {
  const ctx = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true, colorScheme });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // Closing a document while PDF.js still fetches pages 2..N in the background makes PDF.js log these two
  // (its own catch handlers; nothing breaks). Reproduced with 6x CPU throttling; waiting instead caused a real
  // TypeError inside PDF.js, so they are allowed here and nothing else is.
  const harmless = /Transport destroyed|renderView: Error: pdfPage is not loaded/;
  page.on("console", (m) => m.type() === "error" && !harmless.test(m.text()) && errors.push(m.text()));
  await page.goto(base);
  return { ctx, page, errors };
}

async function openFile(page, name) {
  await page.setInputFiles("#filePicker", fx(name));
}
async function openBook(page) {
  await openFile(page, "buku.pdf");
  await page.waitForFunction(() => window.__baca?.pdf?.numPages === 40);
  await page.waitForSelector(".page[data-page-number='1'] canvas");
  await page.waitForFunction(() => document.querySelector(".page[data-page-number='1'] .textLayer")?.textContent.includes("Bab 1"));
}
const pageNo = (page) => page.evaluate(() => window.__baca.viewer.currentPageNumber);
const scale = (page) => page.evaluate(() => window.__baca.viewer.currentScale);

test("opens a PDF: 40 pages, text layer, bars visible, fits the phone width", { skip }, async () => {
  const { ctx, page, errors } = await phone();
  await openBook(page);
  assert.equal(await page.textContent("#pageTotal"), "40");
  assert.equal(await page.textContent("#docTitle"), "buku");
  assert.ok(!(await page.evaluate(() => document.getElementById("reader").classList.contains("bars-hidden"))), "bars shown after open");
  const w = await page.evaluate(() => document.querySelector(".page").getBoundingClientRect().width);
  assert.ok(Math.abs(w - 360) <= 2, `page fills the width (${w})`);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("search finds all 3 matches and steps through them", { skip }, async () => {
  const { ctx, page } = await phone();
  await openBook(page);
  await page.click("#searchBtn");
  await page.fill("#findInput", "kelapa");
  await page.waitForFunction(() => document.getElementById("findCount").textContent === "1/3");
  assert.equal(await pageNo(page), 7);
  await page.waitForTimeout(300);
  const gap = await page.evaluate(() => document.querySelector(".textLayer .highlight.selected").getBoundingClientRect().top - document.getElementById("findBar").getBoundingClientRect().bottom);
  assert.ok(gap > 8, `match is below the search bar (gap ${gap})`);
  await page.click("#findNext");
  await page.waitForFunction(() => document.getElementById("findCount").textContent === "2/3");
  assert.equal(await pageNo(page), 23);
  await page.fill("#findInput", "zzzxxyy");
  await page.waitForFunction(() => document.getElementById("findCount").textContent === "0");
  await ctx.close();
});

test("outline: chapters with page numbers, tapping jumps", { skip }, async () => {
  const { ctx, page } = await phone();
  await openBook(page);
  await page.waitForFunction(() => window.__baca.outlinePages.length === 8);
  await page.click("#tocBtn");
  const rows = await page.$$eval("#outlineList .row-title", (els) => els.map((e) => e.textContent));
  assert.deepEqual(rows.slice(0, 3), ["Bab 1: Bagian 1", "Subbab 1.1", "Bab 2: Bagian 2"]);
  const pages = await page.$$eval("#outlineList .row-page", (els) => els.map((e) => e.textContent));
  assert.deepEqual(pages, ["1", "5", "11", "15", "21", "25", "31", "35"]);
  await page.click("#outlineList li:nth-child(5) button");
  await page.waitForFunction(() => window.__baca.viewer.currentPageNumber === 21);
  assert.ok(await page.isHidden("#tocSheet"));
  await ctx.close();
});

test("go to page: number and percent", { skip }, async () => {
  const { ctx, page } = await phone();
  await openBook(page);
  await page.click("#pageBtn");
  await page.fill("#gotoInput", "35");
  await page.click("#gotoOk");
  await page.waitForFunction(() => window.__baca.viewer.currentPageNumber === 35);
  await page.click("#topBar", { force: true }).catch(() => {});
  await page.evaluate(() => document.getElementById("pageBtn").click());
  await page.fill("#gotoInput", "50%");
  await page.press("#gotoInput", "Enter");
  await page.waitForFunction(() => window.__baca.viewer.currentPageNumber === 20);
  await ctx.close();
});

test("bookmark, night theme, then reopen resumes at the same page", { skip }, async () => {
  const { ctx, page, errors } = await phone();
  await openBook(page);
  await page.evaluate(() => (window.__baca.viewer.currentPageNumber = 33));
  await page.waitForFunction(() => document.getElementById("pageNow").textContent === "33");
  await page.evaluate(() => document.getElementById("bookmarkBtn").click());
  assert.equal(await page.getAttribute("#bookmarkBtn", "aria-pressed"), "true");
  await page.evaluate(() => document.getElementById("tocBtn").click());
  await page.click('#tocSheet .tab[data-tab="marks"]');
  await page.waitForFunction(() => document.querySelector("#markList .row-title")?.textContent.startsWith("Bab 4 - Halaman 33"));
  await page.click("#scrim", { position: { x: 20, y: 20 } });

  await page.evaluate(() => document.getElementById("moreBtn").click());
  await page.click('#themeRow [data-theme="malam"]');
  const filter = await page.evaluate(() => getComputedStyle(document.querySelector(".canvasWrapper")).filter);
  assert.match(filter, /invert/);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "malam");
  await page.click("#scrim", { position: { x: 20, y: 20 } });

  await page.waitForTimeout(700); // position save is debounced
  await page.reload();
  await page.waitForSelector("#recentList .recent");
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "malam", "theme survives reload");
  assert.match(await page.textContent("#heroMeta"), /Halaman 33 dari 40/);
  assert.match(await page.textContent("#recentList .recent-meta"), /82% dibaca/);
  assert.ok(await page.$("#recentList .recent-thumb img"), "thumbnail saved");
  await page.click("#recentList .recent-main");
  await page.waitForFunction(() => window.__baca?.pdf?.numPages === 40);
  await page.waitForFunction(() => window.__baca.viewer.currentPageNumber === 33);
  assert.match(await page.textContent("#toast"), /Lanjut dari halaman 33/);
  assert.equal(await page.getAttribute("#bookmarkBtn", "aria-pressed"), "true");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("Otomatis on a dark phone: dark app, pages not inverted; Malam inverts, back to Otomatis restores", { skip }, async () => {
  const { ctx, page, errors } = await phone(360, 760, "dark");
  await openBook(page);
  const state = () => page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    pages: document.documentElement.dataset.pages ?? null,
    filter: getComputedStyle(document.querySelector(".canvasWrapper")).filter,
    pageBg: getComputedStyle(document.querySelector(".pdfViewer .page")).getPropertyValue("--page-bg-color").trim(),
    bar: getComputedStyle(document.body).backgroundColor,
  }));
  let s = await state();
  assert.equal(s.theme, "malam", "dark phone + Otomatis = dark app");
  assert.equal(s.pages, "asli");
  assert.equal(s.filter, "none", "pages keep their own colours");
  assert.equal(s.pageBg, "#fff");
  assert.equal(s.bar, "rgb(20, 21, 23)", "app chrome is the Malam colour");

  await page.evaluate(() => document.getElementById("moreBtn").click());
  await page.click('#themeRow [data-theme="malam"]');
  s = await state();
  assert.equal(s.pages, null);
  assert.match(s.filter, /invert/, "explicit Malam still inverts");
  assert.equal(s.pageBg, "#1f1f1f");
  await page.click('#themeRow [data-theme="auto"]');
  s = await state();
  assert.equal(s.filter, "none");
  assert.equal(await page.getAttribute('#themeRow [data-theme="auto"]', "aria-pressed"), "true");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("Otomatis on a light phone: Terang, no attribute left behind", { skip }, async () => {
  const { ctx, page, errors } = await phone();
  await openBook(page);
  assert.deepEqual(await page.evaluate(() => [document.documentElement.dataset.theme, document.documentElement.dataset.pages ?? null,
    getComputedStyle(document.querySelector(".canvasWrapper")).filter]), ["terang", null, "none"]);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("password-protected PDF: wrong then right password", { skip }, async () => {
  const { ctx, page } = await phone();
  await openFile(page, "kunci.pdf");
  await page.waitForSelector("#pwDlg[open]");
  await page.fill("#pwInput", "salah");
  await page.press("#pwInput", "Enter");
  await page.waitForFunction(() => document.getElementById("pwMsg").textContent.includes("salah"));
  await page.waitForSelector("#pwDlg[open]");
  await page.fill("#pwInput", "rahasia");
  await page.press("#pwInput", "Enter");
  await page.waitForFunction(() => window.__baca?.pdf?.numPages === 3);
  await ctx.close();
});

test("design 0.3.0: wordmark, empty-shelf art, cloth cover for a PDF without thumbnail", { skip }, async () => {
  const { ctx, page, errors } = await phone();
  // header: outlined wordmark with an accessible name, no live text that depends on the phone's fonts
  assert.equal(await page.getAttribute(".brand h1 svg.wordmark", "aria-label"), "NoTrix");
  const wm = await page.locator(".brand h1 svg.wordmark").boundingBox();
  assert.ok(wm.height >= 36 && wm.height <= 44 && wm.width > 100, `wordmark ${wm.width}x${wm.height}`);
  // empty shelf: the Rak & Segel drawing, drawn (not a broken <use>)
  assert.ok(await page.isVisible("#emptyState .empty-art"));
  assert.ok((await page.$$("#emptyState .empty-art path")).length >= 6);
  // a locked PDF, cancelled at the password: shelf entry without thumbnail -> cloth cover with its title
  await openFile(page, "kunci.pdf");
  await page.waitForSelector("#pwDlg[open]");
  await page.click("#pwDlg [data-cancel]");
  await page.waitForFunction(() => document.querySelector("#home:not([hidden]) .cover .ph-cover, #home .hero-cover .ph-cover"));
  const t = await page.evaluate(() => [...document.querySelectorAll(".ph-cover text")].map((n) => n.textContent));
  assert.ok(t.includes("kunci"), `cover text: ${t}`);
  assert.equal(await page.$$eval(".cover use[href='#i-doc'], .hero-cover use[href='#i-doc']", (n) => n.length), 0, "generic doc glyph still used");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("design 0.3.0: icons are two-tone, a pressed button switches to the solid drawing", { skip }, async () => {
  const { ctx, page, errors } = await phone();
  await openBook(page);
  const state = () => page.evaluate(() => {
    const svg = document.querySelector("#bookmarkBtn svg");
    const cs = getComputedStyle(svg);
    return [document.getElementById("bookmarkBtn").getAttribute("aria-pressed"), cs.getPropertyValue("--ic-on").trim(), cs.getPropertyValue("--ic-off").trim()];
  });
  assert.deepEqual(await state(), ["false", "", ""], "normal = two-tone (defaults)");
  await page.evaluate(() => document.getElementById("bookmarkBtn").click());
  assert.deepEqual(await state(), ["true", "inline", "none"], "pressed = solid");
  // every icon the page uses exists in the sprite
  const missing = await page.evaluate(() => [...new Set([...document.querySelectorAll("use")].map((u) => u.getAttribute("href")))]
    .filter((h) => h.startsWith("#") && !document.querySelector(h)));
  assert.deepEqual(missing, []);
  // The solid drawing cuts its details out with a <mask> inside the symbol (Gemini M24, GPT G47): the sprite must
  // stay rendered (a display:none sprite drops masks in Chromium), and two copies of one symbol must not share state.
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.querySelector("#i-bookmark").ownerSVGElement).display), "none");
  await page.evaluate(() => {
    const box = document.createElement("div");
    box.id = "icTwin";
    box.style.cssText = "position:fixed;left:0;top:200px;z-index:999;background:#fff;color:#000;display:flex;gap:8px;padding:8px";
    box.innerHTML = ["", "--ic-off:none;--ic-on:inline", ""].map((v, i) => `<svg id="tw${i}" style="width:48px;height:48px;${v}"><use href="#i-bookmark"/></svg>`).join("");
    document.body.append(box);
  });
  const ink = async (id) => { const png = await page.locator(`#${id}`).screenshot(); return png; };
  const [a, solid, b] = [await ink("tw0"), await ink("tw1"), await ink("tw2")];
  const dark = (png) => page.evaluate(async (b64) => {
    const img = new Image(); img.src = "data:image/png;base64," + b64; await img.decode();
    const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
    const g = c.getContext("2d"); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data; let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 300) n++;
    return n / (c.width * c.height);
  }, png.toString("base64"));
  const [da, ds, db] = [await dark(a), await dark(solid), await dark(b)];
  assert.ok(da > 0.03, `two-tone icon drew almost nothing (${da})`);
  assert.ok(ds > da * 1.4, `solid copy not filled: solid ${ds} vs two-tone ${da}`);
  assert.ok(ds < 0.95, `solid copy lost its cut-outs (${ds})`);
  assert.ok(Math.abs(da - db) < 0.005, "the two unpressed copies must look the same");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("broken file: friendly message, back to home", { skip }, async () => {
  const { ctx, page } = await phone();
  await openFile(page, "rusak.pdf");
  await page.waitForFunction(() => /bukan PDF atau rusak/.test(document.getElementById("toast").textContent));
  assert.ok(await page.isVisible("#home"));
  await ctx.close();
});

const cdps = new WeakMap();
async function touch(page, type, points) {
  if (!cdps.has(page)) cdps.set(page, await page.context().newCDPSession(page));
  const cdp = cdps.get(page);
  await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
}

test("pinch zoom in, double-tap back to fit width, double-tap zooms 2x", { skip }, async () => {
  const { ctx, page } = await phone();
  await openBook(page);
  const s0 = await scale(page);
  await touch(page, "touchStart", [[150, 400], [210, 400]]);
  for (let i = 1; i <= 10; i++) await touch(page, "touchMove", [[150 - i * 8, 400], [210 + i * 8, 400]]);
  await touch(page, "touchEnd", []);
  await page.waitForTimeout(600);
  const s1 = await scale(page);
  assert.ok(s1 > s0 * 1.5, `pinch zoomed in (${s0} -> ${s1})`);

  await page.mouse.click(180, 400); // pointer events like a tap
  await page.waitForTimeout(80);
  await page.mouse.click(180, 400);
  await page.waitForTimeout(500);
  const s2 = await scale(page);
  assert.ok(Math.abs(s2 - s0) < 0.02, `double tap back to fit width (${s2} vs ${s0})`);

  await page.mouse.click(180, 400);
  await page.waitForTimeout(80);
  await page.mouse.click(180, 400);
  await page.waitForTimeout(500);
  const s3 = await scale(page);
  assert.ok(Math.abs(s3 - s0 * 2) < 0.05, `double tap zooms 2x (${s3})`);
  await ctx.close();
});

test("single tap toggles the bars", { skip }, async () => {
  const { ctx, page } = await phone();
  await openBook(page);
  const hidden = () => page.evaluate(() => document.getElementById("reader").classList.contains("bars-hidden"));
  await page.mouse.click(180, 420);
  await page.waitForTimeout(450);
  assert.equal(await hidden(), true);
  await page.mouse.click(180, 420);
  await page.waitForTimeout(450);
  assert.equal(await hidden(), false);
  await ctx.close();
});

test("one page at a time: edge taps and swipes turn pages", { skip }, async () => {
  const { ctx, page } = await phone();
  await openBook(page);
  await page.click("#moreBtn");
  await page.click('#modeSeg [data-mode="halaman"]');
  await page.click("#scrim", { position: { x: 20, y: 20 } });
  assert.equal(await pageNo(page), 1);
  await page.mouse.click(340, 400);
  await page.waitForFunction(() => window.__baca.viewer.currentPageNumber === 2);
  await page.mouse.click(20, 400);
  await page.waitForFunction(() => window.__baca.viewer.currentPageNumber === 1);
  await touch(page, "touchStart", [[300, 400]]);
  await touch(page, "touchMove", [[200, 405]]);
  await touch(page, "touchMove", [[100, 405]]);
  await touch(page, "touchEnd", []);
  await page.waitForFunction(() => window.__baca.viewer.currentPageNumber === 2);
  await ctx.close();
});

test("internal link jumps inside the document", { skip }, async () => {
  const { ctx, page } = await phone();
  await openBook(page);
  await page.evaluate(() => (window.__baca.viewer.currentPageNumber = 2));
  const link = page.locator('.page[data-page-number="2"] .annotationLayer a[href^="#"]').first();
  await link.waitFor();
  await link.evaluate((a) => a.click());
  await page.waitForFunction(() => window.__baca.viewer.currentPageNumber === 20);
  await ctx.close();
});

test("320 px wide phone: nothing overflows the bars", { skip }, async () => {
  const { ctx, page } = await phone(320, 640);
  await openBook(page);
  const over = await page.evaluate(() =>
    [...document.querySelectorAll(".top-bar > *, .bottom-bar > *")].filter((el) => el.getBoundingClientRect().right > 320.5).map((el) => el.id || el.className)
  );
  assert.deepEqual(over, []);
  await ctx.close();
});

test("recents: removing an entry keeps the list consistent", { skip }, async () => {
  const { ctx, page } = await phone();
  await openBook(page);
  await page.click("#backBtn");
  await page.waitForSelector("#recentList .recent");
  await openFile(page, "kunci.pdf");
  await page.waitForSelector("#pwDlg[open]");
  await page.click('#pwDlg [data-cancel]');
  await page.waitForSelector("#home:not([hidden])");
  await page.waitForFunction(() => document.querySelectorAll("#recentList .recent").length === 2);
  // Remove via the item menu; "Urungkan" brings it back.
  await page.click("#recentList .recent:first-child .recent-x");
  await page.click("#menuList button.danger");
  await page.waitForFunction(() => document.querySelectorAll("#recentList .recent").length === 1);
  await page.click("#toastAct");
  await page.waitForFunction(() => document.querySelectorAll("#recentList .recent").length === 2);
  await page.click("#recentList .recent:first-child .recent-x");
  await page.click("#menuList button.danger");
  await page.waitForFunction(() => document.querySelectorAll("#recentList .recent").length === 1);
  await page.waitForTimeout(4800); // the undo window
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll("#recentList .recent").length === 1);
  await ctx.close();
});

test("works without Promise.withResolvers / AbortSignal.any (older WebView), via our polyfills", { skip }, async () => {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 760 }, isMobile: true, hasTouch: true });
  await ctx.addInitScript(() => {
    delete Promise.withResolvers;
    delete AbortSignal.any;
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base);
  assert.equal(await page.evaluate(() => typeof Promise.withResolvers), "function", "polyfill installed");
  await openBook(page);
  await page.click("#searchBtn");
  await page.fill("#findInput", "kelapa");
  await page.waitForFunction(() => document.getElementById("findCount").textContent === "1/3");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("a crash while opening shows a message instead of hanging", { skip }, async () => {
  // Reproduces WebView 113 before the polyfills: the engine throws inside getDocument().
  const ctx = await browser.newContext({ viewport: { width: 360, height: 760 }, isMobile: true, hasTouch: true });
  await ctx.addInitScript(() => {
    delete Promise.withResolvers;
  });
  await ctx.route("**/js/polyfills.js", (r) => r.fulfill({ contentType: "text/javascript", body: "" }));
  const page = await ctx.newPage();
  await page.goto(base);
  await openFile(page, "buku.pdf");
  await page.waitForFunction(() => /Gagal membuka/.test(document.getElementById("toast").textContent), null, { timeout: 10000 });
  assert.ok(await page.isVisible("#home"));
  await ctx.close();
});

test("mixed real-world content: embedded font, images, form field", { skip }, async () => {
  const { ctx, page, errors } = await phone();
  await openFile(page, "campur.pdf");
  await page.waitForFunction(() => window.__baca?.pdf?.numPages === 3);
  await page.waitForSelector(".page[data-page-number='1'] canvas");
  await page.waitForFunction(() => document.querySelector(".page[data-page-number='1'] .textLayer")?.textContent.includes("ĀÉÎõü"));
  await page.waitForSelector(".page[data-page-number='1'] .annotationLayer input");
  assert.equal(await page.inputValue(".page[data-page-number='1'] .annotationLayer input"), "Budi");
  // The JPEG area must not be blank: sample the canvas where the image is drawn.
  await page.waitForTimeout(600);
  const colourful = await page.evaluate(() => {
    const c = document.querySelector(".page[data-page-number='1'] canvas");
    const ctx2 = c.getContext("2d");
    const d = ctx2.getImageData(Math.round(c.width * 0.2), Math.round(c.height * 0.25), 40, 40).data;
    let maxDiff = 0;
    for (let i = 0; i < d.length; i += 4) maxDiff = Math.max(maxDiff, Math.abs(d[i] - d[i + 2]));
    return maxDiff;
  });
  assert.ok(colourful > 40, `image pixels drawn (${colourful})`);
  assert.deepEqual(errors, []);
  await ctx.close();
});

// ---------- v0.2: library, page grid, annotations, read aloud, auto-scroll, modes ----------

test("library: continue card, grid/list, favourite filter, name search, sort", { skip }, async () => {
  const { ctx, page, errors } = await phone();
  await openBook(page);
  await page.evaluate(() => (window.__baca.viewer.currentPageNumber = 10));
  await page.waitForTimeout(600);
  await page.click("#backBtn");
  await openFile(page, "campur.pdf");
  await page.waitForFunction(() => window.__baca?.pdf?.numPages === 3);
  await page.click("#backBtn");
  await page.waitForFunction(() => document.querySelectorAll("#recentList .doc").length === 2);
  // "Lanjut baca" shows the most recent unfinished file.
  assert.equal(await page.textContent("#heroTitle"), "campur");
  // Grid by default, list after the toggle (remembered).
  assert.equal(await page.evaluate(() => document.documentElement.dataset.lib), "grid");
  await page.click("#viewToggle");
  assert.equal(await page.evaluate(() => document.documentElement.dataset.lib), "list");
  // Favourite via the item menu, then the Favorit filter shows only it.
  await page.click('#recentList .doc:has-text("buku") .doc-more');
  await page.click('#menuList button:has-text("favorit")');
  await page.click('#libChips [data-filter="fav"]');
  assert.deepEqual(await page.$$eval("#recentList .doc-name", (e) => e.map((x) => x.textContent)), ["buku"]);
  assert.ok(await page.isHidden("#hero"), "continue card hidden while filtering");
  await page.click('#libChips [data-filter="all"]');
  // Name search.
  await page.click("#libSearchBtn");
  await page.fill("#libSearch", "CAM");
  assert.deepEqual(await page.$$eval("#recentList .doc-name", (e) => e.map((x) => x.textContent)), ["campur"]);
  await page.fill("#libSearch", "tidak-ada");
  assert.match(await page.textContent("#libNone"), /Nggak ada file/);
  await page.click("#libSearchClose");
  // Sort by name.
  await page.click("#sortBtn");
  await page.click('#menuList button:has-text("Nama")');
  assert.deepEqual(await page.$$eval("#recentList .doc-name", (e) => e.map((x) => x.textContent)), ["buku", "campur"]);
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll("#recentList .doc").length === 2);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.lib), "list", "view remembered");
  assert.equal(await page.textContent("#sortLabel"), "Nama", "sort remembered");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("page grid: every page, current one marked, pictures drawn, tap jumps", { skip }, async () => {
  const { ctx, page, errors } = await phone();
  await openBook(page);
  await page.evaluate(() => (window.__baca.viewer.currentPageNumber = 12));
  await page.click("#gridBtn");
  await page.waitForFunction(() => document.querySelectorAll("#gridList .pg").length === 40);
  assert.equal(await page.textContent("#gridList .pg.current span:last-child"), "12");
  await page.waitForFunction(() => document.querySelector("#gridList .pg.current img")?.naturalWidth > 0, null, { timeout: 15000 });
  const drawn = await page.$$eval("#gridList img", (imgs) => imgs.filter((i) => i.naturalWidth > 0).length);
  assert.ok(drawn >= 3 && drawn < 40, `only pages near the screen are drawn (${drawn})`);
  await page.click('#gridList .pg[data-n="30"]');
  await page.waitForFunction(() => window.__baca.viewer.currentPageNumber === 30);
  assert.ok(await page.isHidden("#gridSheet"));
  assert.deepEqual(errors, []);
  await ctx.close();
});

async function drawStroke(page, n = 1, dy = 0) {
  const box = await page.locator(`.page[data-page-number='${n}']`).boundingBox();
  const y = box.y + 260 + dy;
  await page.mouse.move(box.x + 60, y);
  await page.mouse.down();
  for (let i = 1; i <= 15; i++) await page.mouse.move(box.x + 60 + i * 12, y + (i % 2 ? 18 : -18));
  await page.mouse.up();
}

test("annotate: pen stroke, undo/redo, save into the file, reopen shows it", { skip }, async () => {
  const { ctx, page, errors } = await phone();
  await openBook(page);
  await page.click("#editBtn");
  assert.ok(await page.isVisible("#editTop") && await page.isHidden("#topBar"), "edit bars replace the reader bars");
  assert.ok(await page.isDisabled("#editSave"), "nothing to save yet");
  await page.click('#editTools [data-tool="ink"]');
  await page.click('#editColors .swatch:nth-child(2)'); // red
  await drawStroke(page);
  await page.waitForFunction(() => !document.getElementById("editSave").disabled);
  assert.ok(!(await page.isDisabled("#editUndo")));
  await page.click("#editUndo");
  await page.waitForFunction(() => !document.getElementById("editRedo").disabled);
  await page.click("#editRedo");
  // Save into the open file (browser: the copy kept by Baca), then it reopens with the mark inside.
  await page.click("#editSave");
  await page.waitForSelector("#saveDlg[open]");
  assert.ok(await page.isHidden("#saveDiscard"), "no 'discard' when not leaving");
  await page.click('#saveDlg button[value="over"]');
  await page.waitForFunction(() => window.__baca.pdf && document.getElementById("toastMsg").textContent.includes("Tersimpan"));
  await page.waitForFunction(() => window.__baca.pdf?.numPages === 40);
  const subtypes = await page.evaluate(async () => (await (await window.__baca.pdf.getPage(1)).getAnnotations()).map((a) => a.subtype));
  assert.deepEqual(subtypes, ["Ink"]);
  const ink = await page.evaluate(async () => (await (await window.__baca.pdf.getPage(1)).getAnnotations())[0].color);
  assert.ok(ink[0] > 200 && ink[1] < 100, `red ink saved (${ink})`);
  assert.ok(!(await page.evaluate(() => window.__baca.annot.dirty)), "clean after saving");
  // Still there after a reload (stored in the browser).
  await page.reload();
  await page.click("#heroOpen");
  await page.waitForFunction(() => window.__baca?.pdf?.numPages === 40);
  const again = await page.evaluate(async () => (await (await window.__baca.pdf.getPage(1)).getAnnotations()).map((a) => a.subtype));
  assert.deepEqual(again, ["Ink"]);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("annotate: leaving with unsaved marks asks first; 'save as new file' downloads a copy", { skip }, async () => {
  const { ctx, page } = await phone();
  await openBook(page);
  await page.click("#editBtn");
  await page.click('#editTools [data-tool="ink"]');
  await drawStroke(page);
  await page.waitForFunction(() => window.__baca.annot.dirty);
  await page.click("#editDone");
  await page.click("#backBtn");
  await page.waitForSelector("#saveDlg[open]");
  assert.ok(await page.isVisible("#saveDiscard"));
  // Cancel keeps the reader open with the marks.
  await page.click("#saveDlg [data-cancel]");
  assert.ok(await page.isVisible("#reader"));
  assert.ok(await page.evaluate(() => window.__baca.annot.dirty));
  // Save as a new file.
  await page.click("#backBtn");
  await page.waitForSelector("#saveDlg[open]");
  const dl = page.waitForEvent("download");
  await page.click('#saveDlg button[value="copy"]');
  const d = await dl;
  assert.equal(d.suggestedFilename(), "buku (catatan).pdf");
  const bytes = await (await import("node:fs/promises")).readFile(await d.path());
  assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
  await page.waitForSelector("#home:not([hidden])");
  await ctx.close();
});

test("annotate: after saving a copy, Simpan turns off and a second stroke turns it on again", { skip }, async () => {
  const { ctx, page, errors } = await phone();
  await openBook(page);
  await page.click("#editBtn");
  await page.click('#editTools [data-tool="ink"]');
  await drawStroke(page);
  await page.waitForFunction(() => !document.getElementById("editSave").disabled);
  await drawStroke(page, 1, 70); // the undo state does not change here: must still count
  await page.click("#editSave");
  await page.waitForSelector("#saveDlg[open]");
  const dl = page.waitForEvent("download");
  await page.click('#saveDlg button[value="copy"]');
  await dl;
  await page.waitForFunction(() => document.getElementById("editSave").disabled);
  assert.ok(!(await page.evaluate(() => window.__baca.annot.dirty)), "clean after saving a copy");
  assert.equal(await page.getAttribute('#editTools [data-tool="ink"]', "aria-pressed"), "true", "pen still picked");
  // Leaving now does not ask again.
  await page.click("#editDone");
  assert.ok(await page.isHidden("#saveDlg"));
  // A new stroke after the save is unsaved work again.
  await page.click("#editBtn");
  await page.click('#editTools [data-tool="ink"]');
  await drawStroke(page, 1, -120); // away from the saved strokes (a tap on one selects it)
  await page.waitForFunction(() => !document.getElementById("editSave").disabled);
  assert.ok(await page.evaluate(() => window.__baca.annot.dirty));
  // (Undoing it keeps Simpan on: PDF.js commits the pen session into the storage before undoing, and its own
  // "modified" flag is trusted over a guess, so saving twice is possible but nothing is lost.)
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("annotate: discard on leave goes home without saving", { skip }, async () => {
  const { ctx, page } = await phone();
  await openBook(page);
  await page.click("#editBtn");
  await page.click('#editTools [data-tool="ink"]');
  await drawStroke(page);
  await page.waitForFunction(() => window.__baca.annot.dirty);
  await page.evaluate(() => window.Baca.back()); // leaves edit mode
  await page.evaluate(() => window.Baca.back()); // asks
  await page.waitForSelector("#saveDlg[open]");
  await page.click("#saveDiscard");
  await page.waitForSelector("#home:not([hidden])");
  await page.click("#heroOpen");
  await page.waitForFunction(() => window.__baca?.pdf?.numPages === 40);
  const subtypes = await page.evaluate(async () => (await (await window.__baca.pdf.getPage(1)).getAnnotations()).map((a) => a.subtype));
  assert.deepEqual(subtypes, [], "nothing was written");
  await ctx.close();
});

test("annotate: highlight text and a text note are saved too", { skip }, async () => {
  const { ctx, page, errors } = await phone();
  await openBook(page);
  await page.click("#editBtn"); // starts with Stabilo
  const sp = await page.locator(".page[data-page-number='1'] .textLayer span").nth(2).boundingBox();
  await page.mouse.move(sp.x + 2, sp.y + sp.height / 2);
  await page.mouse.down();
  await page.mouse.move(sp.x + 90, sp.y + sp.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.waitForFunction(() => window.__baca.annot.dirty);
  await page.click('#editTools [data-tool="text"]');
  const box = await page.locator(".page[data-page-number='1']").boundingBox();
  await page.mouse.click(box.x + 80, box.y + 380);
  await page.waitForTimeout(300);
  await page.keyboard.type("Catatan penting");
  await page.mouse.click(box.x + 200, box.y + 470);
  await page.waitForTimeout(300);
  await page.click("#editSave");
  await page.click('#saveDlg button[value="over"]');
  await page.waitForFunction(() => document.getElementById("toastMsg").textContent.includes("Tersimpan"));
  await page.waitForFunction(() => window.__baca.pdf?.numPages === 40);
  const annots = await page.evaluate(async () => (await (await window.__baca.pdf.getPage(1)).getAnnotations()).map((a) => [a.subtype, a.contentsObj?.str || ""]));
  assert.deepEqual(annots.map((a) => a[0]).sort(), ["FreeText", "Highlight"]);
  assert.ok(annots.some((a) => a[1].includes("Catatan penting")));
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("read aloud: speaks the page in sentences, moves on to the next page, speed and stop", { skip }, async () => {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 760 }, isMobile: true, hasTouch: true });
  await ctx.addInitScript(() => {
    // Fake speech engine: every utterance "finishes" after 20 ms and is recorded.
    window.__spoken = [];
    class U { constructor(t) { this.text = t; } }
    window.SpeechSynthesisUtterance = U;
    Object.defineProperty(window, "speechSynthesis", { value: {
      getVoices: () => [{ lang: "id-ID", name: "Indonesia" }],
      speak(u) { window.__spoken.push({ text: u.text, rate: u.rate, lang: u.lang }); u._t = setTimeout(() => u.onend?.(), 20); this._u = u; },
      cancel() { if (this._u) clearTimeout(this._u._t); },
    } });
  });
  const page = await ctx.newPage();
  await page.goto(base);
  await openBook(page);
  await page.evaluate(() => (window.__baca.viewer.currentPageNumber = 7));
  await page.click("#ttsBtn");
  assert.ok(await page.isVisible("#ttsBar"));
  await page.waitForFunction(() => window.__baca.viewer.currentPageNumber === 8, null, { timeout: 15000 });
  const spoken = await page.evaluate(() => window.__spoken);
  assert.equal(spoken[0].text.split(". ")[0], "Bab 1 - Halaman 7", "heading read as its own sentence");
  assert.ok(spoken.some((x) => x.text.includes("Di halaman ini ada kata kelapa muda.")));
  assert.equal(spoken[0].lang, "id-ID");
  await page.click("#ttsRate");
  assert.equal(await page.textContent("#ttsRate"), "1,25×");
  await page.waitForFunction(() => window.__spoken.at(-1).rate === 1.25);
  await page.click("#ttsPlay");
  const n = await page.evaluate(() => window.__spoken.length);
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.__spoken.length), n, "paused");
  await page.click("#ttsStop");
  assert.ok(await page.isHidden("#ttsBar"));
  await ctx.close();
});

test("auto-scroll moves the page, faster/slower, stops", { skip }, async () => {
  const { ctx, page } = await phone();
  await openBook(page);
  await page.click("#moreBtn");
  await page.click("#autoBtn");
  assert.ok(await page.isVisible("#autoBar"));
  const t0 = await page.evaluate(() => document.getElementById("viewerContainer").scrollTop);
  await page.waitForTimeout(1000);
  const t1 = await page.evaluate(() => document.getElementById("viewerContainer").scrollTop);
  assert.ok(t1 - t0 > 20, `scrolled by itself (${t1 - t0}px)`);
  await page.click("#autoFaster");
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("baca:settings")).autoSpeed), 50);
  await page.click("#autoStop");
  const s0 = await page.evaluate(() => document.getElementById("viewerContainer").scrollTop);
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => document.getElementById("viewerContainer").scrollTop), s0, "stopped");
  await ctx.close();
});

test("two pages side by side, and page dimming in the browser", { skip }, async () => {
  const { ctx, page } = await phone(760, 400);
  await openBook(page);
  await page.click("#moreBtn");
  await page.click('#modeSeg [data-mode="dua"]');
  assert.equal(await page.evaluate(() => window.__baca.viewer.spreadMode), 1);
  await page.waitForFunction(() => document.querySelectorAll(".spread").length > 0);
  const boxes = await page.$$eval(".spread:first-child .page", (p) => p.map((x) => Math.round(x.getBoundingClientRect().top)));
  assert.equal(boxes.length, 2);
  assert.equal(boxes[0], boxes[1], "side by side");
  await page.click("#brightAuto"); // manual brightness: 70
  assert.ok(await page.isVisible("#dim"));
  await page.click("#brightAuto"); // back to automatic
  assert.ok(await page.isHidden("#dim"));
  await ctx.close();
});

// Android shell emulated in the page: /doc/<id> served like MainActivity.serveDoc (parts via ?from=&to=).
// `ctl.fail(from)` decides per part whether to drop it; `ctl.total` overrides the reported file length.
async function androidWithDoc(failFromPart = 0, { size, fontScale, width = 412 } = {}) {
  const pdf = await (await import("node:fs/promises")).readFile(fx("tebal.pdf"));
  const ctx = await browser.newContext({ viewport: { width, height: 915 }, isMobile: true, hasTouch: true });
  const served = [];
  const ctl = { fail: () => false, total: null, version: "v1" };
  await ctx.route("**/doc/**", (r) => {
    const u = new URL(r.request().url());
    if (r.request().headers().range) served.push("RANGE HEADER");
    const head = { "Content-Type": "application/pdf", "Cache-Control": "no-store", "X-Doc-Length": String(ctl.total ?? pdf.length), "X-Doc-Version": ctl.version };
    if (!u.searchParams.has("from")) {
      served.push("full");
      return r.fulfill({ status: 200, headers: { ...head, "Content-Length": String(pdf.length) }, body: pdf });
    }
    const from = +u.searchParams.get("from"), to = Math.min(+u.searchParams.get("to"), pdf.length - 1);
    served.push(`${from}-${to}`);
    if (failFromPart && served.filter((x) => /^\d/.test(x)).length >= failFromPart) return r.abort("failed");
    if (ctl.fail(from)) return r.abort("failed");
    return r.fulfill({ status: 200, headers: { ...head, "Content-Length": String(to - from + 1) }, body: pdf.subarray(from, to + 1) });
  });
  const page = await ctx.newPage();
  const logs = [];
  const errors = [];
  page.on("console", (m) => {
    logs.push(m.text());
    if (/Content Security Policy|Refused to/.test(m.text())) errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(([size, fontScale]) => {
    const doc = { id: "tebal", name: "tebal.pdf", size, opened: Date.now(), external: true };
    window.BacaNative = { rpc(j) {
      const q = JSON.parse(j);
      if (q.m === "ready") return JSON.stringify({ insets: { top: 0, bottom: 0 }, systemDark: false, rangeFrom: 100000, webview: "113.0", version: "t", ...(fontScale ? { fontScale } : {}), pending: { ...doc, tapAt: Date.now() - 300, cold: true } });
      if (q.m === "recents") return JSON.stringify({ list: [doc] });
      return null;
    } };
  }, [size ?? pdf.length, fontScale]);
  await page.goto(base);
  return { ctx, page, logs, served, ctl, errors };
}

const toPage = (page, n) => page.evaluate((n) => (window.__baca.viewer.currentPageNumber = n), n);

test("android: a big file opens by parts (no Range header, ?from=&to=)", { skip }, async () => {
  const { ctx, page, logs, served, errors } = await androidWithDoc();
  await page.waitForFunction(() => window.__baca?.pdf?.numPages === 400, null, { timeout: 20000 });
  assert.ok(logs.some((l) => /open ok pages=400 host=android partial/.test(l)), "opened by parts");
  assert.ok(!served.includes("RANGE HEADER"), `no Range header (${served})`);
  assert.ok(!served.includes("full"), `whole file not read (${served})`);
  assert.ok(served.length >= 3 && served[0] === "0-65535", `parts served (${served})`);
  await page.waitForSelector(".page[data-page-number='1'] canvas");
  // A far page still comes in by parts.
  await toPage(page, 300); // needs part 196608-262143, not read at open
  await page.waitForSelector(".page[data-page-number='300'] canvas", { timeout: 15000 });
  assert.ok(served.includes("196608-262143"), String(served));
  assert.ok(!served.includes("full"), "still no whole-file read");
  assert.deepEqual(errors, [], "no page errors / CSP violations");
  // Tap-to-first-page time is kept for "Tentang" (G17 of the GPT review).
  const rec = await page.evaluate(() => JSON.parse(localStorage.getItem("baca:lastOpen")));
  assert.ok(rec && rec.ms >= 300 && rec.ms < 20000 && rec.cold === true && rec.pages === 400, JSON.stringify(rec));
  assert.ok(logs.some((l) => /BACA first page ms=\d+ cold=true/.test(l)));
  assert.match(await page.textContent("#openTime"), /Buka terakhir: \d+,\d\d dtk .*app baru nyala.*400 hal\..*WebView 113/);
  await ctx.close();
});

test("android: when a part fails three times while opening, the whole file is read instead", { skip }, async () => {
  const { ctx, page, logs, served } = await androidWithDoc(2);
  await page.waitForFunction(() => window.__baca?.pdf?.numPages === 400, null, { timeout: 20000 });
  assert.ok(logs.some((l) => /range loading failed, reading the whole file/.test(l)), logs.join("\n"));
  assert.ok(logs.some((l) => /open ok pages=400 host=android$/.test(l)), "opened without parts");
  assert.ok(served.includes("full"), String(served));
  await page.waitForSelector(".page[data-page-number='1'] canvas");
  await ctx.close();
});

test("android: a part failing after the file opened shows a pill that stays until the page is read", { skip }, async () => {
  const { ctx, page, served, ctl, errors } = await androidWithDoc();
  await page.waitForSelector(".page[data-page-number='1'] canvas", { timeout: 20000 });
  ctl.fail = () => true; // every new part fails now
  await toPage(page, 300); // its part (196608-262144) is not loaded yet; 380 lives in the tail read at open
  await page.waitForSelector("#partsPill:not([hidden])", { timeout: 15000 });
  assert.match(await page.textContent("#toastMsg"), /gagal dibaca/);
  assert.equal(await page.locator(".page[data-page-number='300'] canvas").count(), 0, "page 300 not drawn yet");
  assert.ok(served.includes("196608-262143"), String(served));
  // The toast goes away; the pill does not (GPT round 2, G29).
  await page.evaluate(() => (document.getElementById("toast").hidden = true));
  await page.waitForTimeout(300);
  assert.equal(await page.isVisible("#partsPill"), true);
  const box = await page.locator("#partsPill").boundingBox();
  assert.ok(box.height >= 48, `pill is a 48 px touch target (${box.height})`);
  ctl.fail = () => false;
  await page.click("#partsPill");
  await page.waitForSelector(".page[data-page-number='300'] canvas", { timeout: 15000 });
  await page.waitForSelector("#partsPill", { state: "hidden", timeout: 5000 });
  assert.ok(!served.includes("full"), "recovered by parts, no whole-file read");
  assert.deepEqual(errors, []);
  await ctx.close();
});

for (const [what, change] of [["length", (c) => (c.total = 123456)], ["content at the same length", (c) => (c.version = "v2")]]) {
  test(`android: a file whose ${what} changes while reading is not mixed in`, { skip }, async () => {
    const { ctx, page, ctl } = await androidWithDoc();
    await page.waitForSelector(".page[data-page-number='1'] canvas", { timeout: 20000 });
    change(ctl);
    await toPage(page, 300);
    await page.waitForSelector("#toast:not([hidden])", { timeout: 15000 });
    assert.match(await page.textContent("#toastMsg"), /berubah/);
    assert.equal(await page.isVisible("#partsPill"), false, "nothing to retry for a changed file");
    await ctx.close();
  });
}

test("android: a file whose size the provider did not give is still read by parts", { skip }, async () => {
  const { ctx, page, logs, served } = await androidWithDoc(0, { size: 0 });
  await page.waitForFunction(() => window.__baca?.pdf?.numPages === 400, null, { timeout: 20000 });
  assert.ok(logs.some((l) => /open ok pages=400 host=android partial/.test(l)), logs.join("\n"));
  assert.ok(!served.includes("full"), String(served));
  await ctx.close();
});

test("phone font size (Android fontScale) scales NoTrix's own text, never the PDF's text layer", { skip }, async () => {
  const measure = async (fontScale) => {
    const { ctx, page, errors } = await androidWithDoc(0, { fontScale });
    await page.waitForFunction(() => document.querySelector(".page[data-page-number='1'] .textLayer span"));
    const r = await page.evaluate(() => ({
      fs: getComputedStyle(document.documentElement).getPropertyValue("--fs").trim(),
      large: document.documentElement.classList.contains("fs-large"),
      title: parseFloat(getComputedStyle(document.querySelector(".doc-title")).fontSize),
      pdf: getComputedStyle(document.querySelector(".page[data-page-number='1'] .textLayer span")).fontSize,
    }));
    assert.deepEqual(errors, []);
    await ctx.close();
    return r;
  };
  const one = await measure(undefined), big = await measure(1.3), huge = await measure(3);
  assert.equal(one.fs, "1"); assert.equal(one.large, false);
  assert.equal(big.fs, "1.3"); assert.equal(big.large, true);
  assert.ok(Math.abs(big.title - one.title * 1.3) < 0.6, `UI title ${one.title} -> ${big.title}`);
  assert.equal(big.pdf, one.pdf, "PDF text layer must not change with the phone font size");
  assert.equal(huge.fs, "1.6", "capped so the bars still fit");
});

// Round 3 (GPT G46): at the largest UI text (phone at 200 %, clamped to 1.6) on a narrow 360 px phone, the reader's
// title stayed above its fixed 56 px bar and "Hitam" left the screen in the view sheet. Nothing may be cut off there.
test("largest UI text on a 360 px phone: top bar and view sheet keep every label whole", { skip }, async () => {
  const { ctx, page, errors } = await androidWithDoc(0, { fontScale: 2, width: 360 });
  await page.waitForSelector(".page[data-page-number='1'] canvas");
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--fs").trim()), "1.6");
  await page.evaluate(() => document.getElementById("moreBtn").click());
  await page.waitForSelector("#viewSheet:not([hidden])");
  await page.waitForTimeout(400); // sheet slide-in
  const cut = await page.evaluate(() => {
    const out = [];
    const within = (r, b) => r.top >= b.top - 1 && r.bottom <= b.bottom + 1 && r.left >= b.left - 1 && r.right <= b.right + 1;
    const bar = document.querySelector("#reader .top-bar").getBoundingClientRect();
    for (const id of ["docTitle", "docSub"]) if (!within(document.getElementById(id).getBoundingClientRect(), bar)) out.push(`#${id} outside the top bar`);
    const sheet = document.getElementById("viewSheet").getBoundingClientRect();
    const screen = { top: -1e9, bottom: 1e9, left: 0, right: innerWidth };
    for (const e of document.querySelectorAll("#viewSheet button, #viewSheet span, #viewSheet b, #viewSheet h3")) {
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height || !e.textContent.trim()) continue;
      if (!within(r, screen) || r.left < sheet.left - 1 || r.right > sheet.right + 1) out.push(`"${e.textContent.trim()}" off the sheet`);
      else if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).textOverflow !== "ellipsis") out.push(`"${e.textContent.trim()}" cut (${e.scrollWidth} > ${e.clientWidth})`);
    }
    return out;
  });
  assert.deepEqual(cut, []);
  assert.deepEqual(errors, []);
  await ctx.close();
});

// Round-2 review M18: every control can be hit across 48x48 CSS px, and text meets WCAG AA contrast in all themes.
const uiAudit = (page) => page.evaluate(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth && !e.closest("[hidden]"); };
  const op = (e) => { for (let n = e; n; n = n.parentElement) if (+getComputedStyle(n).opacity < 0.05 || getComputedStyle(n).visibility === "hidden") return false; return true; };
  const name = (e) => (e.id ? "#" + e.id : e.tagName.toLowerCase() + "." + String(e.className).split(" ")[0]) + " " + (e.getAttribute("aria-label") || e.textContent.trim().slice(0, 16));
  const small = [], low = [];
  for (const e of document.querySelectorAll("button, a[href], input, select, [role=tab]")) {
    if (!vis(e) || !op(e) || e.closest(".pdfViewer")) continue;
    const r = e.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, owner = e.closest("label") || e;
    const hit = (x, y) => { const h = document.elementFromPoint(x, y); return h && (owner === h || owner.contains(h)); };
    if (!hit(Math.min(Math.max(cx, 0), innerWidth - 1), Math.min(Math.max(cy, 0), innerHeight - 1))) continue; // under a sheet
    const miss = [[23, 0], [-23, 0], [0, 23], [0, -23]].filter(([dx, dy]) => { const x = cx + dx, y = cy + dy;
      return x >= 0 && y >= 0 && x < innerWidth && y < innerHeight && !hit(x, y); });
    if (miss.length) small.push(`${name(e)} ${Math.round(r.width)}x${Math.round(r.height)}`);
  }
  const lum = (c) => { const m = c.match(/[\d.]+/g).map(Number); const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return [0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]), m[3] ?? 1]; };
  const bgOf = (e) => { for (let n = e; n; n = n.parentElement) { const c = getComputedStyle(n).backgroundColor; const a = (c.match(/[\d.]+/g) || []).map(Number);
    if (a.length && (a[3] ?? 1) > 0.85) return c; } return getComputedStyle(document.body).backgroundColor; };
  for (const e of document.querySelectorAll("body *")) {
    if (!vis(e) || !op(e) || e.closest(".pdfViewer, svg, .cover, .hero-cover")) continue;
    if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    const cs = getComputedStyle(e); const [lf, af] = lum(cs.color); if (af < 0.95) continue;
    const [lb] = lum(bgOf(e)); const ratio = (Math.max(lf, lb) + 0.05) / (Math.min(lf, lb) + 0.05);
    const size = parseFloat(cs.fontSize), need = size >= 24 || (+cs.fontWeight >= 600 && size >= 18.66) ? 3 : 4.5;
    if (ratio < need - 0.005) low.push(`${name(e)} ${ratio.toFixed(2)}`);
  }
  return { small, low };
});

test("tap targets >= 48 px and text contrast >= WCAG AA on the shelf, reader and edit bar, in all four themes", { skip }, async () => {
  const { ctx, page, errors } = await phone(360, 760);
  await openFile(page, "kunci.pdf"); await page.waitForSelector("#pwDlg[open]"); await page.click("#pwDlg [data-cancel]");
  await openBook(page);
  await page.click("#backBtn"); await page.waitForSelector("#recentList .recent");
  const problems = [];
  const check = async (where) => {
    for (const th of ["terang", "sepia", "malam", "hitam"]) {
      await page.evaluate((th) => (document.documentElement.dataset.theme = th), th);
      const r = await uiAudit(page);
      if (th === "terang") problems.push(...r.small.map((x) => `${where}: small ${x}`));
      problems.push(...r.low.map((x) => `${where} ${th}: contrast ${x}`));
    }
  };
  await check("shelf");
  await page.click("#recentList .recent-main"); await page.waitForSelector(".page[data-page-number='1'] canvas");
  await check("reader");
  await page.evaluate(() => document.getElementById("editBtn").click()); await page.waitForSelector("#editBar:not([hidden])");
  await check("edit");
  assert.deepEqual(problems, []);
  assert.deepEqual(errors, []);
  await ctx.close();
});
