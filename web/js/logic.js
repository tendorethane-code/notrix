// Pure helpers (no DOM): unit-tested in test/logic.test.js.

export const THEMES = ["auto", "terang", "sepia", "malam", "hitam"];
export const MODES = ["gulir", "halaman", "dua"];
export const SORTS = { recent: "Terakhir dibuka", name: "Nama", progress: "Progres", size: "Ukuran" };
export const TTS_RATES = [0.8, 1, 1.25, 1.5, 2];

export const DEFAULT_SETTINGS = Object.freeze({
  theme: "auto", // auto follows the phone: light -> terang, dark -> malam
  mode: "gulir", // gulir = continuous vertical scroll, halaman = one page at a time (swipe), dua = two pages side by side
  keepAwake: true,
  volumeKeys: true,
  hideBarsOnScroll: true,
  lockRotation: false,
  brightness: -1, // -1 = follow the phone, else 0..100
  libView: "grid", // grid of covers or list rows
  sort: "recent",
  ttsRate: 1,
  autoSpeed: 40, // auto-scroll, CSS px per second
});

/** Merge stored settings over the defaults, dropping unknown keys and bad values. */
export function sanitizeSettings(raw) {
  const s = { ...DEFAULT_SETTINGS };
  if (!raw || typeof raw !== "object") return s;
  if (THEMES.includes(raw.theme)) s.theme = raw.theme;
  if (MODES.includes(raw.mode)) s.mode = raw.mode;
  for (const k of ["keepAwake", "volumeKeys", "hideBarsOnScroll", "lockRotation"]) {
    if (typeof raw[k] === "boolean") s[k] = raw[k];
  }
  if (Number.isFinite(raw.brightness) && raw.brightness >= -1 && raw.brightness <= 100) s.brightness = Math.round(raw.brightness);
  if (raw.libView === "grid" || raw.libView === "list") s.libView = raw.libView;
  if (Object.hasOwn(SORTS, raw.sort)) s.sort = raw.sort;
  if (TTS_RATES.includes(raw.ttsRate)) s.ttsRate = raw.ttsRate;
  if (Number.isFinite(raw.autoSpeed)) s.autoSpeed = Math.min(400, Math.max(8, Math.round(raw.autoSpeed)));
  return s;
}

/** Reading state of a library entry from its stored meta ({ page, pages }). */
export function docStatus(meta) {
  const pages = meta?.pages || 0;
  const page = Math.min(meta?.page || 1, pages || 1);
  if (!pages) return { pct: 0, started: false, done: false };
  const done = pages > 1 ? page >= pages : !!meta?.seen;
  return { pct: done ? 100 : percent(page, pages), started: page > 1 || done, done };
}

/**
 * Library view: filter ("all" | "fav" | "reading" | "done"), name search, then sort.
 * metaOf(doc) returns the stored meta ({ page, pages, fav }).
 */
export function libraryView(list, metaOf, { filter = "all", query = "", sort = "recent" } = {}) {
  const q = String(query).trim().toLocaleLowerCase("id");
  const rows = list.filter((d) => {
    const m = metaOf(d) || {};
    if (q && !displayName(d.name).toLocaleLowerCase("id").includes(q)) return false;
    if (filter === "fav") return !!m.fav;
    if (filter === "reading") { const st = docStatus(m); return st.started && !st.done; }
    if (filter === "done") return docStatus(m).done;
    return true;
  });
  const by = {
    recent: (a, b) => (b.opened || 0) - (a.opened || 0),
    name: (a, b) => displayName(a.name).localeCompare(displayName(b.name), "id", { numeric: true, sensitivity: "base" }),
    progress: (a, b) => docStatus(metaOf(b)).pct - docStatus(metaOf(a)).pct || (b.opened || 0) - (a.opened || 0),
    size: (a, b) => (b.size || 0) - (a.size || 0),
  }[sort] || ((a, b) => (b.opened || 0) - (a.opened || 0));
  return rows.sort(by);
}

