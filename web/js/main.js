// Baca: reader + wiring, on top of PDF.js components (PDFViewer, PDFFindController, PDFLinkService).
// Home screen: library.js. Tools: pagegrid.js (Halaman), annotate.js (Coret), speak.js (Dengar),
// autoscroll.js (Gulir otomatis). Shared UI helpers: ui.js. Pure logic: logic.js.
import "./polyfills.js";
import {
  sanitizeSettings, effectiveTheme, isDarkTheme, keepsPageColors, uiFontScale, parsePageInput, percent, humanSize,
  displayName, toggleBookmark, doubleTapTarget, flattenOutline, clampPage, lowerCssRound,
} from "./logic.js";
import { createHost } from "./host.js";
import { partsTransport } from "./parts.js";
import { $, store, toast, openSheet, closeSheets, showMenu } from "./ui.js";
import { initLibrary } from "./library.js";
import { initGrid } from "./pagegrid.js";
import { initAnnotate } from "./annotate.js";
import { initSpeak } from "./speak.js";
import { initAuto } from "./autoscroll.js";

const html = document.documentElement;
const VENDOR = new URL("../vendor/pdfjs/", import.meta.url).href;

const settings = sanitizeSettings(store.get("settings"));
const saveSettings = () => store.set("settings", settings);

// ---------- host (Android shell or browser) ----------
const host = createHost(onHostEvent);
document.body.classList.toggle("is-android", host.kind === "android");

function onHostEvent(ev) {
  if (!ev || typeof ev !== "object") return;
  if (ev.type === "open" && ev.doc?.id) openDoc(ev.doc);
  else if (ev.type === "system") {
    systemDark = !!ev.dark;
    if ("fontScale" in ev) setFontScale(ev.fontScale);
    if (settings.theme === "auto") applyTheme();
  }
  else if (ev.type === "volume") volumeStep(ev.dir > 0 ? 1 : -1);
  else if (ev.type === "insets") setInsets(ev);
  else if (ev.type === "resume" && !R.pdf) library.render();
}

function setInsets({ top = 0, bottom = 0 }) {
  html.style.setProperty("--inset-top", `${Math.max(0, +top || 0)}px`);
  html.style.setProperty("--inset-bottom", `${Math.max(0, +bottom || 0)}px`);
}

// ---------- PDF.js, loaded once in the background ----------
let libP = null;
function loadLib() {
  if (!libP) libP = (async () => {
    const pdfjsLib = await import(VENDOR + "pdf.min.mjs");
    globalThis.pdfjsLib = pdfjsLib;
    const viewerLib = await import(VENDOR + "pdf_viewer.mjs");
    pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("./pdf-worker.mjs", import.meta.url).href;
    return { pdfjsLib, V: viewerLib };
  })();
  return libP;
}

// ---------- reader state ----------
const R = {
  lib: null,
  eventBus: null,
  viewer: null,
  linkService: null,
  find: null,
  task: null,
  pdf: null,
  doc: null, // { id, name, size, external? }
  fp: null, // fingerprint: key for position + bookmarks (survives renames/copies)
  st: null, // per-document state
  outline: [],
  outlinePages: [],
  opening: 0,
};
window.__baca = R; // for tests and debugging

const container = $("viewerContainer");
const readerEl = $("reader");

// ---------- the pieces, sharing one small "app" interface ----------
const app = {
  R, host, settings, saveSettings,
  openDoc: (doc) => openDoc(doc),
  reopen: (doc) => reopen(doc),
  showBars: (on) => showBars(on),
  closeSheets: () => closeSheets(),
  closeFind: () => closeFind(),
  setMode: (m) => setMode(m),
  stopFloats: () => (speak.stop(), auto.stop()),
  floatsChanged: () => readerEl.classList.toggle("has-float", speak.active || auto.active),
  onSpeaking: (on) => host.setVolumeKeys(!on && !!R.pdf && settings.volumeKeys),
};
const library = initLibrary(app);
const grid = initGrid(app);
const annot = initAnnotate(app);
const speak = initSpeak(app);
const auto = initAuto(app);
Object.assign(R, { annot, speak, auto, grid });

// PDF.js 6 sizes every page layer with an inline `round(down, <size>, var(--scale-round-x))`. A WebView older than
// 125 has no CSS round(): the declaration (it contains var(), so it is only rejected when computed) leaves the page
// 0 px tall, nothing shows and nothing scrolls (WebView 124, Android 15 emulator). There, rewrite it as calc(<size>):
// the same size without the snapping to whole device pixels. Newer WebViews are left alone.
function fixCssRound(root) {
  if (globalThis.CSS?.supports?.("width", "round(down, 1px, 1px)")) return false;
  const fix = (el) => {
    const st = el.getAttribute?.("style");
    if (st && st.includes("round(")) el.setAttribute("style", lowerCssRound(st));
  };
  const fixTree = (n) => {
    if (n.nodeType !== 1) return;
    fix(n);
    n.querySelectorAll('[style*="round("]').forEach(fix);
  };
  fixTree(root);
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === "attributes") fix(m.target);
      else m.addedNodes.forEach(fixTree);
    }
  }).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["style"] });
  console.info("BACA css round() lowered to calc()");
  return true;
}

