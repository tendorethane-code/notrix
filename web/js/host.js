// Where documents come from.
// - Android: the Kotlin shell exposes one function, BacaNative.rpc(json) -> json, and pushes events
//   through window.__bacaNative(json). Documents are served by the shell at /doc/<id>.
// - Browser (desktop, iPhone, dev, tests): files come from the picker / drag-drop and are kept in
//   IndexedDB so "Terakhir dibuka" can reopen them.
import { fileId, upsertRecent } from "./logic.js";

const token = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-6);

/** Base64 of a byte range without blowing the call stack on big arrays. */
function b64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function createHost(onEvent) {
  if (window.BacaNative && typeof window.BacaNative.rpc === "function") return androidHost(onEvent);
  return webHost(onEvent);
}

function androidHost(onEvent) {
  const call = (m, args = {}) => {
    try {
      const res = window.BacaNative.rpc(JSON.stringify({ m, ...args }));
      return res ? JSON.parse(res) : null;
    } catch (e) {
      console.warn("BACA rpc failed", m, e);
      return null;
    }
  };
  const waiting = new Map(); // save token -> resolve
  let speakDone = null; // { id, resolve, reject }
  let ttsInfo = null;
  window.__bacaNative = (json) => {
    try {
      const ev = typeof json === "string" ? JSON.parse(json) : json;
      if (ev?.type === "saved" && waiting.has(ev.token)) {
        waiting.get(ev.token)(ev);
        waiting.delete(ev.token);
        return;
      }
      if (ev?.type === "tts") {
        if (ev.state === "ready") ttsInfo = { indonesian: !!ev.indonesian };
        if (ev.state === "unavailable") ttsInfo = { unavailable: true };
        if (speakDone && (ev.id === speakDone.id || ev.state === "unavailable")) {
          const p = speakDone;
          speakDone = null;
          ev.state === "done" ? p.resolve() : p.reject(new Error(ev.state));
        }
        onEvent(ev);
        return;
      }
      onEvent(ev);
    } catch (e) {
      console.warn("BACA bad native event", e);
    }
  };
  return {
    kind: "android",
    ready: () => call("ready") || {},
    listRecents: async () => call("recents")?.list || [],
    pick: () => call("pick"),
    remove: async (id) => call("remove", { id }),
    source: async (doc) => ({ url: `/doc/${encodeURIComponent(doc.id)}` }),
    share: (id) => call("share", { id }),
    canShare: true,
    setKeepAwake: (on) => call("keepAwake", { on: !!on }),
    setImmersive: (on) => call("immersive", { on: !!on }),
    setVolumeKeys: (on) => call("volumeKeys", { on: !!on }),
    setChrome: (dark, color) => call("chrome", { dark: !!dark, color: String(color) }),
    setReading: (on) => call("reading", { on: !!on }),
    openExternal: (url) => call("openUrl", { url: String(url) }),
    exit: () => call("exit"),
    setBrightness: (v) => (call("brightness", { value: v }), true),
    setLockRotation: (on) => call("lockRotation", { on: !!on }),
    canWrite: async (doc) => !!call("canWrite", { id: doc.id })?.ok,
    /** { ok: can be overwritten, local: NoTrix's own copy (the file in the app it came from stays as it was) } */
    writeInfo: async (doc) => {
      const r = call("canWrite", { id: doc.id });
      return { ok: !!r?.ok, local: !!r?.local };
    },
    tts: {
      info: () => ttsInfo,
      speak(text, rate) {
        const id = token();
        if (speakDone) speakDone.reject(new Error("stopped"));
        return new Promise((resolve, reject) => {
          speakDone = { id, resolve, reject };
          call("ttsSpeak", { id, text, rate });
        });
      },
      stop() {
        if (speakDone) speakDone.reject(new Error("stopped"));
        speakDone = null;
        call("ttsStop");
      },
    },
    /** Sends the new PDF to the shell. mode "over" replaces doc; "copy" asks the user where to save. */
    async save(doc, bytes, mode, name) {
      const t = token();
      const CH = 768 * 1024;
      for (let i = 0; i < bytes.length || i === 0; i += CH) {
        const ok = call("saveChunk", { token: t, index: i / CH, b64: b64(bytes.subarray(i, i + CH)) })?.ok;
        if (!ok) return { ok: false, error: "File terlalu besar atau penyimpanan penuh." };
        if (i + CH >= bytes.length) break;
        await new Promise((r) => setTimeout(r, 0)); // keep the page responsive
      }
      const done = new Promise((resolve) => waiting.set(t, resolve));
      // SHA-256 of the bytes as PDF.js made them; the shell hashes what it decoded and refuses a mismatch.
      const sha256 = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
      if (!call("saveCommit", { token: t, mode, id: doc.id, name, total: bytes.length, sha256 })?.ok) {
        waiting.delete(t);
        return { ok: false, error: "Gagal menyimpan." };
      }
      return done;
    },
  };
}

