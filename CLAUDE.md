# NoTrix

Ad-free Android PDF reader. App name **NoTrix** (coined by the owner from the offered Noctavo = nocte + octavo and
Lectrix = Latin "reader"). Package `com.baca.app`, the JS bridge (`BacaNative`) and log tag `BACA` keep the old working
name "Baca"; only user-visible text says NoTrix. Moved here from the owner's private monorepo on 2026-12-19 (public
repo = free Actions minutes); the history before that stays there. **Read `README.md` first** (features, honest
limits, structure).
**Continuing work: read `docs/SESI-LANJUTAN.md` first** (state, what the owner is waiting on, next steps).

The owner writes in casual Indonesian; reply the same way. They want a sparring partner: challenge weak assumptions
and say plainly what is verified and what is not.

## Owner's working rules
- **No release until it is finished and at its best.** Batch the work, test it fully first (unit, web, old Chrome,
  emulators) and release once. Only exception: something that can only be proven on the owner's own phone; then say
  exactly what they should try and why. Bump `appVersion` + `versionCode` per release.
- **Everything visual is designed for the app, never generic**: logo, icons, illustrations, layout. Offer concepts
  as rendered previews for the owner to choose from. Visual quality (UI/UX, smoothness, speed, comfort) is a requirement.
- **Hand deliverables over directly**: never tell the owner to open the repo to read a file; send it to the chat
  and/or paste it in a code block.
- **Names**: coined, cool names (Latin, Greek, old European roots) with an origin story; the owner chooses.
- **Free GitHub Actions only**; never add a payment method or suggest paying.
- This repo is **public**: nothing private about the owner goes in (no personal data, logs, screenshots with names).

## Build, test, release
- Tests: `npm ci && npm run vendor && npm test` (unit + Playwright in mobile Chromium). JVM tests of the safe-write
  code (`SafeIo.kt`: short writes, failed restores, unknown sizes, full phone): `cd android && ./gradlew testDebugUnitTest`. With `OLD_CHROMES` set
  (`eval "$(bash scripts/old-chromes.sh <dir>)"`) `test/compat.test.mjs` also runs the reader in real Chrome 113 and 124.
- CI `.github/workflows/android.yml`: web tests + `compat-check` on Node 20, emulator smoke (`ci/emulator-smoke.sh`,
  API 30 + 34 + 35; 35 = the owner's Android 15) on every push. Publishes release `notrix-latest` only for a commit
  whose message contains `[release]`, or a manual run with `release: true`.
- **Signing**: the release key is NOT in the repo. The release job builds the APK without any secret
  (`npm ci --ignore-scripts`), then a separate step writes the key from the secrets `NOTRIX_KEYSTORE_B64` /
  `NOTRIX_KEYSTORE_PASSWORD` (alias `baca`), signs with `apksigner` only and deletes the key on exit. It refuses an APK
  with more than one signer, a certificate SHA-256 other than
  `f97254c97a75954640812fdb7cd2be4b16fcaf52918237e7fb784bcabb0e24f4` (the key of every installed NoTrix, so updates
  install without uninstalling), or a package/version that differs from `build.gradle.kts`. The `signing` check job
  and the release run on main only; the workflow token is read-only except in the release job. Never commit a keystore.

## Technical notes
- Kotlin shell (`android/`: WebView, "Buka dengan"/share intents, local server for `/doc/<id>`, volume keys) around
  a web reader (`web/`, PDF.js 6 components). No INTERNET permission; origin `https://appassets.androidplatform.net`.
- Bridge rule: one `BacaNative.rpc(json)` entry point, validated args, only for the app's own origin; the shell
  blocks every other host.
- Needs Android System WebView >= 110 (emulators: API 34 = WebView 113, API 35 = 124; API 30 has WebView 83 and only
  checks the "update WebView" message). Missing JS features are polyfilled in `web/js/polyfills.js` (main + worker);
  `node scripts/compat-check.mjs` on Node 20 (V8 11.3 = WebView 113) catches new ones. CSS: give `color-mix()`
  (Chrome 111) a plain fallback line; no CSS nesting (112). PDF.js 6 needs CSS `round()` (Chrome 125) and relaxed
  nesting (120): `scripts/vendor.mjs` lowers `pdf_viewer.css` with Lightning CSS (target Chrome 110) and `fixCssRound`
  in main.js rewrites round() to calc() where unsupported. Up to 0.2.1 pages were 0 px tall on WebView 124 and 2.6x
  too big on 113, unnoticed because the smoke only checked a non-blank screen; the smoke now checks page geometry.
- Big files load by parts as `/doc/<id>?from=&to=` (`web/js/parts.js`, PDFDataRangeTransport), never HTTP Range:
  WebView applies a Range header to the stream shouldInterceptRequest returns, which broke every part after the first
  up to 0.2.0. Parts are retried 3x, cancelled on abort, checked against `X-Doc-Length` / `X-Doc-Version` (content
  hash: a file that changed is reopened, not mixed); a failing part offers "Coba lagi" after opening.
- Saving: base64 chunks `saveChunk` (numbered) + `saveCommit` (total + SHA-256 + `%PDF-` checked). Save-as-copy
  survives process death (`files/saving/pending.json`; if that record cannot be written the PDF goes to the shelf
  instead). External "Timpa" goes through `SafeIo.overwrite`: complete backup in `files/overwrite/`, commit mark, write,
  then read back and compare SHA-256 before the backup goes; a mismatch is undone at once, and at next start if NoTrix
  died. Unknown original size: the backup is capped by free space and the overwrite refused if it does not fit. `file://` intents are refused. CSP meta in `web/index.html` (inline script hash checked by `test/csp.test.mjs`).
- Modules: `library.js` (shelf), `annotate.js` (PDF.js editor; pen strokes only become annotations when the mode
  changes, so "something to undo" counts as unsaved and save() commits first), `pagegrid.js`, `speak.js` (TTS via
  native `ttsSpeak` or Web Speech), `autoscroll.js`, `ui.js`. The emulator smoke drives the bridge over DevTools
  (`ci/cdp.mjs`, `ci/native-check.js`, debug build only).
- Design (owner's picks, 2026-12-19; regenerate, never hand-edit the generated parts):
  logo = wax seal "Segel Lilin", Merah Anggur (`design/logo/tools/seal.py`, rasterized by `design/logo/tools/rasterize.mjs`);
  wordmark = "Kolofon", outlined Cinzel caps between gilt rules (`design/wordmark/notrix_wordmark.py` writes the header
  `<h1>` in `web/index.html`; Cinzel is OFL, fetched with `npm i --no-save @fontsource/cinzel`);
  icons = own set, two-tone normally and solid when active (`design/icons/notrix_icons.py` rewrites the sprite between
  the `icons:start/end` markers; a pressed/selected state sets `--ic-off: none; --ic-on: inline` in CSS);
  placeholder cover = "Kain", a cloth binding coloured from the title (`web/js/covers.js`);
  empty shelf = "Rak & Segel" (`design/illustrations/empty_shelf.py`). All run from the repo root.
- Sparring: the owner relays GPT/Gemini reviews by copy-paste; context for them is `docs/BRIEF-AI.md` (keep it current,
  send it to the owner as a file). Judge their replies on evidence.