function setupViewer(lib) {
  if (R.viewer) return;
  fixCssRound($("viewer"));
  const { V, pdfjsLib } = lib;
  const eventBus = new V.EventBus();
  const linkService = new V.PDFLinkService({
    eventBus,
    externalLinkTarget: V.LinkTarget.BLANK,
    externalLinkRel: "noopener noreferrer nofollow",
  });
  const find = new V.PDFFindController({ eventBus, linkService });
  annot.attach(eventBus);
  const viewer = new V.PDFViewer({
    container,
    viewer: $("viewer"),
    eventBus,
    linkService,
    findController: find,
    removePageBorders: true,
    textLayerMode: 1,
    annotationMode: pdfjsLib.AnnotationMode.ENABLE_FORMS,
    // Phones: cap canvas memory; zoomed-in areas use PDF.js's sharper "detail" canvas.
    maxCanvasPixels: 2 ** 24,
    supportsPinchToZoom: true,
    // Annotation tools (stabilo, pena, teks) from PDF.js; off until the user picks a tool.
    annotationEditorMode: pdfjsLib.AnnotationEditorType.NONE,
    annotationEditorHighlightColors: "kuning=#FFE45C,hijau=#7CE38B,biru=#6FC3FF,merah=#FF7A90,ungu=#C49BFF",
    enableHighlightFloatingButton: true,
  });
  linkService.setViewer(viewer);
  countVisibleTopToBottom(viewer, V);
  Object.assign(R, { lib, eventBus, viewer, linkService, find });

  eventBus.on("pagesinit", onPagesInit);
  eventBus.on("pagechanging", ({ pageNumber }) => onPageChange(pageNumber));
  eventBus.on("updateviewarea", ({ location }) => onViewArea(location));
  eventBus.on("pagerendered", ({ pageNumber }) => {
    if (pageNumber === R.viewer.currentPageNumber && !R.firstRendered) {
      R.firstRendered = true;
      console.info(`BACA rendered page ${pageNumber} of ${R.pdf?.numPages}`);
      noteOpenTime();
    }
  });
  eventBus.on("updatefindmatchescount", ({ matchesCount }) => showFindCount(matchesCount));
  eventBus.on("updatefindcontrolstate", ({ state, matchesCount }) => {
    if (state === lib.V.FindState.NOT_FOUND) $("findCount").textContent = "0";
    else if (matchesCount) showFindCount(matchesCount);
    if (state === lib.V.FindState.FOUND || state === lib.V.FindState.WRAPPED) keepMatchVisible();
  });

  // Pinch to zoom (same accumulation as Firefox's PDF viewer: CSS-scales while pinching, re-renders after).
  let unused = 1;
  const accumulate = (prev, factor) => {
    if (factor === 1) return 1;
    if ((unused > 1 && factor < 1) || (unused < 1 && factor > 1)) unused = 1;
    const nf = Math.floor(prev * factor * unused * 100) / (100 * prev);
    unused = factor / nf;
    return nf;
  };
  try {
    new pdfjsLib.TouchManager({
      container,
      isPinchingDisabled: () => !R.pdf,
      isPinchingStopped: () => !!document.querySelector(".sheet:not([hidden])"),
      onPinchStart: () => {
        unused = 1;
        R.pinching = true;
        cancelTap();
      },
      onPinching: (origin, prevDistance, distance) => {
        const f = accumulate(viewer.currentScale, distance / prevDistance);
        if (f !== 1) viewer.updateScale({ drawingDelay: 400, scaleFactor: f, origin });
      },
      onPinchEnd: () => {
        unused = 1;
        setTimeout(() => (R.pinching = false), 50);
      },
      signal: new AbortController().signal,
    });
  } catch (e) {
    console.warn("BACA pinch zoom unavailable", e?.message); // very old WebView: reading still works
  }
}

// ---------- open / close ----------
// Any unexpected failure while opening ends with a message, never an endless "Membuka…".
async function openDoc(doc) {
  if (R.doc && R.doc.id !== doc.id && !(await annot.confirmLeave())) return;
  try {
    await openDocInner(doc);
  } catch (e) {
    console.error("BACA open crashed", e?.name, e?.message);
    failOpen(oldWebView()
      ? `WebView di HP ini terlalu lama (${boot.webview}). Update "Android System WebView" di Play Store.`
      : "Gagal membuka file ini. Coba lagi, atau buka dari aplikasi asalnya.");
  }
}

/** After saving annotations: open the saved file, keeping the reading position. */
let carryState = null;
async function reopen(doc) {
  carryState = R.st ? { ...R.st } : null;
  const k = "doc:" + doc.id;
  store.set(k, { ...store.get(k, {}), thumb: null }); // page 1 may show the new marks
  await openDocInner({ ...doc, external: R.doc?.external });
}

