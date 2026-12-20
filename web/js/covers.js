// Placeholder cover "Kain" (owner's pick, 2026-12-19) for a PDF that has no page thumbnail yet: a cloth-bound
// book whose colour comes from the title (the same file always gets the same colour), the title in gold inside a
// double gilt frame, and a small blind-stamped seal. Plain SVG, no filters: cheap on old WebViews.
const CLOTH = [
  ["#6e1a2d", "#d9b468"], ["#1f3049", "#d4b16a"], ["#24412f", "#d8bd7a"], ["#7a5524", "#f0dca8"],
  ["#3d4651", "#d6bd86"], ["#4a2340", "#dcb978"], ["#2f3a2a", "#d0b16c"], ["#5b2a1f", "#e1c07c"],
];
const SERIF = "'Noto Serif', Georgia, 'Times New Roman', serif";

/** FNV-1a over code points: stable across runs and devices. */
export function titleHash(s) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return h >>> 0;
}

const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** Title -> at most `max` lines of about `width` characters; a cut title ends with "…". */
export function wrapTitle(title, width = 12, max = 4) {
  // Only the start can show (4 short lines): a provider's huge name costs no work (GPT G48).
  const words = String(title).slice(0, 240).replace(/[_]+/g, " ").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (!words.length) return ["Tanpa judul"];
  const lines = [];
  let cur = "";
  for (const w of words) {
    const t = cur ? cur + " " + w : w;
    if (t.length <= width || !cur) cur = t;
    else (lines.push(cur), (cur = w));
  }
  if (cur) lines.push(cur);
  const cut = lines.length > max;
  if (cut) lines.length = max;
  const out = lines.map((l) => (l.length > width + 2 ? l.slice(0, width).trimEnd() + "…" : l));
  if (cut && !out[max - 1].endsWith("…")) out[max - 1] = out[max - 1].replace(/\s*\S{1,3}$/, "").trimEnd() + "…";
  return out;
}

let uid = 0;
/** SVG markup of the placeholder cover for `title` (3:4, fills its box). */
export function clothCover(title) {
  const [bg, gold] = CLOTH[titleHash(String(title).slice(0, 240)) % CLOTH.length];
  const id = "pc" + ++uid;
  const lines = wrapTitle(title);
  const fs = lines.length > 3 ? 14 : 16;
  const y0 = 78 - (lines.length - 1) * fs * 0.62;
  const text = lines.map((l, i) =>
    `<text x="75" y="${(y0 + i * fs * 1.24).toFixed(1)}" font-family="${SERIF}" font-size="${fs}" font-weight="600" text-anchor="middle" fill="${gold}">${esc(l)}</text>`).join("");
  return `<svg class="ph-cover" viewBox="0 0 150 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">` +
    `<defs><pattern id="w${id}" width="3" height="3" patternUnits="userSpaceOnUse"><path d="M0 .5H3M.5 0V3" stroke="#fff" stroke-opacity=".05" stroke-width=".6"/></pattern>` +
    `<radialGradient id="g${id}" cx="40%" cy="30%" r="85%"><stop offset="0" stop-color="#fff" stop-opacity=".1"/><stop offset="1" stop-color="#000" stop-opacity=".22"/></radialGradient></defs>` +
    `<rect width="150" height="200" fill="${bg}"/><rect width="150" height="200" fill="url(#w${id})"/><rect width="150" height="200" fill="url(#g${id})"/>` +
    `<rect x="13" y="13" width="124" height="174" fill="none" stroke="${gold}" stroke-width="1.2" opacity=".85"/>` +
    `<rect x="17" y="17" width="116" height="166" fill="none" stroke="${gold}" stroke-width=".5" opacity=".7"/>${text}` +
    `<g opacity=".9"><circle cx="75" cy="154" r="11" fill="none" stroke="${gold}" stroke-width="1.4"/>` +
    `<circle cx="75" cy="154" r="7.8" fill="none" stroke="${gold}" stroke-width=".6" stroke-dasharray="1 1.6"/>` +
    `<text x="75" y="158.6" font-family="${SERIF}" font-size="12.6" font-weight="700" text-anchor="middle" fill="${gold}">N</text></g></svg>`;
}
