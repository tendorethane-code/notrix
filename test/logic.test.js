import { test } from "node:test";
import assert from "node:assert/strict";
import {
  sanitizeSettings, DEFAULT_SETTINGS, effectiveTheme, keepsPageColors, uiFontScale, parsePageInput, percent, humanSize, timeAgo,
  displayName, upsertRecent, toggleBookmark, fileId, doubleTapTarget, flattenOutline, pageAtFraction, clampPage, lowerCssRound,
  docStatus, libraryView, speechChunks, annotatedName,
} from "../web/js/logic.js";

test("settings: defaults, bad values dropped, unknown keys ignored", () => {
  assert.deepEqual(sanitizeSettings(null), { ...DEFAULT_SETTINGS });
  assert.deepEqual(sanitizeSettings({ theme: "neon", mode: "x", keepAwake: "ya", evil: 1 }), { ...DEFAULT_SETTINGS });
  const s = sanitizeSettings({ theme: "sepia", mode: "halaman", keepAwake: false, volumeKeys: false, hideBarsOnScroll: false });
  assert.deepEqual(s, { ...DEFAULT_SETTINGS, theme: "sepia", mode: "halaman", keepAwake: false, volumeKeys: false, hideBarsOnScroll: false });
  const t = sanitizeSettings({ mode: "dua", lockRotation: true, brightness: 40, libView: "list", sort: "name", ttsRate: 1.5, autoSpeed: 9999 });
  assert.deepEqual([t.mode, t.lockRotation, t.brightness, t.libView, t.sort, t.ttsRate, t.autoSpeed], ["dua", true, 40, "list", "name", 1.5, 400]);
  const u = sanitizeSettings({ brightness: 300, libView: "tiles", sort: "drop table", ttsRate: 7, autoSpeed: "x" });
  assert.deepEqual([u.brightness, u.libView, u.sort, u.ttsRate, u.autoSpeed], [-1, "grid", "recent", 1, 40]);
});

test("theme auto follows the system", () => {
  assert.equal(effectiveTheme("auto", true), "malam");
  assert.equal(effectiveTheme("auto", false), "terang");
  assert.equal(effectiveTheme("hitam", false), "hitam");
  assert.equal(effectiveTheme("??", true), "terang");
  // Otomatis on a dark phone keeps page colours; Malam/Hitam (explicit) and a light phone do not change pages
  assert.equal(keepsPageColors("auto", true), true);
  assert.equal(keepsPageColors("auto", false), false);
  assert.equal(keepsPageColors("malam", true), false);
  assert.equal(keepsPageColors("hitam", true), false);
});

test("page input parsing", () => {
  assert.equal(parsePageInput("12", 40), 12);
  assert.equal(parsePageInput(" 12 / 40 ", 40), 12);
  assert.equal(parsePageInput("hal 7", 40), 7);
  assert.equal(parsePageInput("999", 40), 40);
  assert.equal(parsePageInput("0", 40), 1);
  assert.equal(parsePageInput("50%", 40), 20);
  assert.equal(parsePageInput("100%", 40), 40);
  assert.equal(parsePageInput("0%", 40), 1);
  assert.equal(parsePageInput("12,5%", 40), 5);
  assert.equal(parsePageInput("150%", 40), null);
  assert.equal(parsePageInput("", 40), null);
  assert.equal(parsePageInput("abc", 40), null);
});

test("percent and clamp", () => {
  assert.equal(percent(1, 40), 0);
  assert.equal(percent(40, 40), 100);
  assert.equal(percent(1, 1), 100);
  assert.equal(clampPage(NaN, 10), 1);
  assert.equal(clampPage(3.6, 10), 4);
});

test("human size, Indonesian decimal comma", () => {
  assert.equal(humanSize(500), "500 B");
  assert.equal(humanSize(1536), "1,5 KB");
  assert.equal(humanSize(31750), "31 KB");
  assert.equal(humanSize(5 * 1024 * 1024), "5,0 MB");
  assert.equal(humanSize(undefined), "");
});