async function openDocInner(doc) {
  const my = ++R.opening;
  $("partsPill").hidden = true;
  closeSheets();
  closeFind();
  annot.leave();
  app.stopFloats();
  showScreen("reader");
  $("docTitle").textContent = displayName(doc.name);
  $("docSub").textContent = "Membuka…";
  setLoad(0.02);
  showBars(true);

  let lib;
  try {
    lib = await loadLib();
  } catch (e) {
    console.error("BACA pdf.js failed to load", e);
    return failOpen(oldWebView()
      ? `Mesin PDF gagal dimuat: "Android System WebView" di HP ini versi lama (${boot.webview}). Update dulu di Play Store.`
      : "Mesin PDF gagal dimuat. Tutup lalu buka lagi aplikasinya.");
  }
  if (my !== R.opening) return;
  setupViewer(lib);
  await closeDoc();
  if (my !== R.opening) return;
  R.doc = doc;

  let src;
  try {
    src = await host.source(doc);
  } catch {
    return failOpen("File ini udah nggak bisa dibuka dari sini (dipindah atau dihapus). Buka lagi dari file aslinya.");
  }
  // Big files on Android: load only the parts being read (parts.js explains why not HTTP Range) instead of
  // the whole file into memory. Small files stream in one go, which is faster for them.
  // By parts when the file is big, and also when its size is unknown (provider gave none): the first part tells
  // the real length; reading an unknown-size file whole could hold hundreds of MB in memory (GPT round 2, G30).
  const known = doc.size > 0;
  let partial = host.kind === "android" && !!src.url && (!known || doc.size > (boot.rangeFrom || 16e6));
  const load = async (byParts) => {
    let partFailed = null;
    let opened = false;
    let changed = false;
    const failed = new Promise((_, reject) => (partFailed = reject));
    // After the document opened, PDF.js just waits for a missing part (the page stays blank): a toast says so
    // and the "Coba lagi" pill stays on screen until every failed part arrived. A file that changed while
    // reading cannot be fixed by asking again: it has to be opened again.
    const tellAfterOpen = (e) => {
      if (my !== R.opening) return;
      if (e?.changed || changed) toast("File ini berubah waktu dibaca. Buka lagi dari asalnya.", 6000);
      else if (range?.failedCount) toast("Sebagian halaman gagal dibaca.", 6000, { label: "Coba lagi", run: () => range.retryFailed() });
    };
    const onPartFail = (e) => {
      console.warn("BACA part failed", e?.message);
      if (e?.changed) changed = true;
      if (!opened) return partFailed(e); // while opening: the whole-file fallback below takes over
      tellAfterOpen(e);
    };
    const range = byParts
      ? await partsTransport(lib.pdfjsLib, src.url, { onFail: onPartFail, onChange: (n) => opened && my === R.opening && showPartsPill(n, range) })
      : null;
    if (my !== R.opening) throw new Error("superseded");
    const task = lib.pdfjsLib.getDocument({
      ...(range ? { range } : src),
      // By parts: 64 KB chunks fetched by parts.js. Otherwise one stream of the whole file, no ranges.
      ...(byParts ? { disableStream: true, disableAutoFetch: true } : { disableRange: host.kind === "android" }),
      cMapUrl: VENDOR + "cmaps/",
      cMapPacked: true,
      standardFontDataUrl: VENDOR + "standard_fonts/",
      wasmUrl: VENDOR + "wasm/",
      iccUrl: VENDOR + "iccs/",
      enableXfa: true,
    });
    R.task = task;
    task.onProgress = ({ loaded, total }) => {
      if (my === R.opening && total > 0) setLoad(Math.min(0.98, loaded / total));
    };
    task.onPassword = (update, reason) => {
      askPassword(reason === lib.pdfjsLib.PasswordResponses.INCORRECT_PASSWORD).then((pw) => {
        if (pw == null) {
          task.destroy();
          goHome(true);
        } else update(pw);
      });
    };
    failed.catch(() => {});
    return Promise.race([task.promise, failed]).then((pdf) => {
      opened = true;
      // A part that failed in the instant between PDF.js opening and this line is not lost (Gemini round 2, M15).
      if (range?.failedCount || changed) (showPartsPill(range.failedCount, range), tellAfterOpen(null));
      return pdf;
    });
  };
  const missing = (e) => e?.name === "MissingPDFException" || e?.status === 404 || /404|Missing/i.test(e?.message || "");

  let pdf;
  try {
    pdf = await load(partial);
  } catch (e) {
    if (my !== R.opening) return;
    console.warn("BACA open failed", e?.name, e?.message);
    if (e?.name === "PasswordException") return; // cancelled by the user
    // Loading by parts failed: read the whole file instead. Slower for big files, but the file opens.
    if (partial && !missing(e) && e?.name !== "InvalidPDFException") {
      console.warn("BACA range loading failed, reading the whole file");
      const old = R.task;
      R.task = null;
      await old?.destroy().catch(() => {}); // PDF.js: let the old worker go before starting another
      if (my !== R.opening) return;
      partial = false;
      try {
        pdf = await load(false);
      } catch (e2) {
        if (my !== R.opening) return;
        console.warn("BACA open failed again", e2?.name, e2?.message);
        if (e2?.name === "PasswordException") return;
        return failOpen(missing(e2) ? "File ini udah nggak ada atau izinnya habis. Buka lagi dari WhatsApp / File Manager." : "File ini bukan PDF atau rusak.");
      }
    } else {
      return failOpen(
        missing(e)
          ? "File ini udah nggak ada atau izinnya habis. Buka lagi dari WhatsApp / File Manager."
          : "File ini bukan PDF atau rusak."
      );
    }
  }
  if (my !== R.opening) {
    pdf.destroy();
    return;
  }
  R.pdf = pdf;
  R.fp = pdf.fingerprints?.[0] || doc.id;
  const saved = store.get("fp:" + R.fp, null);
  R.st = { page: 1, scale: null, top: null, left: null, bookmarks: [], rotation: 0, ...(saved || carryState || {}) };
  carryState = null;
  R.firstRendered = false;
  console.info(`BACA open ok pages=${pdf.numPages} host=${host.kind}${partial ? " partial" : ""}`);

  $("pageTotal").textContent = pdf.numPages;
  $("pageSlider").max = pdf.numPages;
  annot.onDocument(pdf);
  applyMode(false);
  R.viewer.setDocument(pdf);
  R.linkService.setDocument(pdf, null);
  setReadingFlags(true);
  touchDocMeta({ pages: pdf.numPages });

  pdf.getMetadata().then(({ info }) => {
    const t = (info?.Title || "").trim();
    // Prefer the real title when the file name is junk like "IMG_2031" or "document (3)".
    if (t && t.length > 3 && my === R.opening && /^(img|scan|doc|document|file|download|unduh)?[\s_\-()\d]*$/i.test(displayName(doc.name))) {
      $("docTitle").textContent = t;
    }
  }).catch(() => {});
  pdf.getOutline().then(async (outline) => {
    if (my !== R.opening) return;
    R.outline = flattenOutline(outline || []);
    R.outlinePages = await resolveOutlinePages(pdf, R.outline);
    if (my === R.opening) renderOutline();
  }).catch(() => {});
  setTimeout(() => makeThumb(pdf, doc, my), 900);
}

function failOpen(msg) {
  setLoad(null);
  toast(msg, 4500);
  goHome(true);
}

/**
 * A landscape page in a portrait document is wider than the phone at "pas lebar". PDF.js counts visibility by
 * area, so such a page is never "fully visible" and the page after it becomes the current one (a jump to
 * page 30 showed 31; bookmarks and the page number were off by one). Phone readers count only what is visible
 * top to bottom (the page pans sideways), so do that while scrolling vertically with single pages.
 */
function countVisibleTopToBottom(viewer, V) {
  const byArea = viewer._getVisiblePages.bind(viewer);
  viewer._getVisiblePages = () => {
    const vis = byArea();
    if (viewer.scrollMode !== V.ScrollMode.VERTICAL || viewer.spreadMode !== V.SpreadMode.NONE) return vis;
    if (!vis.views.some((v) => v.widthPercent < 100)) return vis;
    const c = viewer.container;
    const top = c.scrollTop;
    const bottom = top + c.clientHeight;
    for (const v of vis.views) {
      const el = v.view.div;
      const t = el.offsetTop + el.clientTop;
      const h = el.clientHeight || 1;
      const frac = Math.max(0, Math.min(bottom, t + h) - Math.max(top, t)) / h;
      v.percent = frac > 0.999 ? 100 : (frac * 100) | 0;
    }
    vis.views.sort((a, b) => b.percent - a.percent || a.id - b.id);
    return vis;
  };
}

async function closeDoc() {
  $("partsPill").hidden = true;
  if (R.task) {
    const t = R.task;
    R.task = null;
    R.pdf = null;
    R.viewer?.setDocument(null);
    R.linkService?.setDocument(null, null);
    try {
      await t.destroy();
    } catch {}
  }
  R.outline = [];
  R.outlinePages = [];
  renderOutline();
  $("markList").replaceChildren();
}

