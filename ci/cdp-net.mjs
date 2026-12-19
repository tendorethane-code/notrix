// Diagnostic for the emulator smoke (debug builds only): opens tebal.pdf again inside NoTrix's WebView while
// recording DevTools Network events, and prints every /doc request with its Range header, status and, for a
// failed one, Chromium's error text. Written to find out why loading by parts stops after two ranges on
// WebView 113 (the reader then falls back to reading the whole file).
// Usage: node cdp-net.mjs <port> [page-url-prefix]
const [port, prefix = "https://appassets.androidplatform.net/"] = process.argv.slice(2);
const out = { requests: [], console: [] };
const t0 = Date.now();
const done = (why) => {
  out.end = why;
  console.log(JSON.stringify(out));
  process.exit(0);
};
setTimeout(() => done("timeout"), 60_000);

const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(20_000) })).json();
const page = pages.find((p) => p.type === "page" && p.url.startsWith(prefix));
if (!page) done("no NoTrix page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((ok, bad) => {
  ws.onopen = ok;
  ws.onerror = () => bad(new Error("devtools socket failed"));
});
let id = 0;
const send = (method, params = {}) => ws.send(JSON.stringify({ id: ++id, method, params }));
const reqs = new Map();
let live = false;
const at = () => Date.now() - t0;
ws.onmessage = (m) => {
  const { method, params: p, id: rid, result } = JSON.parse(m.data);
  if (rid === 99) (out.opened = result?.result?.value ?? result), (live = true);
  if (!method) return;
  if (method === "Network.requestWillBeSent" && p.request.url.includes("/doc/")) {
    const r = { at: at(), url: p.request.url.replace(/^.*\/doc\//, "/doc/"), range: p.request.headers.Range || p.request.headers.range || null };
    reqs.set(p.requestId, r);
    out.requests.push(r);
  } else if (method === "Network.responseReceived" && reqs.has(p.requestId)) {
    const r = reqs.get(p.requestId);
    Object.assign(r, { status: p.response.status, contentRange: p.response.headers["Content-Range"] || p.response.headers["content-range"], length: p.response.headers["Content-Length"] || p.response.headers["content-length"], respAt: at() });
  } else if (method === "Network.loadingFinished" && reqs.has(p.requestId)) {
    Object.assign(reqs.get(p.requestId), { finishedAt: at(), bytes: p.encodedDataLength });
  } else if (method === "Network.loadingFailed" && reqs.has(p.requestId)) {
    Object.assign(reqs.get(p.requestId), { failedAt: at(), error: p.errorText, canceled: p.canceled, blocked: p.blockedReason, cors: p.corsErrorStatus });
  } else if (method === "Runtime.consoleAPICalled" && live) {
    // Runtime.enable replays earlier messages first; only those after the open count.
    const text = p.args.map((a) => a.value ?? a.description ?? "").join(" ");
    if (/BACA/.test(text)) {
      out.console.push(`${at()} ${text}`);
      if (/BACA open ok pages=400|BACA open failed again|BACA open crashed/.test(text)) setTimeout(() => done("opened"), 1500);
    }
  }
};
send("Network.enable");
send("Runtime.enable");
// Open tebal.pdf the way the shell does ("open" event with a recents entry).
ws.send(JSON.stringify({ id: 99, method: "Runtime.evaluate", params: { returnByValue: true, expression: `(() => {
  const list = JSON.parse(BacaNative.rpc(JSON.stringify({ m: "recents" })) || "{}").list || [];
  const doc = list.find((d) => d.name === "tebal.pdf");
  if (!doc) return "tebal.pdf not in recents";
  window.__bacaNative(JSON.stringify({ type: "open", doc }));
  return "open sent";
})()` } }));