test("time ago", () => {
  const now = new Date(2026, 11, 18, 12, 0, 0).getTime();
  assert.equal(timeAgo(now - 10e3, now), "baru aja");
  assert.equal(timeAgo(now - 5 * 60e3, now), "5 mnt lalu");
  assert.equal(timeAgo(now - 3 * 3600e3, now), "3 jam lalu");
  assert.equal(timeAgo(now - 30 * 3600e3, now), "kemarin");
  assert.equal(timeAgo(now - 4 * 86400e3, now), "4 hari lalu");
  assert.equal(timeAgo(new Date(2026, 7, 17).getTime(), now), "17 Agu");
  assert.equal(timeAgo(new Date(2025, 0, 2).getTime(), now), "2 Jan 2025");
});

test("display name strips .pdf", () => {
  assert.equal(displayName("Laporan Q3.PDF"), "Laporan Q3");
  assert.equal(displayName(""), "Dokumen");
  assert.equal(displayName(".pdf"), "Dokumen");
});

test("recents: newest first, deduped by name+size, capped", () => {
  const a = { id: "a", name: "x.pdf", size: 10, opened: 1 };
  const b = { id: "b", name: "y.pdf", size: 20, opened: 2 };
  let r = upsertRecent([], a);
  r = upsertRecent(r.list, b);
  assert.deepEqual(r.list.map((x) => x.id), ["b", "a"]);
  // Same file again under a new id (e.g. shared again from WhatsApp): replaces, does not duplicate.
  r = upsertRecent(r.list, { id: "a2", name: "x.pdf", size: 10, opened: 3 });
  assert.deepEqual(r.list.map((x) => x.id), ["a2", "b"]);
  const many = Array.from({ length: 5 }, (_, i) => ({ id: "m" + i, name: i + ".pdf", size: i, opened: i }));
  const capped = upsertRecent(many, { id: "new", name: "n.pdf", size: 99, opened: 100 }, 3);
  assert.deepEqual(capped.list.map((x) => x.id), ["new", "m4", "m3"]);
  assert.deepEqual(capped.evicted.sort(), ["m0", "m1", "m2"]);
});

test("bookmarks toggle and stay sorted", () => {
  let b = toggleBookmark([], 5);
  b = toggleBookmark(b, 2);
  b = toggleBookmark(b, 9);
  assert.deepEqual(b, [2, 5, 9]);
  assert.deepEqual(toggleBookmark(b, 5), [2, 9]);
});

test("file id is stable and distinguishes files", () => {
  assert.equal(fileId("a.pdf", 10, 1), fileId("a.pdf", 10, 1));
  assert.notEqual(fileId("a.pdf", 10, 1), fileId("a.pdf", 11, 1));
  assert.match(fileId("a.pdf", 10, 1), /^[0-9a-f]{16}$/);
});

test("double tap: fit -> 2x, zoomed -> back", () => {
  assert.equal(doubleTapTarget(0.45, 0.45), 2);
  assert.equal(doubleTapTarget(0.9, 0.45), null);
  assert.equal(doubleTapTarget(1, 0), null);
});

test("outline flattening keeps depth and order", () => {
  const rows = flattenOutline([
    { title: "Bab 1", dest: "a", items: [{ title: " Sub ", dest: "b", items: [] }] },
    { title: "", url: "https://x" },
  ]);
  assert.deepEqual(rows, [
    { title: "Bab 1", dest: "a", url: null, depth: 0 },
    { title: "Sub", dest: "b", url: null, depth: 1 },
    { title: "(tanpa judul)", dest: null, url: "https://x", depth: 0 },
  ]);
});

test("scrubber fraction to page", () => {
  assert.equal(pageAtFraction(0, 100), 1);
  assert.equal(pageAtFraction(1, 100), 100);
  assert.equal(pageAtFraction(0.5, 101), 51);
  assert.equal(pageAtFraction(-3, 10), 1);
});