/** Back to the shelf. force skips the "save your marks?" question (failures, cancelled password). */
async function goHome(force = false) {
  if (!force && !(await annot.confirmLeave())) return;
  R.opening++;
  saveState(true);
  annot.leave();
  app.stopFloats();
  closeDoc();
  R.doc = null;
  closeFind();
  closeSheets();
  setReadingFlags(false);
  showScreen("home");
  library.render();
}

function setReadingFlags(on) {
  document.body.classList.toggle("is-reading", on);
  host.setReading(on);
  host.setKeepAwake(on && settings.keepAwake);
  host.setVolumeKeys(on && settings.volumeKeys);
  host.setLockRotation(on && settings.lockRotation);
  if (!on) host.setImmersive(false);
}

function showScreen(name) {
  $("home").hidden = name !== "home";
  readerEl.hidden = name !== "reader";
  if (host.kind === "web" && name === "reader" && history.state?.reader !== 1) history.pushState({ reader: 1 }, "");
}

// ---------- position memory ----------
function onPagesInit() {
  const v = R.viewer;
  const st = R.st;
  if (st.rotation) v.pagesRotation = st.rotation;
  const pages = R.pdf.numPages;
  const page = clampPage(st.page || 1, pages);
  const paged = settings.mode !== "gulir";
  const defaultScale = paged ? "page-fit" : "auto";
  const scale = paged ? defaultScale : st.scale ?? defaultScale;
  // PDF.js reports numeric zoom in percent (150 = 150%); presets stay strings ("auto", "page-width").
  const zoom = typeof scale === "number" ? scale / 100 : scale;
  if (page > 1 || st.top != null) {
    v.currentScaleValue = zoom;
    if (st.top != null && !paged) {
      v.scrollPageIntoView({ pageNumber: page, destArray: [null, { name: "XYZ" }, st.left ?? 0, st.top, zoom], allowNegativeOffset: true });
    } else v.currentPageNumber = page;
    if (page > 1) toast(`Lanjut dari halaman ${page}`, 1800);
  } else {
    v.currentScaleValue = zoom;
    // Start at the very top so page 1 is not tucked under the top bar.
    container.scrollTop = 0;
    requestAnimationFrame(() => (container.scrollTop = 0));
  }
  setLoad(null);
  onPageChange(v.currentPageNumber);
}

let saveTimer = 0;
function onViewArea(loc) {
  if (!R.pdf || !loc) return;
  R.st.page = loc.pageNumber;
  R.st.scale = loc.scale;
  R.st.top = loc.top;
  R.st.left = loc.left;
  R.st.rotation = loc.rotation || 0;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveState, 400);
  updateScrubber();
}

function saveState(force) {
  if (!R.fp || !R.st || !R.pdf) return;
  clearTimeout(saveTimer);
  store.set("fp:" + R.fp, R.st);
  touchDocMeta({ page: R.st.page });
  if (force === true) host.setKeepAwake(false);
}
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && saveState());
window.addEventListener("pagehide", () => saveState());

/** Small per-file record used by the home screen (thumb, progress, favourite). Keyed by the host's doc id. */
function touchDocMeta(patch) {
  if (!R.doc) return;
  const k = "doc:" + R.doc.id;
  store.set(k, { ...store.get(k, {}), fp: R.fp, ...patch, seen: Date.now() });
}

async function makeThumb(pdf, doc, my) {
  if (my !== R.opening || store.get("doc:" + doc.id, {}).thumb) return;
  try {
    const page = await pdf.getPage(1);
    const vp1 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: 240 / vp1.width });
    const c = document.createElement("canvas");
    c.width = Math.round(vp.width);
    c.height = Math.round(vp.height);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, canvas: c, viewport: vp }).promise;
    const k = "doc:" + doc.id;
    store.set(k, { ...store.get(k, {}), thumb: c.toDataURL("image/jpeg", 0.74) });
  } catch (e) {
    console.warn("BACA thumb failed", e?.message);
  }
}

// ---------- page indicator, slider, bookmarks ----------
function onPageChange(n) {
  if (!R.pdf) return;
  console.debug(`BACA page ${n}`);
  const pages = R.pdf.numPages;
  $("pageNow").textContent = n;
  $("docSub").textContent = `Hal. ${n} / ${pages} · ${percent(n, pages)}%`;
  const sl = $("pageSlider");
  if (!sl.matches(":active")) sl.value = n;
  const marked = R.st.bookmarks.includes(n);
  $("bookmarkBtn").setAttribute("aria-pressed", String(marked));
  const chip = $("pageChip");
  chip.textContent = `${n} / ${pages}`;
  chip.classList.add("show");
  clearTimeout(chip._t);
  chip._t = setTimeout(() => chip.classList.remove("show"), 1200);
  markCurrentOutline(n);
}

$("pageSlider").addEventListener("input", (e) => {
  if (!R.pdf) return;
  const n = +e.target.value;
  $("pageNow").textContent = n;
  cancelAnimationFrame(R.slideRaf);
  R.slideRaf = requestAnimationFrame(() => (R.viewer.currentPageNumber = n));
});

$("bookmarkBtn").addEventListener("click", () => {
  if (!R.pdf) return;
  const n = R.viewer.currentPageNumber;
  R.st.bookmarks = toggleBookmark(R.st.bookmarks, n);
  saveState();
  const on = R.st.bookmarks.includes(n);
  $("bookmarkBtn").setAttribute("aria-pressed", String(on));
  toast(on ? `Halaman ${n} ditandai` : `Tanda halaman ${n} dihapus`, 1400);
});

// ---------- bars, taps, gestures ----------
let barsShown = true;
function showBars(on) {
  barsShown = on;
  readerEl.classList.toggle("bars-hidden", !on);
  if (R.pdf || !on) host.setImmersive(!on);
}

