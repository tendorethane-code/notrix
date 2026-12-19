// "Halaman": every page as a small picture; tap one to jump there. Pictures are drawn lazily, only the
// ones on screen, one at a time, and kept for the open document.
import { $, openSheet, closeSheets } from "./ui.js";

export function initGrid(app) {
  const { R } = app;
  let cache = new Map(); // page -> object URL
  let cacheFor = null;
  let observer = null;
  const queue = [];
  let busy = false;

  function reset() {
    for (const u of cache.values()) URL.revokeObjectURL(u);
    cache = new Map();
    queue.length = 0;
  }

  async function pump() {
    if (busy) return;
    busy = true;
    try {
      while (queue.length && !$("gridSheet").hidden) {
        const { n, img } = queue.pop(); // most recently seen first
        if (!img.isConnected || img.src) continue;
        const url = cache.get(n) || (await draw(n));
        if (url && img.isConnected) img.src = url;
      }
    } finally {
      busy = false;
    }
  }

  async function draw(n) {
    const pdf = R.pdf;
    if (!pdf) return null;
    try {
      const page = await pdf.getPage(n);
      const vp1 = page.getViewport({ scale: 1, rotation: (page.rotate + (R.viewer.pagesRotation || 0)) % 360 });
      const w = Math.round(Math.min(2, devicePixelRatio || 1) * 120);
      const vp = page.getViewport({ scale: w / vp1.width, rotation: vp1.rotation });
      const c = document.createElement("canvas");
      c.width = Math.round(vp.width);
      c.height = Math.round(vp.height);
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: ctx, canvas: c, viewport: vp, intent: "display" }).promise;
      if (pdf !== R.pdf) return null;
      const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.8));
      const url = URL.createObjectURL(blob);
      cache.set(n, url);
      return url;
    } catch (e) {
      console.warn("BACA grid thumb failed", n, e?.message);
      return null;
    }
  }

  function open() {
    if (!R.pdf) return;
    if (cacheFor !== R.pdf) {
      reset();
      cacheFor = R.pdf;
    }
    const pages = R.pdf.numPages;
    const cur = R.viewer.currentPageNumber;
    const marks = new Set(R.st?.bookmarks || []);
    $("gridInfo").textContent = `${pages} halaman`;
    const ol = $("gridList");
    ol.replaceChildren();
    observer?.disconnect();
    observer = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        observer.unobserve(e.target);
        const img = e.target.querySelector("img");
        queue.push({ n: +e.target.dataset.n, img });
      }
      pump();
    }, { root: $("gridSheet").querySelector(".sheet-body"), rootMargin: "300px 0px" });
    const frag = document.createDocumentFragment();
    for (let n = 1; n <= pages; n++) {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.className = "pg" + (n === cur ? " current" : "");
      b.dataset.n = n;
      const box = document.createElement("span");
      box.className = "pg-img";
      const vp = R.viewer.getPageView(n - 1)?.viewport;
      if (vp) box.style.setProperty("--ar", (vp.width / vp.height).toFixed(4));
      const img = document.createElement("img");
      img.alt = "";
      box.append(img);
      if (marks.has(n)) box.insertAdjacentHTML("beforeend", `<svg class="mark"><use href="#i-bookmark"/></svg>`);
      const label = document.createElement("span");
      label.textContent = n;
      b.append(box, label);
      b.addEventListener("click", () => {
        closeSheets();
        R.viewer.currentPageNumber = n;
        app.showBars(false);
      });
      li.append(b);
      frag.append(li);
    }
    ol.append(frag);
    ol.querySelectorAll(".pg").forEach((b) => observer.observe(b));
    openSheet("gridSheet", () => observer?.disconnect());
    requestAnimationFrame(() => ol.querySelector(".pg.current")?.scrollIntoView({ block: "center" }));
  }

  $("gridBtn").addEventListener("click", open);
  $("gridClose").addEventListener("click", closeSheets);
  return { open, reset };
}