test("reading status of a library entry", () => {
  assert.deepEqual(docStatus({}), { pct: 0, started: false, done: false });
  assert.deepEqual(docStatus({ page: 1, pages: 40 }), { pct: 0, started: false, done: false });
  assert.equal(docStatus({ page: 20, pages: 40 }).started, true);
  assert.equal(docStatus({ page: 40, pages: 40 }).done, true);
  assert.equal(docStatus({ page: 99, pages: 40 }).pct, 100);
});

test("library view: filter, search, sort", () => {
  const list = [
    { id: "a", name: "Zebra.pdf", size: 10, opened: 3 },
    { id: "b", name: "apel 2.pdf", size: 30, opened: 1 },
    { id: "c", name: "Apel 10.pdf", size: 20, opened: 2 },
  ];
  const meta = { a: { page: 40, pages: 40 }, b: { page: 5, pages: 10, fav: true }, c: {} };
  const ids = (o) => libraryView(list, (d) => meta[d.id], o).map((d) => d.id);
  assert.deepEqual(ids({}), ["a", "c", "b"]); // most recent first
  assert.deepEqual(ids({ sort: "name" }), ["b", "c", "a"]); // case-insensitive, 2 before 10
  assert.deepEqual(ids({ sort: "size" }), ["b", "c", "a"]);
  assert.deepEqual(ids({ sort: "progress" }), ["a", "b", "c"]);
  assert.deepEqual(ids({ filter: "fav" }), ["b"]);
  assert.deepEqual(ids({ filter: "reading" }), ["b"]);
  assert.deepEqual(ids({ filter: "done" }), ["a"]);
  assert.deepEqual(ids({ query: "APEL" }), ["c", "b"]);
  assert.deepEqual(ids({ query: "zzz" }), []);
  assert.equal(list[0].id, "a", "input not reordered");
});

test("text for read-aloud is cut at sentence ends", () => {
  assert.deepEqual(speechChunks(""), []);
  assert.deepEqual(speechChunks("Satu. Dua!  Tiga?", 1000), ["Satu. Dua! Tiga?"]);
  assert.deepEqual(speechChunks("Satu. Dua! Tiga?", 8), ["Satu.", "Dua!", "Tiga?"]);
  const long = "kata ".repeat(300).trim();
  const parts = speechChunks(long, 100);
  assert.ok(parts.every((p) => p.length <= 100), "no chunk over the limit");
  assert.equal(parts.join(" "), long, "nothing lost");
});

test("name of a saved annotated copy", () => {
  assert.equal(annotatedName("Modul Bab 3.pdf"), "Modul Bab 3 (catatan).pdf");
  assert.equal(annotatedName("Modul (catatan).pdf"), "Modul (catatan).pdf");
  assert.equal(annotatedName(""), "Dokumen (catatan).pdf");
});

test("lowerCssRound: PDF.js page sizes become calc() for WebViews without round()", () => {
  const st = "width: round(down, var(--total-scale-factor) * 595.2756px, var(--scale-round-x)); height: round(down, var(--total-scale-factor) * 841.8898px, var(--scale-round-y)); --scale-round-x: 3px;";
  assert.equal(
    lowerCssRound(st),
    "width: calc(var(--total-scale-factor) * 595.2756px); height: calc(var(--total-scale-factor) * 841.8898px); --scale-round-x: 3px;"
  );
  assert.equal(lowerCssRound("width: 10px;"), "width: 10px;");
});

test("uiFontScale: phone font scale for the UI, clamped, junk -> 1", () => {
  assert.equal(uiFontScale(1.3), 1.3);
  assert.equal(uiFontScale(0.5), 0.85);
  assert.equal(uiFontScale(2), 1.6);
  assert.equal(uiFontScale("abc"), 1);
  assert.equal(uiFontScale(undefined), 1);
  assert.equal(uiFontScale(1.149999), 1.15);
});
