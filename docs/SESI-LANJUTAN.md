# Handoff: where NoTrix stands (2026-12-19)

Read this, then CLAUDE.md, before continuing. Reply to the owner in casual Indonesian.

## State
- Released: 0.2.2 (old repo, release `baca-latest`). Candidate: **0.3.0, not released**, all on `main` of this repo.
  `appVersion` / `versionCode` in `android/app/build.gradle.kts` are still 0.2.2 / 4: bump to 0.3.0 / 5 at release.
- In 0.3.0: round-2 fixes (verdicts in `docs/BRIEF-AI.md`), Otomatis theme (dark app, pages not inverted), the owner's
  design picks (wordmark Kolofon, two-tone icons solid when active, Kain covers, Rak & Segel empty shelf; sources under
  `design/`), M18 work (48 px tap targets, WCAG AA contrast in 4 themes, phone font size for the UI via `--fs`),
  free-space check before "Timpa", release key out of the repo (secrets `NOTRIX_KEYSTORE_B64` / `_PASSWORD`, set by
  the owner and verified by the `signing` CI job), release only from main, upload-before-delete on publish.
- Tests: 75/75 local (incl. Chrome 113/124 via `scripts/old-chromes.sh`). CI on every push: web, signing, emulators
  API 30/34/35. Emulator noise known: Play services dying takes the app with it ("DEPENDENCY DIED ... FontsProvider");
  the smoke turns that into a NOTE (renderer-crash step too since run 50479518915). API 35 "Back returns to the app
  below" failed once in 4 runs, cause unknown, diagnosis printed on failure.

## Waiting on the owner
**Round 3 sparring.** The owner has `docs/BRIEF-AI.md` (round 3, numbering G39+/M20+) and will paste GPT's and
Gemini's replies. Judge every point against the code (label verified / reasoned / guess), fix what is right, record
verdicts at the end of the brief, then ask the owner whether to release.

## Next steps, in order
1. Round-3 verdicts and fixes; full local tests + green CI (all 3 emulators, no FAIL; NOTEs explained).
2. Release 0.3.0: bump version, commit with `[release]` on main (or manual run with release = true). The release job
   checks the certificate; the page is https://github.com/tendorethane-code/notrix/releases/tag/notrix-latest.
3. Give the owner an ordered phone checklist: install over 0.2.2 without uninstalling (shelf kept), open from
   WhatsApp/Files, cold start time (Pengaturan shows tap-to-page-1), a 50+ MB scan, Coret + Simpan + Timpa, Dengar
   voice, font size 1.3 in Android settings, Back returns to WhatsApp.
4. Not yet tested anywhere: recovery after a kill in the middle of "Timpa", the free-space refusal, the Dengar bar's
   tap targets/contrast (no TTS voice in the test browser).

## Owner's rules that matter here
No release until finished and at its best (exception: what only the phone can prove). Visuals are designed, never
generic; offer options as rendered previews. Hand files over directly (send the file / code block), never "open the
repo". Free GitHub Actions only. When auto mode blocks an action, ask the owner (make it the last call of the turn).