// Only a finger/wheel scroll hides the bars: PDF.js also scrolls by itself (open, zoom, jumps).
let lastScrollTop = 0;
let userScrollUntil = 0;
let touching = false;
const markUser = () => (userScrollUntil = performance.now() + 900);
container.addEventListener("touchstart", () => ((touching = true), markUser()), { passive: true });
container.addEventListener("touchend", () => ((touching = false), markUser()), { passive: true });
container.addEventListener("wheel", markUser, { passive: true });
container.addEventListener("scroll", () => {
  const st = container.scrollTop;
  const dy = st - lastScrollTop;
  lastScrollTop = st;
  const byUser = touching || performance.now() < userScrollUntil;
  if (!byUser) return;
  if (settings.hideBarsOnScroll && barsShown && dy > 14 && !R.pinching && $("findBar").hidden && !annot.editing) showBars(false);
  flashScrubber();
}, { passive: true });

let tap = null; // pending single tap
let lastTap = null;
let down = null;
const pointers = new Set();
function cancelTap() {
  if (tap) clearTimeout(tap.timer);
  tap = null;
  lastTap = null;
}
container.addEventListener("pointerdown", (e) => {
  pointers.add(e.pointerId);
  down = pointers.size === 1 ? { x: e.clientX, y: e.clientY, t: performance.now(), sx: container.scrollLeft, sy: container.scrollTop } : null;
  if (pointers.size > 1) cancelTap();
});
const forget = (e) => pointers.delete(e.pointerId);
container.addEventListener("pointercancel", (e) => (forget(e), (down = null)));
container.addEventListener("pointerup", (e) => {
  forget(e);
  const d = down;
  down = null;
  if (!d || !R.pdf || R.pinching || annot.editing) return;
  const moved = Math.hypot(e.clientX - d.x, e.clientY - d.y) > 12 || Math.abs(container.scrollTop - d.sy) > 4;
  if (moved || performance.now() - d.t > 450) return;
  if (e.target.closest("a, input, textarea, select, button, .annotationLayer section[data-annotation-id] *, .annotationEditorLayer *")) return;
  const sel = window.getSelection();
  if (sel && !sel.isCollapsed) return;

  const now = performance.now();
  if (lastTap && now - lastTap.t < 300 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 40) {
    cancelTap();
    doubleTap(e.clientX, e.clientY);
    return;
  }
  lastTap = { t: now, x: e.clientX, y: e.clientY };
  if (tap) clearTimeout(tap.timer);
  const x = e.clientX;
  tap = { timer: setTimeout(() => ((tap = null), singleTap(x)), 260) };
});

function singleTap(x) {
  if (!R.pdf) return;
  const w = container.clientWidth;
  if (settings.mode !== "gulir" && !isZoomedIn()) {
    if (x < w * 0.28) return R.viewer.previousPage();
    if (x > w * 0.72) return R.viewer.nextPage();
  }
  showBars(!barsShown);
}

function fitWidthScale() {
  const v = R.viewer;
  const pv = v.getPageView(v.currentPageNumber - 1);
  if (!pv) return v.currentScale;
  const cssWidthAt1 = pv.width / pv.scale;
  return container.clientWidth / cssWidthAt1;
}
function isZoomedIn() {
  return R.viewer && R.viewer.currentScale > fitWidthScale() * 1.05;
}

function doubleTap(x, y) {
  const v = R.viewer;
  const f = doubleTapTarget(v.currentScale, fitWidthScale());
  if (f) v.updateScale({ scaleFactor: f, origin: [x, y], drawingDelay: 250 });
  else {
    const page = v.currentPageNumber;
    v.currentScaleValue = settings.mode !== "gulir" ? "page-fit" : "page-width";
    v.currentPageNumber = page;
  }
}

// Swipe left/right in "Per halaman" / "2 halaman".
let swipe = null;
container.addEventListener("touchstart", (e) => {
  swipe = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: performance.now() } : null;
}, { passive: true });
container.addEventListener("touchend", (e) => {
  const s = swipe;
  swipe = null;
  if (!s || !R.pdf || settings.mode === "gulir" || R.pinching || isZoomedIn() || annot.editing) return;
  const t = e.changedTouches[0];
  const dx = t.clientX - s.x;
  const dy = t.clientY - s.y;
  if (Math.abs(dx) > 60 && Math.abs(dy) < 50 && performance.now() - s.t < 600) {
    cancelTap();
    dx < 0 ? R.viewer.nextPage() : R.viewer.previousPage();
  }
}, { passive: true });

// Ctrl + wheel / trackpad pinch on laptops.
container.addEventListener("wheel", (e) => {
  if (!R.pdf || !e.ctrlKey) return;
  e.preventDefault();
  R.viewer.updateScale({ scaleFactor: Math.exp(-e.deltaY / 300), origin: [e.clientX, e.clientY], drawingDelay: 300 });
}, { passive: false });

function volumeStep(dir) {
  console.debug(`BACA volume ${dir} pdf=${!!R.pdf} top=${Math.round(container.scrollTop)}`);
  if (!R.pdf) return;
  if (settings.mode !== "gulir") return dir > 0 ? R.viewer.nextPage() : R.viewer.previousPage();
  container.scrollBy({ top: dir * container.clientHeight * 0.88, behavior: "smooth" });
}

document.addEventListener("keydown", (e) => {
  if (e.target.matches("input, textarea, [contenteditable]")) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f" && R.pdf) {
    e.preventDefault();
    return openFind();
  }
  if (!R.pdf || document.querySelector(".sheet:not([hidden])")) return;
  if (settings.mode !== "gulir" && ["ArrowRight", "PageDown", " "].includes(e.key)) (e.preventDefault(), R.viewer.nextPage());
  else if (settings.mode !== "gulir" && ["ArrowLeft", "PageUp"].includes(e.key)) (e.preventDefault(), R.viewer.previousPage());
  else if (e.key === "Escape") back();
});

