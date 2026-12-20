# Handoff: where NoTrix stands (2026-12-20)

Read this, then CLAUDE.md, before continuing. Reply to the owner in casual Indonesian.

## State
- Released: 0.2.2 (old repo, release `baca-latest`). Candidate: **0.3.0 (versionCode 5), not released**, on `main`.
- In 0.3.0: round-2 and round-3 fixes (verdicts at the end of `docs/BRIEF-AI.md`), Otomatis theme, the owner's design
  picks (sources under `design/`), 48 px tap targets, WCAG AA contrast, phone font size for the UI (Android 14+
  non-linear curve, clamped 1.6), verified "Timpa" (read back + SHA-256 before the backup goes), release key out of the
  repo and only seen by apksigner in CI.
- Tests: 77/77 web (incl. Chrome 113/124 via `scripts/old-chromes.sh`), 11/11 JVM (`SafeIo`). CI on every push: web,
  emulators API 30/34/35 (+ JVM tests); `signing` on main only. Emulator noise known: Play services dying takes the app
  with it ("DEPENDENCY DIED ... FontsProvider"), the smoke reports it as a NOTE. API 35 "Back returns to the app below"
  failed once in 4 runs, cause unknown, diagnosis printed on failure.

## Waiting on the owner
Whether to release 0.3.0 (after CI is green on the round-3 commit), then the phone checklist below.

## Next steps, in order
1. Green CI on the round-3 commit (all 3 emulators, no FAIL; NOTEs explained; new steps 13 edge-swipe Back and 14 text
   scale ran, not NOTE, at least on API 35).
2. Release 0.3.0 with the owner's go-ahead: commit with `[release]` on main (or manual run with release = true).
   Page: https://github.com/tendorethane-code/notrix/releases/tag/notrix-latest
3. Ordered phone checklist for the owner: install over 0.2.2 without uninstalling (shelf kept); open from WhatsApp and
   File Manager, Back (button and edge swipe) returns there; share 1 and 2+ PDFs; cold start time (Pengaturan shows
   tap-to-page-1); a 50+ MB scan; Coret + Simpan salinan + Timpa (on a copy of a PDF); Android font size 130 % and max;
   Dengar voice; Hitam theme in the dark.
4. Not yet tested anywhere: the Dengar bar's tap targets/contrast (no TTS voice in the test browser); "Timpa" against
   the phone's real DocumentsUI provider (the JVM tests use fake providers).

## Owner's rules that matter here
No release until finished and at its best (exception: what only the phone can prove). Visuals are designed, never
generic; offer options as rendered previews. Hand files over directly (send the file / code block), never "open the
repo". Free GitHub Actions only. When auto mode blocks an action, ask the owner (make it the last call of the turn).
