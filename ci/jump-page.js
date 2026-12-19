// Runs inside NoTrix's WebView (see cdp.mjs): jumps to page 300 of the open document and waits for it to be drawn.
// Used after the background copy of a shared file finished, so its parts come from the copy (0.3.0).
(async () => {
  const R = window.__baca;
  if (!R?.pdf) return { error: "no document" };
  R.viewer.currentPageNumber = 300;
  for (let t = 0; t < 15000; t += 250) {
    if (document.querySelector(".page[data-page-number='300'] canvas")) return { drawn: true, pages: R.pdf.numPages };
    await new Promise((r) => setTimeout(r, 250));
  }
  return { drawn: false, pill: !document.getElementById("partsPill").hidden, toast: document.getElementById("toast").hidden ? "" : document.getElementById("toastMsg").textContent };
})()
