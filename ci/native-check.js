// Runs inside Baca's WebView (see cdp.mjs). Calls the native bridge exactly like web/js/host.js does:
// overwrite a local copy with "annotated" bytes, read aloud a short text, set the window brightness.
(async () => {
  const rpc = (m, a = {}) => JSON.parse(window.BacaNative.rpc(JSON.stringify({ m, ...a })) || "null");
  const events = [];
  const orig = window.__bacaNative;
  window.__bacaNative = (j) => {
    try { events.push(typeof j === "string" ? JSON.parse(j) : j); } catch {}
    return orig && orig(j);
  };
  const waitEvent = async (pred, ms) => {
    for (let t = 0; t < ms; t += 200) {
      const e = events.find(pred);
      if (e) return e;
      await new Promise((r) => setTimeout(r, 200));
    }
    return null;
  };
  const out = {};
  try {
    // 1) Save over: the copy Baca made of a file shared with a temporary grant.
    const list = rpc("recents")?.list || [];
    const d = list.find((x) => x.name === "salinan-baca.pdf");
    if (!d) out.save = "skip: no local copy";
    else {
      out.canWrite = rpc("canWrite", { id: d.id })?.ok;
      const url = `/doc/${encodeURIComponent(d.id)}`;
      const before = new Uint8Array(await (await fetch(url, { cache: "no-store" })).arrayBuffer());
      const mark = new TextEncoder().encode("\n%baca-save-test\n");
      const bytes = new Uint8Array(before.length + mark.length);
      bytes.set(before);
      bytes.set(mark, before.length);
      // Same chunking as host.js (base64 of 768 KB parts).
      const token = "smoke" + Date.now().toString(36);
      const CH = 768 * 1024;
      let ok = true;
      const b64 = (part) => {
        let s = "";
        for (let k = 0; k < part.length; k += 0x8000) s += String.fromCharCode(...part.subarray(k, k + 0x8000));
        return btoa(s);
      };
      // A chunk out of order and a wrong byte count must be refused (0.2.2).
      rpc("saveChunk", { token: token + "o", index: 0, b64: b64(bytes.subarray(0, 10)) });
      out.rejectsSkippedChunk = rpc("saveChunk", { token: token + "o", index: 2, b64: b64(bytes.subarray(10, 20)) })?.ok === false;
      out.rejectsWrongTotal = rpc("saveCommit", { token: token + "o", mode: "over", id: d.id, total: 999 })?.ok === false;
      const sha = async (b) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", b))].map((x) => x.toString(16).padStart(2, "0")).join("");
      const sha256 = await sha(bytes);
      // One wrong byte, same length: refused (0.3.0, GPT round 2 G34).
      const bad = bytes.slice(); bad[bad.length - 3] ^= 1;
      for (let i = 0; i < bad.length; i += CH) rpc("saveChunk", { token: token + "h", index: i / CH, b64: b64(bad.subarray(i, i + CH)) });
      out.rejectsWrongHash = rpc("saveCommit", { token: token + "h", mode: "over", id: d.id, total: bad.length, sha256 })?.ok === false;
      for (let i = 0; i < bytes.length && ok; i += CH) ok = rpc("saveChunk", { token, index: i / CH, b64: b64(bytes.subarray(i, i + CH)) })?.ok === true;
      out.chunks = ok;
      out.commit = ok && rpc("saveCommit", { token, mode: "over", id: d.id, name: d.name, total: bytes.length, sha256 })?.ok === true;
      const ev = out.commit ? await waitEvent((e) => e.type === "saved" && e.token === token, 20000) : null;
      out.savedEvent = ev && { ok: ev.ok, size: ev.doc?.size, error: ev.error };
      const after = new Uint8Array(await (await fetch(url, { cache: "no-store" })).arrayBuffer());
      const tail = new TextDecoder().decode(after.subarray(after.length - mark.length));
      out.save = after.length === bytes.length && tail === "\n%baca-save-test\n" ? "ok" : `bad: ${before.length} -> ${after.length}`;
      // A file that is not a PDF must be refused.
      // Right length and hash, but not a PDF: refused by the %PDF- check.
      rpc("saveChunk", { token: token + "x", index: 0, b64: btoa("hello") });
      out.rejectsNonPdf = rpc("saveCommit", { token: token + "x", mode: "over", id: d.id, total: 5, sha256: await sha(new TextEncoder().encode("hello")) })?.ok === false;
    }

    // 2) Read aloud: an answer must come back (done, or unavailable when the image has no TTS engine).
    rpc("ttsSpeak", { id: "smoke1", text: "Halo, ini tes membaca.", rate: 1.5 });
    const t = await waitEvent((e) => e.type === "tts" && (e.id === "smoke1" || e.state === "unavailable"), 45000);
    out.tts = t ? t.state : "no answer";
    out.ttsReady = events.find((e) => e.type === "tts" && e.state === "ready") || null;

    // 3) Brightness for this window only.
    rpc("brightness", { value: 30 });
  } catch (e) {
    out.error = String(e && e.stack || e);
  } finally {
    window.__bacaNative = orig;
  }
  return out;
})()
