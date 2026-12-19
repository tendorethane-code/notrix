// Runs inside NoTrix's WebView (see cdp.mjs): starts "Simpan sebagai file baru" for buku.pdf exactly like
// web/js/host.js does (numbered base64 chunks, then saveCommit mode "copy"), which opens the system folder picker.
// The smoke test then destroys the Activity (don't-keep-activities) and presses Save: S1 of docs/BRIEF-AI.md.
(async () => {
  const rpc = (m, a = {}) => JSON.parse(window.BacaNative.rpc(JSON.stringify({ m, ...a })) || "null");
  const d = (rpc("recents")?.list || []).find((x) => x.name === "buku.pdf");
  if (!d) return { error: "buku.pdf not in recents" };
  const x = new XMLHttpRequest(); // synchronous on purpose: return before the picker takes the Activity away
  x.open("GET", `/doc/${encodeURIComponent(d.id)}`, false);
  x.overrideMimeType("text/plain; charset=x-user-defined");
  x.send();
  const bin = x.responseText;
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i) & 0xff;
  const token = "copy" + Date.now().toString(36);
  const CH = 768 * 1024;
  for (let i = 0; i < bytes.length; i += CH) {
    let s = "";
    const part = bytes.subarray(i, i + CH);
    for (let k = 0; k < part.length; k += 0x8000) s += String.fromCharCode(...part.subarray(k, k + 0x8000));
    if (rpc("saveChunk", { token, index: i / CH, b64: btoa(s) })?.ok !== true) return { error: "chunk refused" };
  }
  const sha256 = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const ok = rpc("saveCommit", { token, mode: "copy", id: d.id, name: "notrix-s1.pdf", total: bytes.length, sha256 })?.ok === true;
  return { commit: ok, bytes: bytes.length, token };
})()
