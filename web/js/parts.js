// Loading a big PDF by parts from the Android shell.
//
// Why not plain HTTP Range requests: Android WebView applies a Range header itself to the stream an app returns
// from shouldInterceptRequest (it skips `from` bytes and sets its own Content-Length; Chromium
// components/embedder_support/android/util/input_stream_reader.cc). A part the shell had already cut out then
// broke as soon as PDF.js asked for one past the first chunk ("Failed to fetch", seen on WebView 113). So the
// reader asks for /doc/<id>?from=X&to=Y with no Range header and feeds PDF.js through PDFDataRangeTransport.
//
// PDF.js only asks for a chunk once; a chunk whose request failed stays pending inside PDF.js until we deliver it,
// so a failed part is kept here and asked again by retryFailed().

export const CHUNK = 65536; // PDF.js default rangeChunkSize
export const RETRY_MS = [0, 400, 1500]; // three tries per part: a busy phone can drop a request
export const PART_TIMEOUT_MS = 15000; // one try; a provider that stops sending must not hang the page forever
// Answers that another try cannot change (gone, no permission, bad range): reported at once.
const PERMANENT = new Set([400, 403, 404, 410, 416]);

/**
 * Fetches bytes [from, to) of `url`. Returns { bytes, total, version }. Throws with .status on an HTTP error and
 * with .changed when the file is not the one `expect` describes ({ total, version } of the first part).
 */
export async function fetchPart(url, from, to, fetchFn = fetch, signal, expect = null) {
  const r = await fetchFn(`${url}?from=${from}&to=${to - 1}`, { cache: "no-store", signal });
  if (!r.ok) {
    const e = new Error(`part ${from}-${to - 1}: HTTP ${r.status}`);
    e.status = r.status;
    throw e;
  }
  const total = Number(r.headers.get("X-Doc-Length"));
  const version = r.headers.get("X-Doc-Version") || "";
  if (expect && (total !== expect.total || version !== expect.version)) {
    const e = new Error(`file changed while reading (${expect.total}/${expect.version} -> ${total}/${version})`);
    e.changed = true;
    throw e;
  }
  const bytes = new Uint8Array(await r.arrayBuffer());
  const want = Math.min(to, total) - from;
  if (!(total > 0) || bytes.length !== want) throw new Error(`part ${from}-${to - 1}: got ${bytes.length} of ${want} bytes (total ${total})`);
  return { bytes, total, version };
}

const sleep = (ms, life) =>
  new Promise((done) => {
    if (!ms || life.aborted) return done();
    const t = setTimeout(done, ms);
    life.addEventListener("abort", () => (clearTimeout(t), done()), { once: true });
  });

/**
 * Builds a PDFDataRangeTransport for `url`. The first chunk is fetched here (it also gives the file's length and
 * version). Options:
 * - onFail(error): a part still failed after its tries (or at once for a permanent error / a changed file);
 * - onChange(failedCount): the number of parts waiting for "Coba lagi" changed (0 = all delivered again).
 * t.retryFailed() asks again for every failed part; t.failedCount; t.abort() (called by PDF.js when the document
 * is destroyed) cancels running requests and pending retry waits.
 */
export async function partsTransport(pdfjsLib, url, opts = {}) {
  const { onFail = () => {}, onChange = () => {}, fetchFn = fetch, retryMs = RETRY_MS, timeoutMs = PART_TIMEOUT_MS } = opts;
  const first = await fetchPart(url, 0, CHUNK, fetchFn);
  const expect = { total: first.total, version: first.version };
  const t = new pdfjsLib.PDFDataRangeTransport(first.total, first.bytes);
  const life = new AbortController();
  const running = new Set(); // AbortControllers of requests in flight
  const inFlight = new Set(); // begins being fetched (PDF.js does not repeat itself; this guards retryFailed)
  const failed = new Map(); // begin -> end, parts waiting for "Coba lagi"
  const setFailed = (begin, end) => {
    if (end == null) failed.delete(begin);
    else failed.set(begin, end);
    onChange(failed.size);
  };
  t.abort = () => {
    life.abort();
    for (const c of running) c.abort();
    running.clear();
  };
  const get = async (begin, end) => {
    let last;
    for (const wait of retryMs) {
      await sleep(wait, life.signal);
      if (life.signal.aborted) return null;
      const c = new AbortController();
      const timer = setTimeout(() => ((c.timedOut = true), c.abort()), timeoutMs);
      running.add(c);
      try {
        return (await fetchPart(url, begin, end, fetchFn, c.signal, expect)).bytes;
      } catch (e) {
        if (life.signal.aborted) return null;
        last = c.timedOut ? Object.assign(new Error(`part ${begin}-${end - 1}: no answer in ${timeoutMs} ms`), { timeout: true }) : e;
        if (e.changed || PERMANENT.has(e.status)) break; // another try cannot help
      } finally {
        clearTimeout(timer);
        running.delete(c);
      }
    }
    throw last;
  };
  t.requestDataRange = (begin, end) => {
    if (inFlight.has(begin) || life.signal.aborted) return;
    inFlight.add(begin);
    get(begin, end).then(
      (bytes) => {
        inFlight.delete(begin);
        if (!bytes || life.signal.aborted) return;
        if (failed.has(begin)) setFailed(begin, null);
        t.onDataRange(begin, bytes);
      },
      (e) => {
        inFlight.delete(begin);
        if (life.signal.aborted) return;
        // A changed file cannot be fixed by asking again: it is reported, not offered for "Coba lagi".
        if (!e?.changed) setFailed(begin, end);
        onFail(e);
      }
    );
  };
  t.retryFailed = () => {
    const list = [...failed];
    for (const [begin, end] of list) failed.delete(begin);
    if (list.length) onChange(failed.size);
    for (const [begin, end] of list) t.requestDataRange(begin, end);
    return list.length;
  };
  Object.defineProperty(t, "failedCount", { get: () => failed.size });
  return t;
}
