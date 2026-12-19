// Copies the PDF.js runtime from node_modules into web/vendor/pdfjs (not committed).
// Legacy build: it carries polyfills, so older Android System WebViews still work.
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { transform } from "lightningcss";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "node_modules", "pdfjs-dist");
const out = join(root, "web", "vendor", "pdfjs");
const pkg = JSON.parse(readFileSync(join(src, "package.json"), "utf8"));

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const f of ["pdf.min.mjs", "pdf.worker.min.mjs"]) cpSync(join(src, "legacy/build", f), join(out, f));
cpSync(join(src, "legacy/web/pdf_viewer.mjs"), join(out, "pdf_viewer.mjs"));
// The viewer stylesheet uses CSS nesting (369 nested rules; WebView 112-119 drop the "relaxed" ones, so the canvas
// lost its position:absolute and showed at pixel size) and light-dark(). Lower both for the oldest WebView NoTrix
// supports (MIN_WEBVIEW in js/main.js), so every supported WebView reads the same rules.
const css = transform({
  filename: "pdf_viewer.css",
  code: readFileSync(join(src, "legacy/web/pdf_viewer.css")),
  targets: { chrome: 110 << 16 },
  minify: false,
});
writeFileSync(join(out, "pdf_viewer.css"), css.code);
for (const d of ["cmaps", "standard_fonts", "wasm", "iccs"]) cpSync(join(src, d), join(out, d), { recursive: true });
cpSync(join(src, "legacy/web/images"), join(out, "images"), { recursive: true });
cpSync(join(src, "LICENSE"), join(out, "LICENSE"));
writeFileSync(join(out, "VERSION"), pkg.version + "\n");
console.log(`pdfjs-dist ${pkg.version} -> web/vendor/pdfjs`);
