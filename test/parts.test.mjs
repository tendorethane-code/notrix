import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchPart, partsTransport, CHUNK } from "../web/js/parts.js";

const file = Uint8Array.from({ length: 200000 }, (_, i) => i % 251);
// Serves like MainActivity.serveDoc; `cut` drops bytes from every answer, `fail` answers 404,
// `meta()` gives the reported length/version (to fake a file that changed).
const shell = ({ cut = 0, fail = false, meta = () => ({ total: file.length, version: "v1" }) } = {}) => {
  const asked = [];
  const fn = async (url) => {
    const u = new URL(url, "https://x");
    asked.push(u.search);
    if (fail) return new Response("", { status: 404 });
    const from = +u.searchParams.get("from"), to = Math.min(+u.searchParams.get("to"), file.length - 1);
    const m = meta();
    return new Response(file.slice(from, to + 1 - cut), { headers: { "X-Doc-Length": String(m.total), "X-Doc-Version": m.version } });
  };
  fn.asked = asked;
  return fn;
};

test("parts: asks with from/to (inclusive) and returns the exact bytes", async () => {
  const f = shell();
  const { bytes, total } = await fetchPart("/doc/a", 131072, 196608, f);
  assert.equal(total, 200000);
  assert.deepEqual(bytes, file.slice(131072, 196608));
  assert.deepEqual(f.asked, ["?from=131072&to=196607"]);
});

test("parts: the last part may be shorter than asked", async () => {
  const { bytes } = await fetchPart("/doc/a", 196608, 262144, shell());
  assert.equal(bytes.length, 200000 - 196608);
});

test("parts: a short answer or an HTTP error is refused", async () => {
  await assert.rejects(fetchPart("/doc/a", 0, CHUNK, shell({ cut: 1 })), /got 65535 of 65536/);
  await assert.rejects(fetchPart("/doc/a", 0, CHUNK, shell({ fail: true })), (e) => e.status === 404);
});

class T { constructor(length, initialData) { Object.assign(this, { length, initialData }); } }
const lib = { PDFDataRangeTransport: T };
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const NOWAIT = [0, 0, 0];
const open = (fetchFn, extra = {}) => {
  const failures = [];
  const counts = [];
  const got = [];
  return partsTransport(lib, "/doc/a", { onFail: (e) => failures.push(e), onChange: (n) => counts.push(n), fetchFn, retryMs: NOWAIT, ...extra }).then((t) => {
    t.onDataRange = (begin, bytes) => got.push([begin, bytes.length]);
    return { t, failures, counts, got };
  });
};

test("parts: transport hands parts to PDF.js and retries a dropped request", async () => {
  const { t, got, failures } = await open(shell());
  assert.equal(t.length, 200000);
  assert.equal(t.initialData.length, CHUNK);
  t.requestDataRange(65536, 131072);
  await tick();
  assert.deepEqual(got, [[65536, 65536]]);

  let calls = 0;
  const flaky = async (url, o) => (++calls === 2 || calls === 3 ? new Response("", { status: 500 }) : shell()(url, o));
  const b = await open(flaky);
  b.t.requestDataRange(131072, 196608); // tries 1 and 2 fail (500 is worth retrying), try 3 works
  await tick();
  assert.deepEqual(b.got, [[131072, 65536]]);
  assert.equal(failures.length + b.failures.length, 0);
});

test("parts: a part failing every try is reported, kept for retry, and retryFailed asks again", async () => {
  let down = true;
  const asked = [];
  const f = async (url, o) => (asked.push(url), down && !url.includes("from=0&") ? new Response("", { status: 503 }) : shell()(url, o));
  const { t, failures, counts, got } = await open(f);
  t.requestDataRange(65536, 131072);
  await tick();
  assert.equal(failures.length, 1);
  assert.equal(asked.filter((u) => u.includes("from=65536")).length, 3, "three tries");
  assert.equal(t.failedCount, 1);
  assert.deepEqual(counts, [1]);
  down = false;
  assert.equal(t.retryFailed(), 1);
  assert.equal(t.retryFailed(), 0, "a second tap while it runs asks nothing twice");
  await tick();
  assert.deepEqual(got, [[65536, 65536]]);
  assert.equal(t.failedCount, 0);
  assert.equal(counts.at(-1), 0, "the pill goes away");
});

test("parts: a permanent error (404/403/416) is reported at once, without retries", async () => {
  for (const status of [404, 403, 416]) {
    const asked = [];
    const f = async (url, o) => (asked.push(url), url.includes("from=0&") ? shell()(url, o) : new Response("", { status }));
    const { t, failures } = await open(f);
    t.requestDataRange(65536, 131072);
    await tick();
    assert.equal(failures.length, 1, `status ${status}`);
    assert.equal(asked.length, 2, `status ${status}: first part + one try`);
  }
});

test("parts: a changed file (length OR version) fails at once and is not offered for Coba lagi", async () => {
  for (const later of [{ total: 190000, version: "v1" }, { total: 200000, version: "v2" }]) {
    let m = { total: 200000, version: "v1" };
    const f = shell({ meta: () => m });
    const { t, failures } = await open(f);
    t.onDataRange = () => assert.fail("no data from a changed file");
    m = later;
    t.requestDataRange(65536, 131072);
    await tick();
    assert.equal(failures.length, 1);
    assert.equal(failures[0].changed, true, JSON.stringify(later));
    assert.equal(f.asked.length, 2, "first part + one try");
    assert.equal(t.failedCount, 0, "nothing to retry");
  }
});

test("parts: a provider that stops answering times out instead of hanging", async () => {
  const f = async (url, o) => {
    if (url.includes("from=0&")) return shell()(url, o);
    return new Promise((_, reject) => o.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
  };
  const { t, failures } = await open(f, { timeoutMs: 30 });
  t.requestDataRange(65536, 131072);
  await tick(200);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].timeout, true);
  assert.equal(t.failedCount, 1, "kept for Coba lagi");
});

test("parts: abort cancels the running request and the retry wait", async () => {
  let signal = null;
  const asked = [];
  const f = async (url, o) => {
    asked.push(url);
    if (url.includes("from=0&")) return shell()(url, o);
    if (asked.length === 2) return new Response("", { status: 503 }); // first try fails, then a long wait
    signal = o.signal;
    return new Promise((_, reject) => o.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
  };
  const { t, failures } = await open(f, { retryMs: [0, 5000, 5000] });
  t.onDataRange = () => assert.fail("no data after abort");
  t.requestDataRange(65536, 131072);
  await tick(10);
  const t0 = Date.now();
  t.abort();
  await tick(20);
  assert.ok(Date.now() - t0 < 200, "the 5 s retry wait ended with abort");
  assert.equal(asked.length, 2, "no retry after abort");
  assert.equal(signal, null);
  assert.equal(failures.length, 0, "an abort is not a failure");
});
