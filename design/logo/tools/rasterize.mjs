// Renders the icon layers to Android mipmaps and the in-app mark to web/ (run from the repo root: node design/logo/tools/rasterize.mjs).
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
const root = process.cwd();
const { chromium } = createRequire(path.join(root, "package.json"))("playwright");
const logo = path.join(root, "design/logo");
const res = path.join(root, "android/app/src/main/res");
const dens = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
const b = await chromium.launch();
const page = await b.newPage();
async function png(svgFile, size, out) {
  await page.setViewportSize({ width: size, height: size });
  const svg = fs.readFileSync(path.join(logo, svgFile), "utf8").replace("<svg ", `<svg width="${size}" height="${size}" `);
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  await page.screenshot({ path: out, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
}
for (const [d, k] of Object.entries(dens)) {
  const s = Math.round(108 * k);
  await png("notrix-icon-fg.svg", s, `${res}/mipmap-${d}/ic_launcher_fg.png`);
  await png("notrix-icon-mono.svg", s, `${res}/mipmap-${d}/ic_launcher_mono.png`);
}
await png("notrix-mark.svg", 144, path.join(root, "web/img/notrix-mark.png"));
await png("notrix-icon.svg", 192, path.join(root, "web/img/notrix-icon-192.png"));
await b.close();
console.log("rasterized");
