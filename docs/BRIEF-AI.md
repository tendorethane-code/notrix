# BRIEF FOR SPARRING AIs (GPT / Gemini): copy this whole file

**Round 3** (NoTrix 0.3.0 release candidate, not released). Round 1 and 2 verdicts are at the end: do not repeat
points already decided there unless you have new evidence. Number from **G39** (GPT) and **M20** (Gemini).
New since round 2: the section "Changes since round 2" (read that first). The repository is now public:
https://github.com/tendorethane-code/notrix (branch main). If you can browse it, you may check the code there and
label that [verified]; the excerpts below are the real code either way.

You are a sparring partner reviewing an Android app built by another AI (Claude) for one owner. The owner relays your
answer by copy-paste and does not want to re-explain anything, so everything you need is below. You cannot see the
repository; the code excerpts here are the real code (shortened only where marked `…`).

Reply in **English** for the technical part, then a **short casual-Indonesian summary** (5–8 lines) for the owner.

## Ground rules
- Find real bugs, risks and improvements. Do not praise; do not restate the brief.
- Label every claim **[verified]** (you checked a source or ran something; say which), **[reasoned]** (follows from
  the code/brief) or **[guess]**. Do not label a guess as verified. If you cite Android/Chromium/PDF.js behaviour from
  memory, it is [reasoned] or [guess], not [verified].
- Number your points: GPT uses G1, G2, …; Gemini uses M1, M2, … Each point: problem → why (evidence) → concrete fix →
  how to test it. Order by impact on the owner.
- The owner decides. Advise, don't lecture.

## The product: NoTrix, an ad-free PDF reader for Android
The owner was fed up with ad-filled PDF apps that are slow to open. Goal: the best PDF *reader* on the phone: opens
instantly from WhatsApp / file manager / browser downloads ("Open with" and "Share"), no ads, no account, **no internet
permission at all**, comfortable UI in Indonesian. Paid-app features: shelf with "continue reading", annotations saved
into the PDF, page grid, read-aloud (TTS), auto-scroll, search, outline, bookmarks, themes (light/sepia/night/AMOLED),
two-page mode, in-app brightness, rotation lock, volume keys turn pages, password PDFs.

