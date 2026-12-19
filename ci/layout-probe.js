// Runs inside NoTrix's WebView (see cdp.mjs) after buku.pdf opens: page and canvas boxes, scroll extent, animation
// frames per second and whether the canvas has ink. The smoke test checks the geometry (run 50439655845: pages 0 px
// tall on WebView 124, canvas at pixel size on WebView 113, both missed by the screen-spread check).
(async () => {
  const c = document.getElementById("viewerContainer");
  const rafPerSec = await new Promise((done) => {
    let n = 0;
    const t0 = performance.now();
    const f = () => (++n, performance.now() - t0 < 1000 ? requestAnimationFrame(f) : done(n));
    requestAnimationFrame(f);
    setTimeout(() => done(n), 2500);
  });
  const cv = document.querySelector(".page canvas");
  let canvasSpread = null;
  if (cv) {
    const x = document.createElement("canvas");
    x.width = x.height = 64;
    const g = x.getContext("2d");
    g.drawImage(cv, 0, 0, 64, 64);
    const d = g.getImageData(0, 0, 64, 64).data;
    let s = 0, ss = 0;
    for (let i = 0; i < d.length; i += 4) (s += d[i]), (ss += d[i] * d[i]);
    const m = s / 4096;
    canvasSpread = Math.round(Math.sqrt(Math.max(0, ss / 4096 - m * m)) * 10) / 10;
  }
  const before = c.scrollTop;
  c.scrollBy({ top: 300 }); // instant, not smooth: works without animation frames
  await new Promise((r) => setTimeout(r, 300));
  const after = c.scrollTop;
  c.scrollTop = before;
  const r = (el) => el && el.getBoundingClientRect();
  const pg = document.querySelector(".page");
  const box = (el) => el && [Math.round(r(el).width), Math.round(r(el).height)];
  return {
    inner: [innerWidth, innerHeight], dpr: devicePixelRatio, visibility: document.visibilityState,
    container: { client: c.clientHeight, scroll: c.scrollHeight, rect: r(c) && [r(c).top, r(c).height] },
    rafPerSec, canvas: cv && [cv.width, cv.height, cv.style.width || getComputedStyle(cv).width], canvasSpread,
    page: box(pg), canvasBox: box(cv), containerWidth: c.clientWidth,
    roundSupported: CSS.supports("width", "round(down, 1px, 1px)"),
    instantScroll: [before, after], readerHidden: document.getElementById("reader")?.hidden,
    insets: [getComputedStyle(document.documentElement).getPropertyValue("--inset-top"), getComputedStyle(document.documentElement).getPropertyValue("--inset-bottom")],
  };
})()