// ---------- fast-scroll handle ----------
const scrubber = $("scrubber");
const thumb = $("scrubThumb");
let scrubHide = 0;
function flashScrubber() {
  if (!R.pdf || R.pdf.numPages < 4 || settings.mode !== "gulir" || annot.editing) return;
  scrubber.classList.add("show");
  clearTimeout(scrubHide);
  scrubHide = setTimeout(() => scrubber.classList.remove("show"), 1400);
}
function updateScrubber() {
  const max = container.scrollHeight - container.clientHeight;
  const track = scrubber.clientHeight;
  const f = max > 0 ? container.scrollTop / max : 0;
  thumb.style.transform = `translateY(${Math.round(f * track)}px)`;
  if (scrubber.classList.contains("drag")) $("scrubBubble").textContent = `${R.viewer.currentPageNumber} / ${R.pdf.numPages}`;
}
thumb.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  thumb.setPointerCapture(e.pointerId);
  scrubber.classList.add("drag");
  clearTimeout(scrubHide);
  const move = (ev) => {
    const r = scrubber.getBoundingClientRect();
    const f = Math.min(Math.max((ev.clientY - r.top) / r.height, 0), 1);
    container.scrollTop = f * (container.scrollHeight - container.clientHeight);
    updateScrubber();
  };
  move(e);
  const up = () => {
    scrubber.classList.remove("drag");
    flashScrubber();
    thumb.removeEventListener("pointermove", move);
    thumb.removeEventListener("pointerup", up);
    thumb.removeEventListener("pointercancel", up);
  };
  thumb.addEventListener("pointermove", move);
  thumb.addEventListener("pointerup", up);
  thumb.addEventListener("pointercancel", up);
});

// ---------- find ----------
function openFind() {
  closeSheets();
  annot.leave();
  $("findBar").hidden = false;
  showBars(true);
  $("topBar").hidden = true;
  const i = $("findInput");
  i.focus();
  i.select();
}
function closeFind() {
  if ($("findBar").hidden) return false;
  $("findBar").hidden = true;
  $("topBar").hidden = annot.editing;
  $("findCount").textContent = "";
  R.eventBus?.dispatch("findbarclose", { source: null });
  return true;
}
function doFind(type, findPrevious = false) {
  const query = $("findInput").value.trim();
  if (!R.pdf) return;
  if (!query) return void ($("findCount").textContent = "");
  R.eventBus.dispatch("find", {
    source: null, type, query, caseSensitive: false, entireWord: false,
    highlightAll: true, findPrevious, matchDiacritics: false,
  });
}
// PDF.js scrolls the match to ~50 px from the top: that is under our search bar. Nudge it down.
function keepMatchVisible(tries = 0) {
  requestAnimationFrame(() => {
    const hit = document.querySelector(".textLayer .highlight.selected");
    if (!hit) return tries < 10 && setTimeout(() => keepMatchVisible(tries + 1), 60);
    const barBottom = $("findBar").getBoundingClientRect().bottom;
    const top = hit.getBoundingClientRect().top;
    if (top < barBottom + 12) container.scrollTop -= barBottom + 48 - top;
  });
}
function showFindCount({ current, total }) {
  $("findCount").textContent = total ? `${current}/${total}` : $("findInput").value.trim() ? "…" : "";
}
let findTimer = 0;
$("findInput").addEventListener("input", () => {
  clearTimeout(findTimer);
  findTimer = setTimeout(() => doFind(""), 250);
});
$("findInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    doFind("again", e.shiftKey);
    $("findInput").blur(); // hide the keyboard so results are visible
  }
});
$("findNext").addEventListener("click", () => doFind("again", false));
$("findPrev").addEventListener("click", () => doFind("again", true));
$("findClose").addEventListener("click", closeFind);
$("searchBtn").addEventListener("click", openFind);

// ---------- outline + bookmarks sheet ----------
async function resolveOutlinePages(pdf, rows) {
  const out = [];
  for (const r of rows.slice(0, 600)) {
    try {
      let d = r.dest;
      if (typeof d === "string") d = await pdf.getDestination(d);
      const ref = Array.isArray(d) ? d[0] : null;
      if (ref && typeof ref === "object") out.push((await pdf.getPageIndex(ref)) + 1);
      else if (Number.isInteger(ref)) out.push(ref + 1);
      else out.push(null);
    } catch {
      out.push(null);
    }
  }
  return out;
}

function renderOutline() {
  const ul = $("outlineList");
  ul.replaceChildren();
  if (!R.outline.length) {
    const li = document.createElement("li");
    li.className = "row-empty";
    li.textContent = R.pdf ? "PDF ini nggak punya daftar isi. Pakai Halaman buat lihat semua halaman." : "";
    ul.append(li);
    return;
  }
  R.outline.forEach((row, i) => {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.style.paddingLeft = `${8 + row.depth * 16}px`;
    const t = document.createElement("span");
    t.className = "row-title";
    t.textContent = row.title;
    const p = document.createElement("span");
    p.className = "row-page";
    p.textContent = R.outlinePages[i] ?? "";
    b.append(t, p);
    b.addEventListener("click", () => {
      closeSheets();
      if (row.url) return host.openExternal(row.url);
      if (row.dest) R.linkService.goToDestination(row.dest);
      else if (R.outlinePages[i]) R.viewer.currentPageNumber = R.outlinePages[i];
      showBars(false);
    });
    li.append(b);
    ul.append(li);
  });
  markCurrentOutline(R.viewer?.currentPageNumber || 1);
}

function markCurrentOutline(page) {
  const items = $("outlineList").children;
  let cur = -1;
  R.outlinePages.forEach((p, i) => {
    if (p != null && p <= page) cur = i;
  });
  for (let i = 0; i < items.length; i++) items[i].classList.toggle("current", i === cur);
}

async function renderMarks() {
  const ul = $("markList");
  ul.replaceChildren();
  const marks = R.st?.bookmarks || [];
  if (!marks.length) {
    const li = document.createElement("li");
    li.className = "row-empty";
    li.innerHTML = "Belum ada tanda.<br>Ketuk ikon pita di atas buat menandai halaman.";
    ul.append(li);
    return;
  }
  for (const n of marks) {
    const li = document.createElement("li");
    const b = document.createElement("button");
    const t = document.createElement("span");
    t.className = "row-title";
    t.textContent = `Halaman ${n}`;
    const p = document.createElement("span");
    p.className = "row-page";
    p.textContent = n;
    b.append(t, p);
    b.addEventListener("click", () => {
      closeSheets();
      R.viewer.currentPageNumber = n;
      showBars(false);
    });
    li.append(b);
    ul.append(li);
    // Show the first words of the page instead of just "Halaman N".
    R.pdf.getPage(n).then((pg) => pg.getTextContent()).then((tc) => {
      const s = tc.items.map((x) => x.str).join(" ").replace(/\s+/g, " ").trim();
      if (s) t.textContent = s.slice(0, 80) + (s.length > 80 ? "…" : "");
    }).catch(() => {});
  }
}