Owner's phone: Android 15, mid-range (MediaTek), **Android System WebView 159.0.8154.107**. First real-phone data
(0.2.2, read from the app's own settings screen): a 0.2 MB, 99-page PDF opened from another app in **0.42 s** from the
tap to page 1 drawn, with NoTrix already running. Cold start, big files and saving are not measured on the phone yet;
everything else is from CI emulators and old desktop Chrome builds.

Released: 0.2.2 (versionCode 4). Candidate: 0.3.0 = round-2 fixes + the owner's chosen original design + the items in
"Changes since round 2". Owner's rule: no release until it is finished and at its best; the only exception is what can
only be proven on their own phone. This round decides whether 0.3.0 is ready to go to the phone.

## Architecture
- **Kotlin shell** (`android/`, no AndroidX, minSdk 26, target 35, ~1050 lines): one Activity (`singleTask`) hosting a
  WebView; `DocStore.kt` (recent documents, local copies), `FilesProvider.kt`.
- **Web reader** (`web/`, ~2800 lines JS + CSS/HTML): PDF.js 6.5.438 (legacy build) `PDFViewer` components, plain ES
  modules, no framework. Same code runs in a desktop browser for development (IndexedDB host instead of the shell).
- The page is served from `https://appassets.androidplatform.net/` by `shouldInterceptRequest` (APK assets). Every
  other host gets 403 ("offline by design"). Links inside PDFs open in the external browser.
- Documents are served by the shell at `/doc/<id>` from a `content://` URI (or a local copy).
- **Bridge**: exactly one `@JavascriptInterface` method, `BacaNative.rpc(json)`, answering only when the current page
  is the app's own origin; native → page events through `evaluateJavascript("window.__bacaNative(...)")`.

```kotlin
inner class Bridge {
    @JavascriptInterface
    fun rpc(json: String?): String {
        if (!trusted) return "null"          // trusted = (scheme https && host == appassets…) set in onPageStarted
        val req = try { JSONObject(json ?: return "null") } catch (_: Exception) { return "null" }
        return try { handle(req)?.toString() ?: "null" } catch (e: Exception) { … "null" }
    }
}
// handle(): "ready", "recents", "pick", "remove", "share", "keepAwake", "immersive", "volumeKeys", "reading", "chrome",
// "openUrl" (only http/https/mailto/tel), "exit", "brightness", "lockRotation", "ttsSpeak", "ttsStop", "canWrite",
// "saveChunk", "saveCommit"
```
WebView settings: JS on, DOM storage on, `allowFileAccess=false`, `allowContentAccess=false`, no multiple windows,
Safe Browsing off (nothing loaded from the web), DevTools only in debug builds.

## Opening files ("Open with" / "Share")
Manifest: VIEW for `content` + `application/pdf`, VIEW `content` + `application/x-pdf`, VIEW with BROWSABLE,
SEND and SEND_MULTIPLE for both MIME types. `handleIntent` collects URIs from VIEW data, `EXTRA_STREAM`, the
SEND_MULTIPLE list and `clipData` (content:// only since 0.2.2, distinct, max 20); all are registered on the shelf, the first
opens. A URI with a temporary grant is copied into app storage in the background (600 MB per file and in total,
newest kept, 40 entries max); a URI with a persistable grant is used in place. The app has **no storage permission**.

Verified in the API 34 emulator: the package resolver lists NoTrix for VIEW, BROWSABLE, SEND, SEND_MULTIPLE PDF and
not for images; VIEW and SEND open the file; MediaStore URI with a temporary grant opens and gets copied.
Not verified: SEND_MULTIPLE end to end (`am` cannot send a URI list), real WhatsApp/Telegram/Gmail.
Android does not let an app make itself the default; the user taps "Always".

## Big files: loaded by parts
Files larger than 16 MB (release; 100 KB in debug builds so CI exercises it) are loaded by parts so page 1 shows
without reading the whole file.

**Root cause found in 0.2.1**: up to 0.2.0 this used HTTP `Range` requests answered with 206 by
`shouldInterceptRequest`, and every part after the first failed with "Failed to fetch". Chromium's
`components/embedder_support/android/util/input_stream_reader.cc` (read from Chromium main, not from the WebView 113
branch) applies the request's Range header itself to the InputStream the app returns: it takes the size from
`available()`, rejects a range starting past it (`ERR_REQUEST_RANGE_NOT_SATISFIABLE`), `skip()`s `from` bytes and adds
its own Content-Length (seen in DevTools as a doubled header "65536, 65536"). Since the app had already cut the
part, the first part (from 0) worked and the next one (from 262144, stream of 42347 bytes) failed before any response.
0.1.x therefore could fail to open big files; 0.2.0 fell back to reading the whole file.

Fix: no Range header at all. PDF.js gets a `PDFDataRangeTransport`; parts are fetched as `/doc/<id>?from=X&to=Y`:

```js
// web/js/parts.js (complete, 0.2.2)
// Loading a big PDF by parts from the Android shell.
//
// Why not plain HTTP Range requests: Android WebView applies a Range header itself to the stream an app returns
// from shouldInterceptRequest (it skips `from` bytes and sets its own Content-Length; Chromium
// components/embedder_support/android/util/input_stream_reader.cc). A part the shell had already cut out then
// broke as soon as PDF.js asked for one past the first chunk ("Failed to fetch", seen on WebView 113). So the
// reader asks for /doc/<id>?from=X&to=Y with no Range header and feeds PDF.js through PDFDataRangeTransport.

export const CHUNK = 65536; // PDF.js default rangeChunkSize
export const RETRY_MS = [0, 400, 1500]; // three tries per part: a busy phone can drop a request

/**
 * Fetches bytes [from, to) of `url`. Returns { bytes, total }; throws with .status on an HTTP error and with
 * .changed when the file's length is not `expectTotal` (the file changed since the first part).
 */
export async function fetchPart(url, from, to, fetchFn = fetch, signal, expectTotal = 0) {
  const r = await fetchFn(`${url}?from=${from}&to=${to - 1}`, { cache: "no-store", signal });
  if (!r.ok) {
    const e = new Error(`part ${from}-${to - 1}: HTTP ${r.status}`);
    e.status = r.status;
    throw e;
  }
  const total = Number(r.headers.get("X-Doc-Length"));
  if (expectTotal && total !== expectTotal) {
    const e = new Error(`file changed while reading (${expectTotal} -> ${total} bytes)`);
    e.changed = true;
    throw e;
  }
  const bytes = new Uint8Array(await r.arrayBuffer());
  const want = Math.min(to, total) - from;
  if (!(total > 0) || bytes.length !== want) throw new Error(`part ${from}-${to - 1}: got ${bytes.length} of ${want} bytes (total ${total})`);
  return { bytes, total };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Builds a PDFDataRangeTransport for `url`. The first chunk is fetched here (it also gives the file length).
 * PDF.js has no way to hear about a failed part from a transport and would wait forever, so:
 * - `onFail(error)` is called when a part still fails after RETRY_MS tries;
 * - `t.retryFailed()` asks again for every part that failed (the page waiting for it then draws);
 * - a part whose reported file length differs from the first one fails ("file changed"), it is never mixed in.
 * `t.abort()` (called by PDF.js when the document is destroyed) cancels the requests still running.
 */
export async function partsTransport(pdfjsLib, url, onFail, fetchFn = fetch, retryMs = RETRY_MS) {
  const first = await fetchPart(url, 0, CHUNK, fetchFn);
  const t = new pdfjsLib.PDFDataRangeTransport(first.total, first.bytes);
  let dead = false;
  const running = new Set(); // AbortControllers
  const failed = new Map(); // begin -> end
  t.abort = () => {
    dead = true;
    for (const c of running) c.abort();
    running.clear();
  };
  const get = async (begin, end) => {
    let last;
    for (const wait of retryMs) {
      if (wait) await sleep(wait);
      if (dead) return null;
      const c = new AbortController();
      running.add(c);
      try {
        return (await fetchPart(url, begin, end, fetchFn, c.signal, first.total)).bytes;
      } catch (e) {
        if (dead) return null;
        last = e;
        if (e.changed) break; // retrying cannot help
      } finally {
        running.delete(c);
      }
    }
    throw last;
  };
  t.requestDataRange = (begin, end) => {
    failed.delete(begin);
    get(begin, end).then(
      (bytes) => bytes && !dead && t.onDataRange(begin, bytes),
      (e) => {
        if (dead) return;
        failed.set(begin, end);
        onFail(e);
      }
    );
  };
  t.retryFailed = () => {
    const list = [...failed];
    for (const [begin, end] of list) t.requestDataRange(begin, end);
    return list.length;
  };
  return t;
}
```

```js
// web/js/main.js, inside openDocInner (0.2.2, shortened where marked)
  let partial = host.kind === "android" && doc.size > (boot.rangeFrom || 16e6) && !!src.url;
  const load = async (byParts) => {
    let partFailed = null;
    let opened = false;
    const failed = new Promise((_, reject) => (partFailed = reject));
    const onPartFail = (e) => {
      console.warn("BACA part failed", e?.message);
      if (!opened) return partFailed(e);
      // After the document opened, PDF.js just waits for the missing part (the page stays blank): say so and
      // offer to ask again. A file that changed while reading has to be opened again instead.
      if (my !== R.opening) return;
      if (e?.changed) toast("File ini berubah waktu dibaca. Buka lagi dari asalnya.", 6000);
      else toast("Sebagian halaman gagal dibaca.", 8000, { label: "Coba lagi", run: () => range?.retryFailed() });
    };
    const range = byParts ? await partsTransport(lib.pdfjsLib, src.url, onPartFail) : null;
    if (my !== R.opening) throw new Error("superseded");
    const task = lib.pdfjsLib.getDocument({
      ...(range ? { range } : src),
      // By parts: 64 KB chunks fetched by parts.js. Otherwise one stream of the whole file, no ranges.
      ...(byParts ? { disableStream: true, disableAutoFetch: true } : { disableRange: host.kind === "android" }),
      cMapUrl: …, standardFontDataUrl: …, wasmUrl: …, iccUrl: …, enableXfa: true,
    });
    R.task = task;
    /* onProgress, onPassword … */
    failed.catch(() => {});
    return Promise.race([task.promise, failed]).then((pdf) => ((opened = true), pdf));
  };
  const missing = (e) => e?.name === "MissingPDFException" || e?.status === 404 || /404|Missing/i.test(e?.message || "");

  let pdf;
  try {
    pdf = await load(partial);
  } catch (e) {
    if (my !== R.opening) return;
    console.warn("BACA open failed", e?.name, e?.message);
    if (e?.name === "PasswordException") return; // cancelled by the user
    // Loading by parts failed: read the whole file instead. Slower for big files, but the file opens.
    if (partial && !missing(e) && e?.name !== "InvalidPDFException") {
      console.warn("BACA range loading failed, reading the whole file");
      const old = R.task;
      R.task = null;
      await old?.destroy().catch(() => {}); // PDF.js: let the old worker go before starting another
      if (my !== R.opening) return;
      partial = false;
      try {
        pdf = await load(false);
      } catch (e2) {
        if (my !== R.opening) return;
        console.warn("BACA open failed again", e2?.name, e2?.message);
        if (e2?.name === "PasswordException") return;
        return failOpen(missing(e2) ? "File ini udah nggak ada atau izinnya habis. Buka lagi dari WhatsApp / File Manager." : "File ini bukan PDF atau rusak.");
      }
    } else {
      return failOpen(
        missing(e)
          ? "File ini udah nggak ada atau izinnya habis. Buka lagi dari WhatsApp / File Manager."
          : "File ini bukan PDF atau rusak."
      );
    }
  }
```

```kotlin
// MainActivity.serveDoc (shortened); request: /doc/<id>[?from=X&to=Y]
val afd = contentResolver.openAssetFileDescriptor(Uri.parse(e.uri), "r")       // 404 if it fails
val length = if (afd.length >= 0) afd.length else afd.parcelFileDescriptor.statSize - afd.startOffset
val ch = FileInputStream(afd.fileDescriptor).channel
val seekable = length > 0 && try { ch.position(afd.startOffset); true } catch (_: Exception) { false }
val base = mutableMapOf("Content-Type" to "application/pdf", "Cache-Control" to "no-store")
if (length > 0) base["X-Doc-Length"] = length.toString()
if (fromParam != null) {
    // invalid / not seekable → 416; else position the channel and serve exactly n bytes with status 200
    ch.position(afd.startOffset + from)
    base["Content-Length"] = n.toString()
    return WebResourceResponse("application/pdf", null, 200, "OK", base, Limited(Channels.newInputStream(ch), n) { afd.close() })
}
// whole file: 200, Limited(…, length) if seekable, else afd.createInputStream()
// Limited.available() = min(limit, Int.MAX_VALUE)   (WebView uses available() as Content-Length)
```

Evidence: unit tests (exact bytes, short answer refused, 404 carries status, three tries, failure reported,
retryFailed, changed length fails without retries, abort cancels the running fetch); Playwright e2e emulating the
shell (no Range header, whole file never read, page 300 of 400 arrives by parts, "Coba lagi" draws a page whose part
failed after opening, whole-file fallback when parts fail while opening); real Chrome 113/124; API 34/35 emulators:
400-page file opens by parts, no Range header reaches the shell. Not measured: speed on the phone for big files,
files of hundreds of MB, providers with unknown length.

## Saving annotations (0.2.2)
PDF.js annotation editor (highlight, ink, free text). Save = `pdf.saveDocument()` → bytes sent to the shell as base64
chunks of 768 KB, each with an index (`saveChunk`; a skipped, repeated or reordered chunk is refused; appended to
`files/saving/save-<token>.pdf`, max 700 MB), then `saveCommit` with the total byte count (must match) and a `%PDF-`
header check.
- Mode "over", NoTrix's own copy: written to `<id>.new`, fsynced, renamed over the copy.
- Mode "over", a file picked with a persistable write grant: its old content is first copied to
  `files/overwrite/<id>.bak`, a `<id>.writing` mark is written, then `openOutputStream(uri, "wt")` + copy + flush +
  fsync when the stream is a FileOutputStream. On failure the backup is written back at once; if NoTrix dies
  mid-write, the next start writes the backup back (mark present) or deletes it (mark absent).
- Mode "copy": a record `files/saving/pending.json` {token, file, name} is written BEFORE `ACTION_CREATE_DOCUMENT`. The
  result handler reads the record when the Activity's fields are empty (new process), writes the file, registers it,
  opens it and shows a toast; on any failure it deletes the empty document the picker created.
- Leftover save files older than 24 h are deleted at start.
Verified in the API 34 and 35 emulators: overwrite of a local copy (bytes checked), refused chunks/totals, and
save-as-copy with NoTrix killed by the system (`am kill`) while the picker was open: the new process found the record
and the saved file had all 31,750 bytes. Not tested: the overwrite journal after a kill mid-write; save memory peak.

## Other known limits (already documented to the owner)
- PDF.js in a WebView: slower than native MuPDF/pdfium for huge scans/maps. Needs Android System WebView ≥ 110
  (a too-old WebView shows "update WebView"). PDF.js 6 needs CSS round() (Chrome 125) and relaxed CSS nesting
  (Chrome 120): the stylesheet is lowered with Lightning CSS at vendor time and round(down, X, …) is rewritten to
  calc(X) at runtime only where round() is missing (pixel snapping is lost there).
- Content-Security-Policy meta: script-src 'self' + the hash of one inline script + 'wasm-unsafe-eval'; style-src
  'self' 'unsafe-inline'; object/frame none. No PDF.js scripting manager. XFA rendering on.
- No reflow, no OCR, no form filling/signing, no text editing, no sync, no iOS build.

## Tests and CI
- 75 local tests (0.3.0 candidate): unit (logic, parts transport incl. retries/abort/changed file, CSP hash, covers), Playwright e2e in mobile
  Chromium (open, zoom, search, themes, annotations, page grid, TTS fallback, Android-shell emulation: parts, retry
  toast, changed file, tap-to-page-1 timing, font scale, tap targets + contrast in 4 themes, design pieces), and compat tests in real Chrome 113 and 124 (page size, A4 proportions,
  canvas coverage, scroll, loading by parts). A compatibility check parses the bundle with Node 20 (V8 11.3).
- CI emulator smoke on API 30 (WebView 83: "update WebView" message only), API 34 (WebView 113) and API 35
  (WebView 124), software GPU, on every push (public repo). 41 checks on 34/35: resolver (VIEW/BROWSABLE/SEND/SEND_MULTIPLE listed, images and
  file:// not), open, render, page geometry measured in the WebView, volume keys, Back returns to the caller, big
  file by parts with no Range header, recents after restart, password PDF, MediaStore grant + copy, native
  save/TTS/brightness via DevTools, refused save chunks, Share (SEND), file:// refused, S1 save-as-copy with process
  kill, renderer crash (DevTools Page.crash) with the same process surviving.
- Emulator noise identified from ApplicationExitInfo/window dumps, not NoTrix: Play services dying takes the app with
  it ("DEPENDENCY DIED ... FontsProvider"); the launcher's ANR dialog stealing key focus. The smoke names these.

## Changes since round 2 (0.3.0 candidate)

### 1. Public repository, release key out of the repo
The project moved to its own public repo (free CI minutes; the emulator tests now run on every push). Until 0.2.2 the
signing keystore and its password were committed. In a public repo anyone could then sign an APK that installs as an
update over the owner's NoTrix, so the keystore is no longer in the repo: same key (installed phones keep updating
without uninstalling), new strong password, stored as GitHub Actions secrets that the owner pasted in by hand.
`android/app/build.gradle.kts`:
```kotlin
val releaseKeystore = System.getenv("NOTRIX_KEYSTORE")?.takeIf { it.isNotBlank() }?.let { file(it) }
val releasePassword = System.getenv("NOTRIX_KEYSTORE_PASSWORD")
signingConfigs {
    if (releaseKeystore != null && releaseKeystore.exists() && !releasePassword.isNullOrEmpty()) {
        create("notrix") { storeFile = releaseKeystore; storePassword = releasePassword; keyAlias = "baca"; keyPassword = releasePassword }
    }
}
buildTypes {
    getByName("release") { isMinifyEnabled = false; signingConfig = signingConfigs.findByName("notrix") ?: signingConfigs.getByName("debug") }
    getByName("debug") { signingConfigs.findByName("notrix")?.let { signingConfig = it } }
}
```
`.github/workflows/android.yml` (trigger: push to any branch + manual dispatch; jobs web, signing, emulator x3, release):
```yaml
  signing:   # every push: the key in the secrets opens and is the installed app's key; missing secrets only warn
    steps:
      - env: { KS_B64: "${{ secrets.NOTRIX_KEYSTORE_B64 }}", KS_PW: "${{ secrets.NOTRIX_KEYSTORE_PASSWORD }}" }
        run: |
          if [ -z "$KS_B64" ] || [ -z "$KS_PW" ]; then echo "::warning::… not set: a release would fail"; exit 0; fi
          k="$RUNNER_TEMP/check.keystore"
          printf '%s' "$KS_B64" | base64 -d > "$k" || { echo "::error::not valid base64"; exit 1; }
          got=$(keytool -list -v -keystore "$k" -storepass "$KS_PW" -alias baca 2>/dev/null | sed -n 's/.*SHA256: //p' | tr -d ':' | tr 'A-F' 'a-f')
          rm -f "$k"
          [ -n "$got" ] || { echo "::error::does not open with the password"; exit 1; }
          [ "$got" = "f97254c97a75954640812fdb7cd2be4b16fcaf52918237e7fb784bcabb0e24f4" ] || { echo "::error::not the installed app's key"; exit 1; }
  release:
    needs: [web, emulator, signing]
    if: github.ref == 'refs/heads/main' && (contains(github.event.head_commit.message, '[release]') || (github.event_name == 'workflow_dispatch' && inputs.release))
    steps:   # (checkout, node, java …)
      - name: Release key from secrets   # fails when a secret is empty; writes $RUNNER_TEMP/notrix.keystore, NOTRIX_KEYSTORE=… to $GITHUB_ENV
      - name: Build APK                  # env NOTRIX_KEYSTORE_PASSWORD from secrets; ./gradlew assembleRelease; rm -f "$NOTRIX_KEYSTORE"
      - name: Signed with the installed app's key?
        run: |
          got=$("$bt/apksigner" verify --print-certs "NoTrix-${APP_VERSION}.apk" | sed -n 's/.*certificate SHA-256 digest: //p' | head -1)
          [ "$got" = "f97254c9…0e24f4" ] || { echo "::error::wrong signing certificate"; exit 1; }
      - name: Publish notrix-latest      # git tag -f + push; gh release upload --clobber FIRST, then delete older assets
```
Workflow-level `concurrency: { group: notrix-android-${{ github.ref }}, cancel-in-progress: true }`. Tested: locally
(right key passes, wrong password and a cut-off value fail, empty secrets warn) and on GitHub with the owner's secrets
("release key OK" with the expected fingerprint). The release job itself has not run yet in the new repo.

### 2. Phone font size (round-2 M18)
The WebView has always had `textZoom = 100`, so Android's font size setting was ignored. Raising textZoom would also
scale the PDF.js text layer (selection would drift off the words), so it stays 100 and the page scales only its own UI
text. Kotlin sends `fontScale` in the `ready` reply and in a `system` event from `onConfigurationChanged`
(`fontScale` added to the activity's `android:configChanges`). Page:
```js
export function uiFontScale(f) { const n = Number(f); if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.min(1.6, Math.max(0.85, Math.round(n * 100) / 100)); }           // logic.js (unit-tested)
function setFontScale(f) { const fs = uiFontScale(f);                              // main.js
  document.documentElement.style.setProperty("--fs", String(fs));
  document.documentElement.classList.toggle("fs-large", fs >= 1.15); }
```
All 57 UI font sizes in `app.css` became `calc(Npx * var(--fs, 1))`, shorthands included
(`font: 650 calc(19px * var(--fs, 1))/1.25 var(--serif)`); no rule under `.pdfViewer`/`.textLayer` is touched. At
`fs-large` the edit bar drops the "Selesai" label (icon + aria-label stay) so "Simpan" stays on screen; status lines
wrap (2-line clamp) instead of being cut. e2e test: with fontScale 1.3 the reader title is 1.3x and the PDF text layer
span keeps exactly the same computed font-size; 3 is capped to 1.6.

### 3. Tap targets and contrast (round-2 M18)
A measuring audit (not eyeballing) over shelf, settings, book menu, reader, view sheet, contents, find, page grid,
go-to dialog, autoscroll and edit bar found: icon buttons 44 px, chips 34, book-menu button 36x40, colour swatches 28,
page slider 32, find field 42, edit pills 40; Sepia grey 4.0–4.4:1, the red "Hapus" 3.7–4.4:1. Fixes: icon buttons
48, slider and find field 48 tall, swatches 32 with 16 px gaps, and for compact controls an invisible tap area:
```css
.chip, .chip-btn, .pill-btn, .tab, .text-btn, .swatch, .page-btn, .icon-btn.sm { position: relative; }
.chip::before, …, .doc-more::before { content: ""; position: absolute; left: 50%; top: 50%;
  width: max(100%, 48px); height: max(100%, 48px); transform: translate(-50%, -50%); }
```
Greys and a per-theme `--danger` recomputed to >= 4.6:1 on every surface they sit on. The audit is now an e2e test:
for every visible control on top, `elementFromPoint` at centre ±23 px in both axes must hit the control; text contrast
(WCAG AA, effective background = first opaque ancestor) in all four themes. It fails on the old 44 px buttons and on
the old Sepia grey. Not audited: the read-aloud bar (no TTS voice in the test browser).

### 4. Original design (the owner chose each from rendered options)
- Wordmark "Kolofon": Cinzel capitals (OFL, outlined into SVG paths at build time, font not shipped) between gilt
  rules; inline SVG in the header with `role="img" aria-label="NoTrix"`.
- Icons: all 44 redrawn as one set. Each `<symbol>` holds two drawings: two-tone (line + 17% fill) shown normally, and
  a solid one (shape filled, details cut out with an SVG `<mask>` defined inside the symbol) shown when the button is
  pressed/selected. Switched with inherited custom properties, because CSS selectors cannot reach into `<use>`:
```html
<symbol id="i-bookmark" viewBox="0 0 24 24"><mask id="icm-bookmark" maskUnits="userSpaceOnUse" …>…</mask>
  <g style="display:var(--ic-off,inline)">…two-tone…</g><g style="display:var(--ic-on,none)"><rect … mask="url(#icm-bookmark)"/></g></symbol>
```
```css
.icon-btn[aria-pressed="true"], .tool[aria-pressed="true"] svg, .seg button[aria-pressed="true"] svg, … { --ic-off: none; --ic-on: inline; }
```
  Checked by screenshot in Chromium and real Chrome 113 (light and dark): identical, pressed states solid.
- Placeholder cover "Kain" for a PDF without a thumbnail (e.g. the extra files of a multi-share, a locked PDF): a
  cloth binding whose colour comes from an FNV-1a hash of the title, title in gold, inserted with `innerHTML`. Title
  escaping: `s.replace(/[&<>"']/g, …)` to entities; unit tests: markup in a file name stays text, ids unique per cover,
  wrap/cut rules.
- Empty shelf illustration "Rak & Segel": inline SVG coloured by CSS variables per theme.

### 5. Smaller changes
- Otomatis theme on a dark phone: the app chrome goes dark but PDF pages are NOT inverted (only an explicit Malam/Hitam
  inverts them); covers are still dimmed (brightness .88) because they sit on dark chrome. Owner's choice.
- "Timpa" (overwrite) now checks free space first (`File.usableSpace` of the journal dir, or of the app's files dir for
  a local copy, must exceed the file size + 8 MB) and says how many MB are missing; the original is not touched.
  Built and code-reviewed only: not exercised on a device or emulator.
- CI emulator smoke on API 35: once in 4 runs (same code) the step "Back returns to the app below" failed: the app
  logged `moved to back: true` (moveTaskToBack) yet `dumpsys` showed NoTrix as top resumed activity a few seconds
  later. The other 3 runs, and every API 30/34 run, passed. Cause unknown; the failure dump now prints the home
  activity, the task stack, any "not responding" window and window-manager events. On a real phone the app below is
  WhatsApp or the file manager, not the emulator launcher.

### Test status of the candidate (commit 1a8f6bd and later)
Local: 75/75 (unit + Playwright mobile Chromium + real Chrome 113 and 124). CI: web, signing, emulator API 30 (7/7
checks, WebView 83 only checks the "update WebView" message), API 34 (41/41) and API 35 (41/41) green.
Not proven anywhere yet: the release job end to end; installing 0.3.0 over 0.2.2 on the phone; cold start and 50+ MB
scans on the phone; real WhatsApp/Telegram shares; TTS voice; recovery after the app is killed in the middle of
"Timpa"; the free-space refusal; the font-size path on the real phone.

## What we want from you (round 3)
1. **Release safety.** Read the signing setup and the workflow. Can it publish an APK the installed app will refuse,
   leak the key or password (logs, `GITHUB_ENV`, cache, artifacts, forks, a manual run on another branch), or leave the
   release page broken? Is the fingerprint check sound (apksigner output format, v1/v2/v3, rotation)?
2. **Font scale.** Pitfalls of `calc(Npx * var(--fs))` inside `font` shorthands on WebView 110–159;
   `onConfigurationChanged` for fontScale with `configChanges`; layouts sized in px that will clip at 1.3–1.6; is capping
   at 1.6 acceptable for accessibility; anything that still ignores the phone's setting (dialogs, toasts, PDF.js UI)?
3. **Icons.** Risks of `<mask>` inside `<symbol>` used through `<use>` many times, and of `display: var(--x)` switching,
   on WebView 110–159: rendering bugs, performance on a mid-range phone, hit testing, accessibility of the pressed state.
4. **Placeholder covers.** Any injection path from a file name into the cover SVG or elsewhere (`innerHTML`), memory or
   jank with many covers on the shelf.
5. **Free-space check.** Is `File.usableSpace` the right measure on Android 15 for the journal / app files directory;
   is 8 MB margin sensible; anything that can still fill the disk mid-write?
6. **The API 35 Back flake.** What can bring an activity back to the top after `moveTaskToBack(true)` returned true,
   and is there a real-phone risk (Android 15, predictive back, `onBackPressed` deprecation)?
7. **Release gate.** Given the status above, what would you block 0.3.0 on, and what exactly should the owner try on the
   phone first (ordered checklist, each item with what "pass" looks like)?
8. Anything in earlier decisions below you think is wrong, with evidence.

## Round 1 verdicts (Claude, checked against the code; shipped in 0.2.2)
Accepted and done:
- G1/M1 part failing after open: 3 tries (0/400/1500 ms), then a toast "Sebagian halaman gagal dibaca" with
  "Coba lagi" (`t.retryFailed()` re-requests the failed parts; PDF.js then draws the waiting page). Tested in e2e.
- G3/M8a real cancellation: one AbortController per request, `abort()` cancels them, no retry after abort. PDF.js 6.5
  calls `pdfDataRangeTransport.abort()` from `cancelAllRequests` [verified in the bundled source].
- G6 fallback awaits `oldTask.destroy()` before loading the whole file.
- G7 a part whose `X-Doc-Length` differs from the first one fails at once ("file changed"), never mixed in. The
  first version of this check was shadowed by the length check; an e2e test caught it.
- G8/M3 (S1) pending save record on disk before the picker; a recreated Activity finishes the write, opens the
  saved copy and toasts; a failed write deletes the empty document the picker created. Emulator test uses
  don't-keep-activities.
- G9/M5 (S2) external overwrite: old content backed up first, written back on failure, and a `.writing` mark makes the
  next start undo an overwrite that was cut off. Local copies: written, fsynced, renamed.
- G12 save chunks carry an index (skipped/repeated/reordered refused) and commit checks the byte count. No SHA-256:
  the bridge is in-process JNI, bytes are not corrupted in transit; order and count are what can go wrong.
- G10/M10 (S3) the overwrite button says "Simpan di salinan NoTrix" + "file asli di WhatsApp nggak berubah".
- G14 CSP meta: script-src self + hash of the one inline script + 'wasm-unsafe-eval'; object/frame none. Mutation-
  tested (a wrong hash fails the e2e suite). GHSA-hq66-cqwq-w95j / CVE-2026-16633 [verified on GitHub]: affects
  >= 5.6.83 < 6.2.108 with enableScripting; NoTrix is on 6.5.438 and sets up no scripting manager.
- G15 per-file copy cap (600 MB) for incoming streams; M4 `file://` removed from the filters and refused in code.
- G5/M8c unknown-length descriptors: length = statSize - startOffset.
- G17 tap-to-first-page time recorded (process start for cold starts) and shown in the app's settings.
- G21/G23/M2 Android 15 emulator (API 35) added to CI.
- G22 renderer crash test (DevTools `Page.crash`); the dead WebView is now removed and destroyed before recreate().
Rejected or already done, with the reason:
- M8b "superseded falls into the whole-file fallback": the catch returns first when `my !== R.opening` [verified].
- M8d `Limited.available()` returns the remaining count (`limit` is decremented on read) [verified].
- M9 `trusted` not volatile: it is `@Volatile` [verified]. M10 volume keys vs TTS: volume keys are released while
  TTS speaks (`onSpeaking`) [verified]. G20 scrubber: exists (drag handle with page bubble). G18 position restore:
  exists (per PDF fingerprint: page, offset, zoom). G25 `onNewIntent`: handled. G26: the APK has no native libs.
  G27: release signed with a fixed key (since 0.3.0 no longer in the repo: CI secrets + certificate check). M2 insets: system bars + display cutout already applied;
  predictive back is only enforced for targetSdk 36 [reasoned, not checked on the phone].
- G13 `addWebMessageListener` needs AndroidX (the shell has none). Risk judged low: the page loads only the app's
  own files, no iframes, other hosts get 403; CSP adds `frame-src 'none'`.
- G16 Safe Browsing: nothing is ever loaded from the web inside the WebView; links open in the browser.
- M7 smaller save chunks: no gain shown; S4 (save memory) to be measured on the phone first.
- M6 per-part `openAssetFileDescriptor`: measure on the phone before caching descriptors.
Deferred: G19 offline OCR (large: model + language data), XFA off (kept on so XFA-only forms still show).

Found by Claude after round 1 while adding the Android 15 emulator (not raised by either reviewer):
- On WebView 124 every page was 0 px tall: PDF.js 6 sets page/layer sizes inline as `round(down, <size>,
  var(--scale-round-x))`; CSS round() arrived in Chrome 125, and a declaration with var() is only rejected at
  computed-value time, so the height fell back to auto = 0. On WebView 113 the page showed 2.6x too big and cropped:
  `pdf_viewer.css` has 369 nested rules and Chrome < 120 drops the relaxed ones (canvas lost position:absolute).
  Reproduced locally with Chrome for Testing 113/124. Fixed: Lightning CSS lowers the stylesheet to Chrome 110 at
  vendor time; round() is rewritten to calc() at runtime only where unsupported. Both fixes mutation-tested against
  new compat tests that run in real Chrome 113 and 124. The emulator smoke had passed because it only checked that
  the screen was not blank; it now checks page width, A4 proportions, canvas coverage and scroll extent.
- The random app deaths in CI were Android's "DEPENDENCY DIED: depends on provider com.google.android.gms/.fonts.
  provider.FontsProvider in dying proc" (ApplicationExitInfo): the emulator's Play services died.

## Round 2 verdicts (Claude, checked against the code; in 0.3.0, not released yet)
Fixed, each with its own test unless marked otherwise:
- G28 a part could hang forever: every try has a 15 s deadline (its own AbortController); abort also ends retry waits.
- G38 permanent errors (400/403/404/410/416) are reported at once, not retried.
- G30 a file of unknown size is read by parts too, never loaded whole.
- G29 "Coba lagi" no longer lives only in an 8 s toast: a pill (48 px, thumb zone) stays while parts are failing.
- G31 same-length changes: `X-Doc-Version` = SHA-256 of length + first and last 4 KB, cached per fstat identity.
  Content-based on purpose: an identity-based version flagged every WhatsApp PDF as "changed" once its background
  copy finished (found by Claude while fixing this).
- G33/M13 save-as-copy: the pending record goes "picking" -> "writing" (with the destination URI, write grant taken
  as persistable) and a "writing" record is resumed at next start; if it still fails, the PDF is kept on the shelf.
  The 24 h cleanup spares the files a pending record points to; records older than 7 days are dropped.
- G32/M12 overwrite journal: backup byte count checked against the source and fsynced, mark written atomically and
  holding the URI, journaled entries pinned (no eviction, permission kept) until recovery ends; recovery deletes the
  mark only after the restore was written and fsynced. Free space for the backup is now checked first (M12 point 4,
  added after the first 0.3.0 pass; built, not tested on a device).
- G34 SHA-256 of the whole save, checked at commit. Round 1's "in-process, so no corruption" argument was incomplete
  (it ignored base64/JSON handling and bugs on our side); GPT was right.
- M15 a part that fails in the gap between PDF.js opening and `opened = true` is no longer lost: right after that
  line the transport's failure count (and a "changed" flag) is checked and shows the "Coba lagi" pill.
- M14 (part): a "file changed" failure is never offered to "Coba lagi"; `sleep` is abortable.
- M18/G37 (part): Otomatis on a dark phone now darkens the app only; pages are inverted only by an explicit Malam or
  Hitam. Hitam text is #d8d4cc on #000 (not white).
Rejected, with the reason:
- M14 "two requests for the same chunk": PDF.js 6.5 asks for a chunk once (`_requestsByChunk`) and only again after
  its data arrived; `retryFailed()` only re-requests parts that failed [verified in the bundled source].
- M12 "URI lost when the entry is evicted": the URI is in the mark file. The real gap next to it (the write grant
  released on eviction) was fixed by pinning.
Kept: M19/XFA on (forms that are XFA-only would show blank; no exploit known in 6.5.438). M17/G35 calc() fallback for
WebView < 125 (the owner's WebView 159 never uses it; compat tests in Chrome 113/124 pass).
Open, needs the owner's phone: G36/M16 cold start and 50+ MB scans (the app already records tap-to-first-page,
cold starts included); M18 font scale 1.3 and one-handed use; S4 memory while saving a big PDF.


## Round 3 verdicts (Claude, checked against the code; in 0.3.0, not released yet)
Labels: [verified] = checked in the code, a run, a test or official docs; [reasoned]; [guess].

Fixed:
- G41 (GPT) "Timpa" trusted a write that did not throw [verified in `DocStore.writeTo`]. Now `SafeIo.overwrite`: every
  byte must go out, then the file is read back and compared by length and SHA-256 before the backup and mark go. A
  mismatch is undone at once; if the undo fails too, the mark and backup stay and the next start undoes it. A
  destination that cannot be read back fails the overwrite. Save-as-copy uses the same check (a new file has no old
  content at stake, so there the byte count alone is accepted when it cannot be read back). 11 JVM tests with fake
  providers (short write that returns normally, throw half-way, corrupted byte, failing close(), failing undo,
  kill mid-write, unreadable, full phone); three deliberate breaks of `SafeIo` were each caught by them.
- G43/G49/M22 unknown-size backup [verified]: the backup was sized from the new PDF. Now an unknown size caps the
  backup at free space minus the reserve and refuses ("Ruang HP nggak cukup…") with the original untouched; a known
  size caps it at that size. Reserve raised from 8 MB to max(16 MB, 5 %) (Gemini M22). `usableSpace` stays a hint,
  which is why the copy itself is capped too.
- G42 save-as-copy ignored a failed "writing" record [verified]. Now no record = no write: the PDF goes to the shelf
  as a NoTrix copy (rename, needs no space) and the empty picked file is removed. A failed persistable grant is
  logged; a restart mid-write then already falls back to the shelf (existing `finishCopy` path).
- G40 secrets next to npm [verified]: the release job now builds without secrets (`npm ci --ignore-scripts`), and a
  separate step decodes the key, signs with `apksigner` only and deletes it on exit (trap). Token read-only except in
  the release job; `persist-credentials: false` on every checkout; the `signing` check runs on main only. Not done:
  a protected Environment with approval and SHA-pinned actions (one-owner repo; the release job only uses
  GitHub's own actions) [reasoned].
- G45 cert check [verified]: now requires exactly one signer (an APK with two signers whose first matches passed
  the old check; tested locally with a throwaway key), compares the certificate, and checks package, versionName and
  versionCode with aapt2 against `build.gradle.kts`. Publishing order: upload, delete old APKs, edit notes, move the
  tag last (via the API).
- M21 (Gemini) `cancel-in-progress` could cancel a release mid-publish [verified]: off on main.
- G39 version [verified]: 0.3.0 / versionCode 5.
- G44 Back: GPT's premise is wrong for this app: the default of `enableOnBackInvokedCallback` flips only for
  targetSdk 36 (Android 16) [verified, developer.android.com "Behavior changes: Apps targeting Android 16"]; NoTrix
  targets 35. The explicit opt-out is in the manifest anyway (no change today, keeps `onBackPressed` after a move to
  36). New smoke step 13: a real edge swipe with gesture navigation must reach `onBackPressed` and leave the app.
- G46/M25 font scale: GPT was right that fixed bar heights clip [verified with screenshots at 360 px]: at the old cap
  1.6 the reader title rose out of its 56 px bar and "Hitam" left the screen. Fixed (bar text max 1.3x, theme row in
  two rows of three at large sizes) with an e2e test that fails without each fix. The page now gets the phone's own
  curve at 14 sp (Android 14+ grows large text less), so 200 % no longer means 2x; the cap stays 1.6 [reasoned: at
  2.0 the "Cara baca" labels collide and the bottom bar overflows]. Smoke step 14 checks the curve on API 34/35.
  No JS sets font sizes inline [verified: only the cover SVG, which scales with the cover].
- G48 cover title: cut to 240 characters before any work (test: 1.6 M characters).
- G47/M24 icons: sprite is not `display:none` [verified]; new pixel test: the solid copy is filled with its cut-outs,
  two unpressed copies of the same symbol stay identical; removing the mask or hiding the sprite fails it.
- CI run of 2861ba6 failed (GPT) [verified]: Play services died (NOTE now). The next run (aa8b8de) failed on Claude's
  own bug in that fix (`RC_GMS` unset under `set -u`), with 38/38 checks passed before it; fixed.

Rejected or not applicable:
- M20 (Gemini) old keystore in the public history: not the case [verified three ways: no keystore path in any of
  the 11 commits, the old keystore blob is not among the repo's objects, the old password appears in no commit]. The
  key only exists in the owner's private repo history.
- M23 API 35 Back flake: agreed, no code change without new evidence; diagnosis is printed when it happens.

Open, needs the owner's phone: install over 0.2.2; Back by button and edge swipe from WhatsApp; cold start and 50+
MB scans; "Timpa" on the phone's real DocumentsUI provider; font size 130 % and max; Dengar voice.
