// Crashes the renderer of NoTrix's WebView through DevTools (debug builds only): the shell must recover
// (onRenderProcessGone -> recreate) instead of the whole app dying. Usage: node cdp-crash.mjs <port>
const [port] = process.argv.slice(2);
setTimeout(() => process.exit(0), 10_000);
const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(20_000) })).json();
const page = pages.find((p) => p.type === "page" && p.url.startsWith("https://appassets.androidplatform.net/"));
if (!page) {
  console.log("no NoTrix page");
  process.exit(1);
}
const ws = new WebSocket(page.webSocketDebuggerUrl);
ws.onopen = () => {
  ws.send(JSON.stringify({ id: 1, method: "Page.crash" }));
  console.log("crash sent");
  setTimeout(() => process.exit(0), 1500);
};
ws.onerror = () => (console.log("devtools socket failed"), process.exit(1));
