// Evaluates JavaScript inside Baca's WebView through Chrome DevTools (debug builds only) and prints the result
// as JSON. Used by emulator-smoke.sh to call the native bridge the way the reader does.
// Usage: node cdp.mjs <port> <file-with-js-expression>   (the expression may return a Promise)
import { readFileSync } from "node:fs";

const [port, file] = process.argv.slice(2);
// Never hang the CI job: give up after 120 s whatever is stuck (socket, page, promise).
setTimeout(() => {
  console.log(JSON.stringify({ error: "timeout" }));
  process.exit(1);
}, 120_000);
const expression = readFileSync(file, "utf8");
const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(20_000) })).json();
const page = pages.find((p) => p.type === "page" && p.url.startsWith("https://appassets.androidplatform.net/"));
if (!page) {
  console.log(JSON.stringify({ error: "no Baca page", pages: pages.map((p) => p.url) }));
  process.exit(1);
}
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((ok, bad) => {
  ws.onopen = ok;
  ws.onerror = () => bad(new Error("devtools socket failed"));
});
const timer = setTimeout(() => {
  console.log(JSON.stringify({ error: "timeout" }));
  process.exit(1);
}, 90_000);
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id !== 1) return;
  clearTimeout(timer);
  const r = msg.result;
  if (!r || r.exceptionDetails) {
    console.log(JSON.stringify({ error: r?.exceptionDetails?.exception?.description || msg.error || "failed" }));
    process.exit(1);
  }
  console.log(JSON.stringify(r.result.value ?? null));
  process.exit(0);
};
ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
