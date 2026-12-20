import test from "node:test";
import assert from "node:assert/strict";
import { titleHash, wrapTitle, clothCover } from "../web/js/covers.js";

test("covers: the same title always gets the same colour, different titles spread", () => {
  assert.equal(titleHash("Laporan Q3"), titleHash("Laporan Q3"));
  const colours = new Set(["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l"].map((t) => clothCover(t).match(/fill="(#[0-9a-f]{6})"/)[1]));
  assert.ok(colours.size >= 4, `only ${colours.size} colours for 12 titles`);
});

test("covers: titles wrap into at most 4 lines and cut ones end with …", () => {
  assert.deepEqual(wrapTitle("Surat Perjanjian Sewa Rumah"), ["Surat", "Perjanjian", "Sewa Rumah"]);
  assert.deepEqual(wrapTitle("jadwal_kuliah_genap"), ["jadwal", "kuliah genap"]);
  const long = wrapTitle("Satu dua tiga empat lima enam tujuh delapan sembilan sepuluh sebelas");
  assert.equal(long.length, 4);
  assert.ok(long[3].endsWith("…"));
  assert.ok(wrapTitle("Supercalifragilisticexpialidocious")[0].endsWith("…"), "a single over-long word is cut");
  assert.deepEqual(wrapTitle("   "), ["Tanpa judul"]);
});

test("covers: a file name cannot inject markup", () => {
  const svg = clothCover('<img src=x onerror="alert(1)"> & "kutip"');
  assert.ok(!svg.includes("<img"), "raw tag in the cover");
  assert.ok(svg.includes("&lt;img") && svg.includes("&amp;") && svg.includes("&quot;"));
});

test("covers: ids are unique per cover (two covers on one page must not share patterns)", () => {
  const ids = (s) => [...s.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
  const a = ids(clothCover("x")), b = ids(clothCover("x"));
  assert.ok(a.length > 0);
  for (const id of a) assert.ok(!b.includes(id), `shared id ${id}`);
});

test("covers: a huge provider name is cut before any work (GPT G48)", () => {
  const huge = "Laporan ".repeat(200_000); // 1.6 M characters
  const t0 = performance.now();
  const lines = wrapTitle(huge);
  const svg = clothCover(huge);
  assert.ok(performance.now() - t0 < 200, "should not walk the whole name");
  assert.ok(lines.length <= 4 && lines.at(-1).endsWith("…"));
  assert.ok(svg.length < 5000, `cover markup ${svg.length} chars`);
});
