// Runs PDF.js's worker code (operator lists + text) on every fixture, with our polyfills, and fails on any
// "x is not a function / not defined" style error. Run it with an OLD JavaScript engine to find APIs the
// legacy build forgets to polyfill, e.g. Node 20 = V8 11.3 = Chrome/WebView 113:
//   npx -y node@20 scripts/compat-check.mjs        (CI does this)
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const vendor = join(root, "web", "vendor", "pdfjs");
await import(pathToFileURL(join(root, "web/js/polyfills.js")).href);

const problems = [];
const seen = (msg) => {
  const m = String(msg);
  if (/is not a function|is not defined|is not a constructor|Cannot read propert|TypeError|ReferenceError/.test(m)) problems.push(m);
};
for (const k of ["log", "warn", "error"]) {
  const orig = console[k];
  console[k] = (...a) => {
    seen(a.join(" "));
    if (!/Cannot polyfill|DOMMatrix|Path2D|ImageData/.test(a.join(" "))) orig(...a);
  };
}
process.on("unhandledRejection", (e) => seen(e?.stack || e));

const pdfjs = await import(pathToFileURL(join(vendor, "pdf.min.mjs")).href);
pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(join(root, "web/js/pdf-worker.mjs")).href;

const fixtures = join(root, "test", "fixtures");
let pages = 0;
for (const f of readdirSync(fixtures).filter((n) => n.endsWith(".pdf") && n !== "rusak.pdf")) {
  const task = pdfjs.getDocument({
    data: new Uint8Array(readFileSync(join(fixtures, f))),
    password: f === "kunci.pdf" ? "rahasia" : undefined,
    standardFontDataUrl: join(vendor, "standard_fonts") + "/",
    cMapUrl: join(vendor, "cmaps") + "/",
    wasmUrl: join(vendor, "wasm") + "/",
    iccUrl: join(vendor, "iccs") + "/",
    useSystemFonts: false,
    verbosity: 1,
  });
  try {
    const doc = await task.promise;
    const n = Math.min(doc.numPages, 12);
    for (let i = 1; i <= n; i++) {
      const page = await doc.getPage(i);
      await page.getOperatorList();
      await page.getTextContent();
      await page.getAnnotations();
      pages++;
    }
    await doc.getOutline();
    await doc.getMetadata();
    console.log(`ok ${f}: ${n} page(s)`);
    await task.destroy();
  } catch (e) {
    seen(e?.stack || e);
    console.log(`FAIL ${f}: ${e?.message}`);
  }
}
const uniq = [...new Set(problems)];
console.log(`engine ${process.version} (V8 ${process.versions.v8}), ${pages} pages, ${uniq.length} problem(s)`);
uniq.slice(0, 20).forEach((p) => console.log("  - " + p.split("\n")[0]));
process.exit(uniq.length ? 1 : 0);