/** Split page text into chunks for text-to-speech (sentence boundaries, at most max chars). */
export function speechChunks(text, max = 600) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (!t) return [];
  const sentences = t.match(/[^.!?…]+[.!?…]+["')\]]*\s*|[^.!?…]+$/g) || [t];
  const out = [];
  let cur = "";
  for (let s of sentences) {
    s = s.trim();
    while (s.length > max) {
      const cut = s.lastIndexOf(" ", max) > max / 2 ? s.lastIndexOf(" ", max) : max;
      if (cur) out.push(cur), (cur = "");
      out.push(s.slice(0, cut).trim());
      s = s.slice(cut).trim();
    }
    if (!s) continue;
    if (cur && cur.length + 1 + s.length > max) out.push(cur), (cur = "");
    cur = cur ? cur + " " + s : s;
  }
  if (cur) out.push(cur);
  return out;
}

/** "Catatan (anotasi).pdf" style name for a saved copy. */
export function annotatedName(name) {
  const base = displayName(name) || "Dokumen";
  return /\(catatan\)$/i.test(base) ? `${base}.pdf` : `${base} (catatan).pdf`;
}

/** "auto" resolves against the system color scheme. */
export function effectiveTheme(theme, systemDark) {
  if (theme === "auto") return systemDark ? "malam" : "terang";
  return THEMES.includes(theme) ? theme : "terang";
}

// Otomatis on a dark phone: the app goes dark but PDF pages keep their own colours (owner's pick for 0.3.0);
// only an explicit Malam or Hitam inverts the pages.
export function keepsPageColors(theme, systemDark) {
  return theme === "auto" && !!systemDark;
}

// The phone's font scale for NoTrix's own UI text (PDF text is never scaled). Android offers about 0.85-2.0;
// past 1.6 the bars no longer fit a phone, so it is capped there. Junk -> 1.
export function uiFontScale(f) {
  const n = Number(f);
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.min(1.6, Math.max(0.85, Math.round(n * 100) / 100));
}

export function isDarkTheme(t) {
  return t === "malam" || t === "hitam";
}

export function clampPage(n, pages) {
  if (!Number.isFinite(n) || pages < 1) return 1;
  return Math.min(Math.max(1, Math.round(n)), pages);
}

/**
 * What the user typed in "Ke halaman": "12", " 12 ", "12/300", "hal 12", "50%".
 * Returns a page number in [1, pages] or null when nothing usable was typed.
 */
export function parsePageInput(text, pages) {
  const t = String(text ?? "").trim().toLowerCase();
  if (!t) return null;
  const pct = t.match(/^(\d+(?:[.,]\d+)?)\s*%$/);
  if (pct) {
    const p = parseFloat(pct[1].replace(",", "."));
    if (!(p >= 0 && p <= 100)) return null;
    return clampPage(Math.max(1, Math.ceil((p / 100) * pages)), pages);
  }
  const m = t.match(/(\d+)/);
  if (!m) return null;
  return clampPage(parseInt(m[1], 10), pages);
}

export function percent(page, pages) {
  if (pages <= 1) return page >= 1 ? 100 : 0;
  return Math.round(((page - 1) / (pages - 1)) * 100);
}

export function humanSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  const s = v >= 10 ? Math.round(v).toString() : v.toFixed(1).replace(".", ",");
  return `${s} ${units[i]}`;
}

const BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

/** Casual Indonesian "time ago". */
export function timeAgo(ts, now = Date.now()) {
  if (!Number.isFinite(ts)) return "";
  const s = Math.max(0, Math.floor((now - ts) / 1000));
  if (s < 60) return "baru aja";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} mnt lalu`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} jam lalu`;
  const d = Math.floor(h / 24);
  if (d === 1) return "kemarin";
  if (d < 7) return `${d} hari lalu`;
  const dt = new Date(ts);
  const sameYear = dt.getFullYear() === new Date(now).getFullYear();
  return `${dt.getDate()} ${BULAN[dt.getMonth()]}${sameYear ? "" : " " + dt.getFullYear()}`;
}

/** File name without ".pdf", for titles. */
export function displayName(name) {
  const n = String(name || "Dokumen").trim();
  return n.replace(/\.pdf$/i, "") || "Dokumen";
}

/**
 * Recents list for the browser host: newest first, one entry per (name, size)
 * (the same file opened twice must not show twice), at most `max` entries.
 * Returns { list, evicted } where evicted are ids that fell off the end.
 */
export function upsertRecent(list, entry, max = 30) {
  const rest = (list || []).filter(
    (r) => r.id !== entry.id && !(r.name === entry.name && r.size === entry.size)
  );
  const merged = [entry, ...rest].sort((a, b) => (b.opened || 0) - (a.opened || 0));
  return { list: merged.slice(0, max), evicted: merged.slice(max).map((r) => r.id) };
}

/** Bookmarks: sorted unique page numbers. Returns a new array. */
export function toggleBookmark(bookmarks, page) {
  const set = new Set(bookmarks || []);
  if (set.has(page)) set.delete(page);
  else set.add(page);
  return [...set].sort((a, b) => a - b);
}

/** Stable id for a file in the browser host (name + size + mtime). */
export function fileId(name, size, lastModified) {
  const str = `${name}|${size}|${lastModified || 0}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

/**
 * Two-tap zoom: from "fit width" go to 2x at the tap; from anything zoomed in go back to fit width.
 * Returns the factor to apply, or null meaning "back to fit width".
 */
export function doubleTapTarget(currentScale, fitWidthScale) {
  if (!(fitWidthScale > 0)) return null;
  return currentScale <= fitWidthScale * 1.05 ? 2 : null;
}

/** Flatten a PDF outline tree into rows with depth, for rendering and tests. */
export function flattenOutline(items, depth = 0, out = []) {
  for (const it of items || []) {
    out.push({ title: (it.title || "").trim() || "(tanpa judul)", dest: it.dest ?? null, url: it.url ?? null, depth });
    if (it.items?.length) flattenOutline(it.items, depth + 1, out);
  }
  return out;
}

/** Scrubber: map a fraction of the track [0,1] to a page. */
export function pageAtFraction(frac, pages) {
  const f = Math.min(Math.max(frac, 0), 1);
  return clampPage(1 + Math.round(f * (pages - 1)), pages);
}

/**
 * PDF.js 6 sizes page layers with `round(down, <size>, var(--scale-round-x))`; WebView < 125 has no CSS round().
 * Returns the style with each such round() replaced by calc(<size>) (same size, no pixel snapping).
 */
export function lowerCssRound(style) {
  return style.replace(/round\(down,\s*(.+?),\s*var\(--scale-round-[xy]\)\)/g, "calc($1)");
}