function selectTab(name) {
  document.querySelectorAll("#tocSheet .tab").forEach((t) => t.setAttribute("aria-selected", String(t.dataset.tab === name)));
  document.querySelectorAll("#tocSheet [data-pane]").forEach((p) => (p.hidden = p.dataset.pane !== name));
  if (name === "marks") renderMarks();
}
document.querySelectorAll("#tocSheet .tab").forEach((t) => t.addEventListener("click", () => selectTab(t.dataset.tab)));

$("tocBtn").addEventListener("click", () => {
  selectTab(R.outline.length ? "outline" : "marks");
  openSheet("tocSheet");
  const cur = $("outlineList").querySelector(".current");
  cur?.scrollIntoView({ block: "center" });
});

// ---------- view sheet (theme, brightness, mode, zoom, options) ----------
const mql = matchMedia("(prefers-color-scheme: dark)");
let systemDark = mql.matches; // the Android shell overrides this with the phone's real setting
function setFontScale(f) {
  const fs = uiFontScale(f);
  document.documentElement.style.setProperty("--fs", String(fs));
  document.documentElement.classList.toggle("fs-large", fs >= 1.15);
}
function applyTheme() {
  const t = effectiveTheme(settings.theme, systemDark);
  html.dataset.theme = t;
  if (keepsPageColors(settings.theme, systemDark)) html.dataset.pages = "asli";
  else delete html.dataset.pages;
  document.querySelectorAll("#themeRow button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.theme === settings.theme)));
  requestAnimationFrame(() => {
    const color = getComputedStyle(document.body).getPropertyValue("--bg").trim() || "#f6f3ee";
    host.setChrome(isDarkTheme(t), color);
  });
}
mql.addEventListener?.("change", () => {
  if (host.kind === "android") return;
  systemDark = mql.matches;
  if (settings.theme === "auto") applyTheme();
});

function applyMode(changeScale) {
  const paged = settings.mode !== "gulir";
  readerEl.classList.toggle("paged", paged);
  document.querySelectorAll("#modeSeg button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === settings.mode)));
  if (!R.viewer) return;
  const page = R.viewer.currentPageNumber;
  const { ScrollMode, SpreadMode } = R.lib.V;
  R.viewer.scrollMode = paged ? ScrollMode.PAGE : ScrollMode.VERTICAL;
  R.viewer.spreadMode = settings.mode === "dua" ? SpreadMode.ODD : SpreadMode.NONE;
  if (changeScale && R.pdf) {
    R.viewer.currentScaleValue = paged ? "page-fit" : "auto";
    R.viewer.currentPageNumber = page;
  }
}
function setMode(m) {
  if (settings.mode === m) return;
  if (m !== "gulir") auto.stop();
  settings.mode = m;
  saveSettings();
  applyMode(true);
}

function applyBrightness() {
  const v = settings.brightness;
  $("brightAuto").setAttribute("aria-pressed", String(v < 0));
  $("brightness").value = v < 0 ? 100 : v;
  // Android sets the real screen brightness for this app; the browser dims the page instead.
  const native = host.setBrightness(v);
  const dim = $("dim");
  dim.hidden = native || v < 0 || v >= 100;
  dim.style.setProperty("--dim", String(((100 - Math.max(0, v)) / 100) * 0.75));
}

function syncOptions() {
  $("optAwake").checked = settings.keepAwake;
  $("optVolume").checked = settings.volumeKeys;
  $("optHideBars").checked = settings.hideBarsOnScroll;
  $("optLockRot").checked = settings.lockRotation;
}

document.querySelectorAll("#themeRow button").forEach((b) =>
  b.addEventListener("click", () => {
    settings.theme = b.dataset.theme;
    saveSettings();
    applyTheme();
  })
);
document.querySelectorAll("#modeSeg button").forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode)));
document.querySelectorAll("#zoomSeg button").forEach((b) =>
  b.addEventListener("click", () => {
    if (!R.pdf) return;
    const page = R.viewer.currentPageNumber;
    if (b.dataset.zoom === "rotate") R.viewer.pagesRotation = (R.viewer.pagesRotation + 90) % 360;
    else R.viewer.currentScaleValue = b.dataset.zoom;
    R.viewer.currentPageNumber = page;
  })
);
$("brightness").addEventListener("input", (e) => {
  settings.brightness = +e.target.value;
  applyBrightness();
});
$("brightness").addEventListener("change", saveSettings);
$("brightAuto").addEventListener("click", () => {
  settings.brightness = settings.brightness < 0 ? 70 : -1;
  saveSettings();
  applyBrightness();
});
$("optAwake").addEventListener("change", (e) => {
  settings.keepAwake = e.target.checked;
  saveSettings();
  host.setKeepAwake(!!R.pdf && settings.keepAwake);
});
$("optVolume").addEventListener("change", (e) => {
  settings.volumeKeys = e.target.checked;
  saveSettings();
  host.setVolumeKeys(!!R.pdf && settings.volumeKeys && !speak.active);
});
$("optHideBars").addEventListener("change", (e) => {
  settings.hideBarsOnScroll = e.target.checked;
  saveSettings();
});
$("optLockRot").addEventListener("change", (e) => {
  settings.lockRotation = e.target.checked;
  saveSettings();
  host.setLockRotation(!!R.pdf && settings.lockRotation);
  toast(settings.lockRotation ? "Rotasi dikunci di posisi sekarang" : "Rotasi ikut HP lagi", 1600);
});
$("moreBtn").addEventListener("click", () => (syncOptions(), openSheet("viewSheet")));
$("homeSettings").addEventListener("click", () => (syncOptions(), openSheet("viewSheet")));

// Document menu (⋮ in the top bar)
$("docMenuBtn").addEventListener("click", () => {
  if (!R.pdf) return;
  showMenu(null, [
    annot.dirty && { icon: "i-save", label: "Simpan coretan…", run: () => annot.save(false) },
    { icon: "i-grid", label: "Semua halaman", run: () => grid.open() },
    { icon: "i-search", label: "Ke halaman…", run: () => $("pageBtn").click() },
    { icon: "i-rotate", label: "Putar halaman", run: () => ((R.viewer.pagesRotation = (R.viewer.pagesRotation + 90) % 360)) },
    host.canShare && { icon: "i-share", label: "Bagikan file", run: () => host.share(R.doc.id) },
    { icon: "i-info", label: "Info dokumen", run: showInfo },
  ]);
});