const DB_NAME = "baca";
const MAX_BYTES = 400 * 1024 * 1024; // keep at most ~400 MB of PDFs in the browser

function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore("recents", { keyPath: "id" });
      db.createObjectStore("blobs");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx(db, stores, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    let out;
    Promise.resolve(fn(t)).then((v) => (out = v));
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

const reqP = (r) => new Promise((res, rej) => ((r.onsuccess = () => res(r.result)), (r.onerror = () => rej(r.error))));

function webHost(onEvent) {
  let dbP = null;
  const db = () => dbP || (dbP = idb().catch(() => null));
  const memory = new Map(); // fallback when IndexedDB is unavailable (private mode)

  async function allRecents() {
    const d = await db();
    if (!d) return [...memory.values()].map(({ blob, ...r }) => r);
    return tx(d, ["recents"], "readonly", (t) => reqP(t.objectStore("recents").getAll()));
  }

  async function addFile(file) {
    const entry = {
      id: fileId(file.name, file.size, file.lastModified),
      name: file.name || "Dokumen.pdf",
      size: file.size,
      opened: Date.now(),
    };
    const d = await db();
    if (!d) {
      memory.set(entry.id, { ...entry, blob: file });
      return entry;
    }
    const list = await allRecents();
    const { list: kept, evicted } = upsertRecent(list, entry);
    // Size cap: drop the oldest stored files beyond MAX_BYTES (newest is always kept).
    let total = 0;
    const drop = new Set(evicted);
    for (const r of kept) {
      total += r.size || 0;
      if (total > MAX_BYTES && r.id !== entry.id) drop.add(r.id);
    }
    const sameFileOldIds = list.filter((r) => r.id !== entry.id && r.name === entry.name && r.size === entry.size).map((r) => r.id);
    sameFileOldIds.forEach((id) => drop.add(id));
    await tx(d, ["recents", "blobs"], "readwrite", (t) => {
      const rs = t.objectStore("recents");
      const bs = t.objectStore("blobs");
      for (const id of drop) {
        rs.delete(id);
        bs.delete(id);
      }
      rs.put(entry);
      bs.put(file, entry.id);
    });
    return entry;
  }

  const input = document.createElement("input");
  input.type = "file";
  input.accept = "application/pdf,.pdf";
  input.hidden = true;
  input.id = "filePicker";
  document.body.appendChild(input);
  input.addEventListener("change", async () => {
    const f = input.files?.[0];
    input.value = "";
    if (f) onEvent({ type: "open", doc: await addFile(f) });
  });

  // Drag and drop (laptop).
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", async (e) => {
    e.preventDefault();
    const f = [...(e.dataTransfer?.files || [])].find((x) => /pdf$/i.test(x.type) || /\.pdf$/i.test(x.name));
    if (f) onEvent({ type: "open", doc: await addFile(f) });
  });

  // Installed PWA on desktop Chrome/Edge: "Open with Baca".
  if ("launchQueue" in window) {
    window.launchQueue.setConsumer(async (params) => {
      const h = params.files?.[0];
      if (h) onEvent({ type: "open", doc: await addFile(await h.getFile()) });
    });
  }

  return {
    kind: "web",
    ready: () => ({}),
    listRecents: async () => (await allRecents()).sort((a, b) => b.opened - a.opened),
    pick: () => input.click(),
    async remove(id) {
      memory.delete(id);
      const d = await db();
      if (d)
        await tx(d, ["recents", "blobs"], "readwrite", (t) => {
          t.objectStore("recents").delete(id);
          t.objectStore("blobs").delete(id);
        });
    },
    async source(doc) {
      let blob = memory.get(doc.id)?.blob;
      const d = await db();
      if (!blob && d) {
        blob = await tx(d, ["blobs"], "readonly", (t) => reqP(t.objectStore("blobs").get(doc.id)));
        // Touch: reopening moves it to the top.
        await tx(d, ["recents"], "readwrite", (t) => t.objectStore("recents").put({ ...doc, opened: Date.now() }));
      }
      if (!blob) throw new Error("FILE_GONE");
      return { data: new Uint8Array(await blob.arrayBuffer()) };
    },
    canShare: false,
    share: () => {},
    setKeepAwake: (() => {
      let lock = null;
      return async (on) => {
        try {
          if (on && "wakeLock" in navigator) lock = await navigator.wakeLock.request("screen");
          else if (!on && lock) (await lock.release(), (lock = null));
        } catch {
          /* not allowed: fine */
        }
      };
    })(),
    setImmersive: () => {},
    setVolumeKeys: () => {},
    setChrome: (dark, color) => {
      document.querySelector('meta[name="theme-color"]')?.setAttribute("content", color);
    },
    setReading: () => {},
    openExternal: (url) => window.open(url, "_blank", "noopener"),
    exit: () => {},
    setBrightness: () => false, // the page dims itself
    setLockRotation: () => {},
    canWrite: async () => true, // the copy kept in this browser
    writeInfo: async () => ({ ok: true, local: true }),
    tts: webSpeech(),
    async save(doc, bytes, mode, name) {
      const blob = new Blob([bytes], { type: "application/pdf" });
      if (mode === "copy") {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = name;
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 30000);
        return { ok: true, downloaded: true };
      }
      const entry = { ...doc, size: blob.size, opened: Date.now() };
      delete entry.external;
      const d = await db();
      if (d) {
        await tx(d, ["recents", "blobs"], "readwrite", (t) => {
          t.objectStore("recents").put(entry);
          t.objectStore("blobs").put(blob, entry.id);
        });
      } else memory.set(entry.id, { ...entry, blob });
      return { ok: true, doc: entry };
    },
  };
}

/** Read aloud in a browser (Web Speech API). */
function webSpeech() {
  const synth = globalThis.speechSynthesis;
  let current = null;
  const voice = () => synth?.getVoices?.().find((v) => /^id(-|_|$)/i.test(v.lang)) || null;
  return {
    info: () => (synth ? { indonesian: !!voice() } : { unavailable: true }),
    speak(text, rate) {
      if (!synth || typeof SpeechSynthesisUtterance === "undefined") return Promise.reject(new Error("unavailable"));
      if (current) current.reject(new Error("stopped"));
      synth.cancel();
      return new Promise((resolve, reject) => {
        const u = new SpeechSynthesisUtterance(text);
        u.lang = "id-ID";
        const v = voice();
        if (v) u.voice = v;
        u.rate = rate;
        current = { resolve, reject };
        u.onend = () => (current?.resolve(), (current = null));
        u.onerror = (e) => (current?.reject(new Error(e.error || "error")), (current = null));
        synth.speak(u);
      });
    },
    stop() {
      if (current) current.reject(new Error("stopped"));
      current = null;
      synth?.cancel();
    },
  };
}