async function showInfo() {
  if (!R.pdf) return;
  closeSheets();
  const dl = $("infoList");
  dl.replaceChildren();
  const add = (k, v) => {
    if (!v) return;
    const dt = document.createElement("dt");
    dt.textContent = k;
    const dd = document.createElement("dd");
    dd.textContent = v;
    dl.append(dt, dd);
  };
  let info = {};
  try {
    info = (await R.pdf.getMetadata()).info || {};
  } catch {}
  const date = (s) => {
    try {
      const d = R.lib.pdfjsLib.PDFDateString.toDateObject(s);
      return d ? d.toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" }) : "";
    } catch {
      return "";
    }
  };
  add("File", R.doc?.name);
  add("Judul", info.Title);
  add("Penulis", info.Author);
  add("Halaman", String(R.pdf.numPages));
  add("Ukuran", humanSize(R.doc?.size));
  add("Dibuat", date(info.CreationDate));
  add("Dibuat pakai", [info.Creator, info.Producer].filter(Boolean).join(" / "));
  add("Versi PDF", info.PDFFormatVersion);
  $("infoDlg").showModal();
}

// ---------- go to page, password ----------
$("pageBtn").addEventListener("click", () => {
  if (!R.pdf) return;
  const d = $("gotoDlg");
  const i = $("gotoInput");
  i.value = "";
  $("gotoHint").textContent = `Halaman 1–${R.pdf.numPages}, atau persen (mis. 50%)`;
  d.showModal();
  setTimeout(() => i.focus(), 30);
});
$("gotoDlg").addEventListener("close", () => {
  if ($("gotoDlg").returnValue !== "ok" || !R.pdf) return;
  const n = parsePageInput($("gotoInput").value, R.pdf.numPages);
  if (n) {
    R.viewer.currentPageNumber = n;
    showBars(false);
  }
});

function askPassword(wrong) {
  return new Promise((resolve) => {
    const d = $("pwDlg");
    $("pwMsg").textContent = wrong ? "Password salah, coba lagi." : "Masukin password-nya.";
    $("pwInput").value = "";
    setLoad(null);
    d.showModal();
    setTimeout(() => $("pwInput").focus(), 30);
    d.addEventListener("close", () => resolve(d.returnValue === "ok" ? $("pwInput").value : null), { once: true });
  });
}

function setLoad(f) {
  const bar = $("loadBar");
  if (f == null) return void (bar.hidden = true);
  bar.hidden = false;
  bar.firstElementChild.style.width = `${Math.round(f * 100)}%`;
}

// ---------- back ----------
function back() {
  const open = document.querySelector("dialog[open]");
  if (open) return open.close("cancel"), true;
  if (closeSheets()) return true;
  if (closeFind()) return true;
  if (annot.editing) return annot.leave(), true;
  if (!readerEl.hidden) {
    // Opened from WhatsApp / Files: back returns there (the shell moves the app to the background).
    if (R.doc?.external && host.kind === "android") {
      if (annot.dirty) {
        annot.confirmLeave().then((ok) => ok && (saveState(), app.stopFloats(), host.exit()));
        return true;
      }
      saveState();
      app.stopFloats();
      return false;
    }
    goHome();
    return true;
  }
  if (library.closeSearch()) return true;
  return false;
}
window.Baca = { back: () => back() };
$("backBtn").addEventListener("click", () => (host.kind === "web" && history.state?.reader === 1 ? history.back() : goHome()));
window.addEventListener("popstate", () => {
  if (!back() && !readerEl.hidden) goHome();
});
window.addEventListener("beforeunload", (e) => {
  if (annot.dirty) e.preventDefault();
});

$("openBtn").addEventListener("click", () => host.pick());

// ---------- start ----------
const boot = host.ready() || {};
// Lowest WebView we let through; keep in sync with index.html. Verified on 113 (CI emulator) and current.
const MIN_WEBVIEW = 110;
function oldWebView() {
  const major = parseInt(String(boot.webview || "").split(".")[0], 10);
  return Number.isFinite(major) && major < MIN_WEBVIEW;
}
if (typeof boot.systemDark === "boolean") systemDark = boot.systemDark;
if ("fontScale" in boot) setFontScale(boot.fontScale);
if (boot.insets) setInsets(boot.insets);
$("appVer").textContent = boot.version ? `v${boot.version}` : "";
showOpenTime();

// ---------- parts that failed after opening: a pill that stays until they are read (GPT round 2, G29) ----------
function showPartsPill(n, range) {
  const pill = $("partsPill");
  pill.hidden = !n;
  pill.onclick = n ? () => range.retryFailed() : null;
}

// ---------- how fast a tapped file shows (the owner's main wish; shown under "Tentang" to report back) ----------
// The shell sends tapAt with a document opened from another app: when the intent arrived, or for a cold start
// when the process started. Measured to the first drawn page, on the device's wall clock.
function noteOpenTime() {
  const d = R.doc;
  if (!d?.tapAt) return;
  const ms = Date.now() - d.tapAt;
  d.tapAt = 0; // once per tap
  if (!(ms > 0 && ms < 120000)) return;
  const rec = { ms, cold: !!d.cold, mb: Math.round(((d.size || 0) / 1048576) * 10) / 10, pages: R.pdf?.numPages || 0, at: Date.now() };
  console.info(`BACA first page ms=${ms} cold=${rec.cold} mb=${rec.mb}`);
  store.set("lastOpen", rec);
  showOpenTime();
}

function showOpenTime() {
  const r = store.get("lastOpen", null);
  const el = $("openTime");
  if (!el) return;
  el.textContent = r
    ? `Buka terakhir: ${(r.ms / 1000).toFixed(2).replace(".", ",")} dtk dari ketuk file sampai halaman 1 (${r.cold ? "app baru nyala" : "app sudah nyala"}, ${String(r.mb).replace(".", ",")} MB, ${r.pages} hal.)` +
      (boot.webview ? ` · WebView ${boot.webview}` : "")
    : boot.webview ? `WebView ${boot.webview}` : "";
}
applyTheme();
applyMode(false);
applyBrightness();
syncOptions();
library.render();
if (boot.pending?.id) openDoc(boot.pending);
// Warm up PDF.js right away so the first open is fast.
setTimeout(() => loadLib().catch((e) => console.error("BACA preload failed", e)), 30);
