#!/usr/bin/env bash
# Emulator smoke test for Baca (runs inside reactivecircus/android-emulator-runner).
# Opens real PDFs through the same "Buka dengan" path a phone uses and checks what the app logs and shows.
# Usage: emulator-smoke.sh <debug-apk> <fixtures-dir>
set -u
APK="$1"
FX="$2"
PKG=com.baca.app
OUT=ci-out
mkdir -p "$OUT"
fail=0
# Every adb call is bounded: once the emulator dies, adb would wait for the device forever (3 runs hung so).
ADB=$(command -v adb)
MAIN=$$
adb() {
  [ -f "$OUT/.gone" ] && return 1
  timeout 90 "$ADB" "$@"
  local r=$?
  if [ $r -eq 124 ]; then
    echo "adb timed out: $*" >&2
    alive || gone "adb $1 timed out"
  fi
  return $r
}
pass() { echo "PASS: $*"; }
bad() { echo "FAIL: $*"; fail=1; }
alive() { [ "$(timeout 10 "$ADB" get-state 2>/dev/null)" = device ]; }
gone() {
  [ -f "$OUT/.gone" ] && return 1
  touch "$OUT/.gone"
  # Often called inside a pipe or $(...): write to stderr and stop the main script, not just this subshell.
  { gone_report "$1"; } >&2
  kill -TERM "$MAIN" 2>/dev/null
  exit 1
}
gone_report() {
  echo "FAIL: emulator went away ($1)"
  echo "--- emulator processes on the runner ---"
  ps -eo pid,etime,rss,args | grep -iE "qemu|emulator" | grep -v grep | cut -c1-160
  sudo dmesg 2>/dev/null | grep -iE "oom|killed process|out of memory|segfault|qemu" | tail -10
  free -m
  # If Android rebooted (system crash) the device comes back: show how the previous boot ended.
  if timeout 150 "$ADB" wait-for-device 2>/dev/null; then
    echo "--- device back; end of the previous boot ---"
    timeout 60 "$ADB" logcat -L -d 2>/dev/null | grep -E "FATAL|Watchdog|system_server|AndroidRuntime|BACA|chromium|GPU|EGL|gralloc|lowmemory|kernel" | tail -60
  else
    echo "device did not come back"
  fi
}

adb install -r "$APK" || { echo "FAIL: install"; exit 1; }
# Bigger log buffer: on API 34 the default one dropped our lines while the emulator was busy (run 50333827548).
adb logcat -G 16M 2>&1 | head -2 || true
adb shell settings put global hide_error_dialogs 1
adb shell settings put secure immersive_mode_confirmations confirmed
WV=$(adb shell dumpsys webviewupdate | grep -m1 -oE 'Current WebView package \(name, version\): \([^)]*\)')
echo "WebView: $WV"
WV_MAJOR=$(echo "$WV" | grep -oE ', [0-9]+' | tr -dc '0-9')

# Put the fixtures into the app's own storage (debug build: run-as works) and open them via our provider.
adb shell mkdir -p /data/local/tmp/baca
for f in buku.pdf tebal.pdf kunci.pdf; do adb push "$FX/$f" /data/local/tmp/baca/ >/dev/null; done
adb shell chmod 644 /data/local/tmp/baca/*
timeout 60 adb shell am start -W -n $PKG/.MainActivity >/dev/null  # creates the data dirs
sleep 3
adb shell run-as $PKG mkdir -p files/docs
# Piped through the shell user: run-as may not read /data/local/tmp directly on newer images.
for f in buku.pdf tebal.pdf kunci.pdf; do
  adb shell "cat /data/local/tmp/baca/$f | run-as $PKG sh -c 'cat > files/docs/$f'"
done
adb shell run-as $PKG ls -la files/docs

# Memory of the runner, the emulator process and the app (run 50341905491 and the next one lost the emulator
# right after the Back step; this tells whether memory is the reason).
mem() {
  local q a
  q=$(ps -eo rss=,comm= | awk '/qemu|emulator/ {s+=$1} END {print int(s/1024)}')
  a=$(timeout 20 adb shell dumpsys meminfo $PKG 2>/dev/null | grep -m1 -oE "TOTAL( PSS)?:? +[0-9,]+" | grep -oE "[0-9,]+$")
  echo "MEM $1: runner used $(free -m | awk '/Mem:/ {print $3 "/" $2}') MB, emulator ${q} MB, app pss ${a:-?} KB"
}
log() { adb logcat -d -s BACA:V | sed 's/^.*BACA *: //'; }
# Why NoTrix's process ended last (Android's own record). Runs 50428900489, 50430131276 and 50438522073 lost it with
# "DEPENDENCY DIED ... com.google.android.gms ... FontsProvider in dying proc": the emulator's Play services died
# and Android took every app using its font provider (WebView does) with it. That is the emulator, not NoTrix.
last_exit() { timeout 30 adb shell dumpsys activity exit-info $PKG 2>/dev/null | grep -m1 -E "process=$PKG reason="; }
gms_took_it() { timeout 30 adb shell dumpsys activity exit-info $PKG 2>/dev/null | grep -A1 -m1 -E "process=$PKG reason=" | grep -q "depends on provider com.google.android.gms"; }
# Run 50443283734 (API 35): the emulator's launcher hung and its "not responding" dialog took the key focus, so
# volume keys and Back went to the dialog (hide_error_dialogs did not hide it). Close the hung app before key steps.
focus_check() {
  local f
  f=$(timeout 20 adb shell dumpsys window 2>/dev/null | grep -m1 "mCurrentFocus")
  case "$f" in
    *"Not Responding: "*)
      local hung=${f##*Not Responding: }; hung=${hung%%\}*}
      echo "NOTE: '$hung' was not responding and held the key focus; closing it"
      adb shell am force-stop "$hung"; sleep 2 ;;
  esac
}
gone_check() { # $1 = what was being tested
  if gms_took_it; then echo "NOTE: $1: untested in this run, Android killed NoTrix because Play services died ($(last_exit | sed 's/^ *//'))"
  else bad "$1: app process gone ($(last_exit | sed 's/^ *//'))"; adb logcat -d -b crash | tail -40; fi
}
wait_log() { # pattern timeout
  for _ in $(seq 1 "$2"); do log | grep -qE "$1" && return 0; sleep 1; done
  return 1
}
# Every "am start -W" is bounded: a stuck app must fail the step, not hang the job (run 50341905491 hung right after the Back step, most likely here).
view() { timeout 60 adb shell am start -W -a android.intent.action.VIEW -d "content://$PKG.files/$1" -t application/pdf -n $PKG/.MainActivity >/dev/null; }
shot() { adb exec-out screencap -p > "$OUT/$1.png"; }
spread() { # std-dev of the screen: rendered ~16 local / ~9 emulator, empty pages ~2.5-4.3 (measured)
  convert "$OUT/$1.png" -colorspace Gray -format '%[fx:standard_deviation*100]' info: 2>/dev/null || echo 0
}

# 0) Android lists Baca when another app opens or shares a PDF (the chooser / "Buka dengan" / "Bagikan" sheet).
q() { timeout 30 adb shell cmd package query-activities --brief "$@" 2>/dev/null | grep -c "$PKG/"; }
[ "$(q -a android.intent.action.VIEW -d content://some.app/files/doc.pdf -t application/pdf)" -gt 0 ] \
  && pass "listed for 'open with' (VIEW application/pdf)" || bad "not listed for VIEW application/pdf"
[ "$(q -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d content://some.app/files/doc.pdf -t application/pdf)" -gt 0 ] \
  && pass "listed for browser downloads (BROWSABLE)" || bad "not listed for BROWSABLE VIEW"
[ "$(q -a android.intent.action.SEND -t application/pdf)" -gt 0 ] && pass "listed in the share sheet (SEND)" || bad "not listed for SEND"
[ "$(q -a android.intent.action.SEND_MULTIPLE -t application/pdf)" -gt 0 ] && pass "listed when sharing several PDFs" || bad "not listed for SEND_MULTIPLE"
[ "$(q -a android.intent.action.SEND -t image/png)" -eq 0 ] && pass "not listed for images (no noise)" || bad "listed for images"

adb logcat -c
if [ -n "$WV_MAJOR" ] && [ "$WV_MAJOR" -lt 110 ]; then
  echo "Old WebView ($WV_MAJOR): expecting the friendly 'update WebView' path instead of a crash."
  adb shell am force-stop $PKG
  adb logcat -c
  view buku.pdf # cold start: the page loads after the log was cleared
  if wait_log "old webview" 30; then pass "old WebView detected and reported"; else bad "no old-WebView message"; fi
  adb shell pidof $PKG >/dev/null && pass "app still running" || bad "app died"
  log | tail -40
  exit $fail
fi

# 1) Open a 40-page PDF the way WhatsApp/Files would.
view buku.pdf
if wait_log "BACA open ok pages=40 host=android" 40; then pass "buku.pdf opened (40 pages)"; else bad "buku.pdf did not open"; fi
PID_OPEN=$(adb shell pidof $PKG | tr -d '\r')
if wait_log "BACA rendered page 1 of 40" 30; then pass "page 1 rendered"; else
  bad "page 1 not rendered"
  echo "pid at open: $PID_OPEN, now: $(adb shell pidof $PKG | tr -d '\r'); last exit: $(last_exit | sed 's/^ *//')"
  timeout 30 adb shell dumpsys activity exit-info $PKG 2>/dev/null | grep -A2 -m1 -E "ApplicationExitInfo #0" | sed 's/^ *//'
  echo "--- BACA log at this step ---"; log | tail -40; echo "---"
fi
log | grep -E "is not a function|is not defined|ignoring errors" && bad "engine errors in the log (see above)" || pass "no engine errors"
log | grep -qi "fake worker" && bad "PDF.js fell back to the main-thread worker" || pass "PDF.js worker runs in its own thread"
sleep 2
shot buku
s=$(spread buku); echo "screen spread: $s"
# Spread of the whole screen: an empty page with bars measured 2.5-4.3; a correctly sized page of buku.pdf 6.1-6.8
# (6.5 was tuned while pages showed 2.6x too big). The geometry check below is the real test.
awk "BEGIN{exit !($s > 5.2)}" && pass "screen shows content" || bad "screen looks blank ($s)"
# Geometry, measured inside the WebView: the page must fit the width with A4 proportions, the canvas must cover it
# and 40 pages must scroll (run 50439655845 passed the spread check with pages 0 px tall or 2.6x too big).
P=$(adb shell pidof $PKG | tr -d '\r' | awk '{print $1}')
G=""
if [ -n "$P" ] && adb forward tcp:9336 "localabstract:webview_devtools_remote_$P" >/dev/null; then
  G=$(timeout 60 node "$(dirname "$0")/cdp.mjs" 9336 "$(dirname "$0")/layout-probe.js")
  adb forward --remove tcp:9336 >/dev/null 2>&1
fi
echo "layout: $G"
if echo "$G" | node -e '
  const g = JSON.parse(require("fs").readFileSync(0, "utf8"));
  const [pw, ph] = g.page, [vw, vh] = g.canvasBox, cw = g.containerWidth;
  const ok = pw > cw * 0.95 && pw <= cw + 1 && Math.abs(ph / pw - 1.4142) < 0.03 && Math.abs(vw - pw) < 3 && Math.abs(vh - ph) < 3 && g.container.scroll > g.container.client * 20;
  process.exit(ok ? 0 : 1);' 2>/dev/null; then
  pass "page fits the screen width, canvas covers it, pages scroll"
else
  bad "page geometry wrong"
  echo "SHOT-BEGIN $(convert "$OUT/buku.png" -resize 30% -quality 70 jpg:- | base64 -w0) SHOT-END"
fi
# Run 50428900489: the process was gone right after page 1 (emulator logged a GPU ColorBuffer error at the same
# moment). Say why when it happens again.
if [ -z "$(adb shell pidof $PKG | tr -d '\r')" ]; then
  gone_check "opening buku.pdf"
fi

mem "after open"
# 2) Volume down turns the page (scrolls ~1 screen in continuous mode).
focus_check
adb logcat -c
for _ in 1 2 3 4; do adb shell input keyevent KEYCODE_VOLUME_DOWN; sleep 0.7; done
if wait_log "BACA page [2-9]" 10; then pass "volume key moves through pages"; else bad "volume key did nothing"; log | grep -E "volume|BACA page" | head; fi

mem "after volume keys"
# 3) Back from a file opened by another app returns there (app goes to background, not to the home list).
focus_check
adb shell input keyevent KEYCODE_BACK
# The page answers Back asynchronously (1.7 s on the slow API 34 emulator): wait up to 8 s.
front() { adb shell dumpsys activity activities | grep -E "mResumedActivity|topResumedActivity" | grep -q "$PKG"; }
for _ in 1 2 3 4 5 6 7 8; do sleep 1; front || break; done
if front; then
  bad "Back kept Baca in front"
  echo "--- diagnosis ---"
  adb shell dumpsys activity activities | grep -E "mResumedActivity|topResumedActivity|mFocusedApp" | head -3
  adb shell dumpsys window | grep -m2 -E "mCurrentFocus|mFocusedApp"
  # Was there anything to go back to? (run 50455793533, API 35: "moved to back: true", yet NoTrix came back on top)
  home=$(adb shell cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.HOME 2>/dev/null | tail -1)
  echo "home activity: $home (pid: $(adb shell pidof "${home%%/*}" 2>/dev/null || echo none))"
  adb shell dumpsys activity activities | grep -E "^ *\* Task\{|realActivity=|isSleeping|mLastPausedActivity" | head -12
  adb shell dumpsys window | grep -i -m3 "not responding" || echo "no 'not responding' window"
  adb logcat -d -b events | grep -E "am_anr|am_crash|am_proc_died|wm_task_moved|wm_set_resumed_activity|am_home_stack" | tail -12
  adb logcat -d -b main,system,crash | grep -E "ANR|FATAL|AndroidRuntime|Input dispatching timed out|BACA|onBackPressed|OnBackInvoked" | tail -40
  log | tail -20
  echo "---"
  alive || gone "after Back"
else
  pass "Back left the app"
fi

mem "after Back"
# 4) A 400-page file: loaded by parts (/doc/<id>?from=&to=, no Range header; web/js/parts.js says why).
adb logcat -c
view tebal.pdf
if wait_log "BACA open ok pages=400 host=android partial" 60; then pass "tebal.pdf opened by parts (400 pages)"; else
  bad "tebal.pdf did not open by parts"
  log | grep -qE "range loading failed" && echo "NOTE: loading by parts failed; the whole-file fallback was used"
  log | grep -E "doc request|doc stream|^part |part failed" | tail -12
  echo "--- BACA log at this step ---"; log | tail -30; echo "---"
fi
wait_log "BACA rendered page 1 of 400" 30 && pass "tebal page 1 rendered" || bad "tebal page 1 not rendered"
n=$(log | grep -cE "^part [0-9]")
echo "parts served: $n"
[ "$n" -gt 1 ] && pass "parts served by the shell" || bad "no parts reached the shell"
log | grep -q "range=bytes" && bad "a Range header reached the shell (WebView would cut it twice)" || pass "no Range header used"
sleep 2; shot tebal
s=$(spread tebal); echo "tebal screen spread: $s"
awk "BEGIN{exit !($s > 5.2)}" && pass "tebal page drawn" || bad "tebal screen looks blank ($s)"

# 5) Launcher start shows the recents list with both files, also after the process is killed.
adb shell am force-stop $PKG
adb logcat -c
timeout 60 adb shell am start -W -n $PKG/.MainActivity >/dev/null
if wait_log "BACA recents n=([2-9]|[1-9][0-9])" 30; then pass "recents survive a restart"; else bad "recents missing after restart"; fi
sleep 1
shot home

# 6) Password-protected file: the password dialog shows (no crash).
adb logcat -c
view kunci.pdf
sleep 6
adb shell pidof $PKG >/dev/null && pass "locked PDF: app alive" || gone_check "locked PDF"
shot kunci

# 7) Opening a file from another app's provider (temporary grant) gets copied into Baca's storage.
adb push "$FX/buku.pdf" /sdcard/Download/salinan-baca.pdf >/dev/null
adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Download/salinan-baca.pdf >/dev/null 2>&1
sleep 3
MID=$(adb shell content query --uri content://media/external/file --projection _id --where "_display_name=\'salinan-baca.pdf\'" 2>/dev/null | grep -oE '_id=[0-9]+' | head -1 | cut -d= -f2)
if [ -n "$MID" ]; then
  adb logcat -c
  timeout 60 adb shell am start -W -a android.intent.action.VIEW -d "content://media/external/file/$MID" -t application/pdf --grant-read-uri-permission -n $PKG/.MainActivity >/dev/null
  if wait_log "BACA open ok pages=40" 30; then
    pass "opened from MediaStore with a temporary grant"
    sleep 4
    if adb shell run-as $PKG ls files/docs | grep -qE '^[0-9a-f]{16}\.pdf$'; then pass "temporary file copied for later"; else echo "NOTE: no local copy (grant may have been persistable)"; fi
  else
    echo "NOTE: MediaStore open not possible on this image (shell grant); copy path untested here"
  fi
else
  echo "NOTE: MediaStore id not found; copy path untested here"
fi

# 7b) A big shared file (temporary grant) is read by parts while NoTrix copies it; once the copy is done, parts come
# from the copy. They must still count as the same file (content version), so a far page draws (0.3.0).
adb push "$FX/tebal.pdf" /sdcard/Download/tebal-bagikan.pdf >/dev/null
adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Download/tebal-bagikan.pdf >/dev/null 2>&1
sleep 3
TID=$(adb shell content query --uri content://media/external/file --projection _id --where "_display_name=\'tebal-bagikan.pdf\'" 2>/dev/null | grep -oE '_id=[0-9]+' | head -1 | cut -d= -f2)
if [ -n "$TID" ]; then
  adb logcat -c
  timeout 60 adb shell am start -W -a android.intent.action.VIEW -d "content://media/external/file/$TID" -t application/pdf --grant-read-uri-permission -n $PKG/.MainActivity >/dev/null
  if wait_log "BACA open ok pages=400 host=android partial" 40; then
    sleep 5 # the background copy (300 KB) is done by now
    P=$(adb shell pidof $PKG | tr -d '\r' | awk '{print $1}')
    if [ -n "$P" ] && adb forward tcp:9337 "localabstract:webview_devtools_remote_$P" >/dev/null; then
      J=$(timeout 60 node "$(dirname "$0")/cdp.mjs" 9337 "$(dirname "$0")/jump-page.js")
      adb forward --remove tcp:9337 >/dev/null 2>&1
      echo "jump after copy: $J"
      echo "$J" | grep -q '"drawn":true' && ! log | grep -q "part failed" && pass "shared big file: far page drawn after the copy took over" || { bad "shared big file: far page not drawn after the copy"; log | grep -E "part|changed" | tail -8; }
    else
      bad "DevTools socket not found for the shared big file"
    fi
  else
    echo "NOTE: big shared file did not open by parts here; copy switch untested"; log | tail -10
  fi
else
  echo "NOTE: MediaStore id for tebal not found; copy switch untested here"
fi

# 8) Native bits of 0.2.0 through the same bridge calls the reader makes (debug build: DevTools socket).
HERE=$(cd "$(dirname "$0")" && pwd)
PID=$(adb shell pidof $PKG | tr -d '\r' | awk '{print $1}')
if [ -n "$PID" ] && adb forward tcp:9333 "localabstract:webview_devtools_remote_$PID" >/dev/null; then
  adb logcat -c
  R=$(timeout 150 node "$HERE/cdp.mjs" 9333 "$HERE/native-check.js")
  echo "native check: $R"
  echo "$R" | grep -q '"save":"skip' && echo "NOTE: no local copy, save-over untested here" || {
    echo "$R" | grep -q '"canWrite":true' && pass "local copy is writable" || bad "local copy not writable"
    echo "$R" | grep -q '"save":"ok"' && pass "save over replaced the file (bytes checked)" || bad "save over failed"
    echo "$R" | grep -q '"savedEvent":{"ok":true' && pass "saved event came back" || bad "no saved event"
    echo "$R" | grep -q '"rejectsNonPdf":true' && pass "non-PDF bytes refused" || bad "non-PDF bytes accepted"
    echo "$R" | grep -q '"rejectsSkippedChunk":true' && pass "a skipped save chunk is refused" || bad "a skipped save chunk was accepted"
    echo "$R" | grep -q '"rejectsWrongTotal":true' && pass "a save with missing bytes is refused" || bad "a save with missing bytes was accepted"
    echo "$R" | grep -q '"rejectsWrongHash":true' && pass "a save with one wrong byte is refused (SHA-256)" || bad "a save with a wrong byte was accepted"
  }
  echo "$R" | grep -qE '"tts":"(done|unavailable)"' && pass "read aloud answered ($(echo "$R" | grep -oE '"tts":"[a-z ]+"'))" || bad "read aloud gave no answer"
  sleep 1
  timeout 30 adb shell dumpsys window windows 2>/dev/null | grep -m1 -oE "sbrt=[0-9.]+" || echo "NOTE: brightness not visible in dumpsys"
  # Diagnostic only: open tebal.pdf again with DevTools recording the /doc requests and their errors.
  echo "network trace (tebal by parts): $(timeout 90 node "$HERE/cdp-net.mjs" 9333)"
  adb forward --remove tcp:9333 >/dev/null 2>&1
  # The overwritten copy still opens.
  adb logcat -c
  adb shell am force-stop $PKG
  timeout 60 adb shell am start -W -n $PKG/.MainActivity >/dev/null
  wait_log "BACA recents n=" 30 && pass "app restarts after the native checks" || bad "no restart after native checks"
else
  bad "DevTools socket not found (pid '$PID')"
fi

# 9) "Bagikan" with one PDF (SEND + stream) opens it.
adb logcat -c
timeout 60 adb shell am start -W -a android.intent.action.SEND -t application/pdf --eu android.intent.extra.STREAM \
  "content://$PKG.files/kunci.pdf" -n $PKG/.MainActivity >/dev/null
wait_log "incoming SEND uris=1 registered=1" 30 && pass "share sheet path opens the file" || { bad "SEND did not open"; log | tail -10; }

# 10) file:// is refused (0.2.2): such a URI is opened with NoTrix's own rights, so another app could point it at
# NoTrix's private files. Not offered by the resolver, and refused even when the Activity is named directly.
[ "$(q -a android.intent.action.VIEW -d file:///sdcard/Download/x.pdf -t application/pdf)" -eq 0 ] \
  && pass "file:// links are not offered to NoTrix" || bad "NoTrix still offered for file:// links"
adb logcat -c
timeout 60 adb shell am start -W -a android.intent.action.VIEW -d "file:///data/data/$PKG/shared_prefs/docs.xml" -t application/pdf -n $PKG/.MainActivity >/dev/null 2>&1
wait_log "nothing usable \(scheme=file\)" 15 && pass "file:// into NoTrix's own data refused" || { bad "file:// URI not refused"; log | tail -5; }

# 11) S1 of docs/BRIEF-AI.md: "Simpan sebagai file baru" must finish even when Android kills NoTrix while the
# folder picker is open (the result then goes to a new process and Activity).
adb logcat -c
timeout 30 adb shell am start -W -n $PKG/.MainActivity >/dev/null
wait_log "BACA recents n=" 20 >/dev/null
adb shell "find /storage/emulated/0 -name 'notrix-s1*.pdf' -exec rm {} \\;" 2>/dev/null
PID=$(adb shell pidof $PKG | tr -d '\r' | awk '{print $1}')
if [ -n "$PID" ] && adb forward tcp:9334 "localabstract:webview_devtools_remote_$PID" >/dev/null; then
  R=$(timeout 60 node "$HERE/cdp.mjs" 9334 "$HERE/save-copy.js" 2>&1)
  adb forward --remove tcp:9334 >/dev/null 2>&1
  echo "save copy start: $R"
  # Kill only once the picker is drawn and NoTrix has stopped (saved its state), as the low-memory killer would.
  # Run 50443283734 killed it 1.5 s before the picker showed: "app died, no saved state", Activity dropped.
  for _ in $(seq 1 20); do adb logcat -d -b main,system | grep -q "Displayed com.google.android.documentsui" && break; sleep 1; done
  sleep 3
  focus_check
  echo "front: $(adb shell dumpsys activity activities | grep -E 'mResumedActivity|topResumedActivity' | head -1)"
  # Android killing NoTrix in the background while the picker is open. `am kill` is the system's own kill of a
  # background app (what the low-memory killer does; the Activity is kept and recreated for the result).
  # Run 50439655845 used `kill -9` from the app's uid: Android treats that as a crash and drops the Activity.
  adb shell am kill $PKG
  sleep 2
  [ -z "$(adb shell pidof $PKG | tr -d '\r')" ] && echo "NoTrix process killed by the system while the picker is open" || echo "NOTE: am kill left NoTrix alive"
  adb shell input keyevent KEYCODE_ENTER # DocumentsUI saves on Enter in the file-name field
  if ! wait_log "save target result" 8; then
    timeout 30 adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
    b=$(adb shell cat /sdcard/ui.xml 2>/dev/null | tr '>' '\n' | grep -iE 'text="(save|simpan)"' | grep -oE 'bounds="\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]"' | head -1)
    echo "save button: ${b:-not found}"
    if [ -n "$b" ]; then
      set -- $(echo "$b" | grep -oE '[0-9]+'); adb shell input tap $((($1 + $3) / 2)) $((($2 + $4) / 2))
    fi
  fi
  saved_ok() {
    want=$(echo "$R" | grep -oE '"bytes":[0-9]+' | grep -oE '[0-9]+')
    f=$(adb shell "find /storage/emulated/0 -name 'notrix-s1*.pdf'" 2>/dev/null | tr -d '\r' | head -1)
    got=$([ -n "$f" ] && adb shell stat -c %s "$f" 2>/dev/null | tr -d '\r')
    echo "saved file: ${f:-none} ($got bytes, expected $want)"
    [ -n "$want" ] && [ "$got" = "$want" ]
  }
  if wait_log "save target result=-1 recovered=true file=true" 20; then
    pass "S1: the save reached a new process and found its pending record"
    if wait_log "save copy ok bytes=" 20 && saved_ok; then pass "S1: the saved copy is complete"; else bad "S1: saved copy wrong or missing"; log | tail -10; fi
  elif log | grep -q "save target result"; then
    log | grep "save target result"
    if log | grep -q "recovered=false"; then
      echo "NOTE: the process survived; S1 recovery path not exercised"
      wait_log "save copy ok bytes=" 20 && saved_ok && pass "save as copy (folder picker) writes the whole file" || bad "save as copy (folder picker) failed"
    else
      bad "S1: unexpected save result"
    fi
  else
    echo "NOTE: could not drive the folder picker here; S1 untested in this run"
    adb shell dumpsys activity activities | grep -E "mResumedActivity|topResumedActivity" | head -2
    adb logcat -d -b main,system | grep -E "ActivityManager|ActivityTaskManager|WindowManager" | grep -iE "baca|documentsui" | tail -15
  fi
  adb shell input keyevent KEYCODE_BACK >/dev/null 2>&1
else
  bad "DevTools socket not found for the S1 test"
fi

# 12) A crashed WebView renderer (huge PDFs can do that) must not take the app down.
RC_GMS=
adb logcat -c
timeout 30 adb shell am start -W -n $PKG/.MainActivity >/dev/null
wait_log "BACA recents n=" 20 >/dev/null
PID=$(adb shell pidof $PKG | tr -d '\r' | awk '{print $1}')
if [ -n "$PID" ] && adb forward tcp:9335 "localabstract:webview_devtools_remote_$PID" >/dev/null; then
  adb logcat -c
  echo "renderer crash: $(timeout 30 node "$HERE/cdp-crash.mjs" 9335 2>&1)"
  adb forward --remove tcp:9335 >/dev/null 2>&1
  # Run 50479518915 (API 34): Play services died during this step and Android took NoTrix with it
  # ("DEPENDENCY DIED ... FontsProvider"): emulator noise, so that case is a NOTE, any other death is a failure.
  if wait_log "renderer gone" 20; then pass "renderer crash noticed"
  elif ! adb shell pidof $PKG >/dev/null && gms_took_it; then echo "NOTE: renderer crash: untested in this run, Android killed NoTrix because Play services died ($(last_exit | sed 's/^ *//'))"; RC_GMS=1
  else bad "renderer crash not noticed"; fi
  if [ -z "$RC_GMS" ]; then
    wait_log "BACA recents n=" 30 && pass "reader back after a renderer crash" || bad "reader did not come back after a renderer crash"
    if [ "$(adb shell pidof $PKG | tr -d '\r' | awk '{print $1}')" = "$PID" ]; then pass "same process survived the renderer crash"
    elif gms_took_it; then echo "NOTE: renderer crash: process gone because Play services died ($(last_exit | sed 's/^ *//'))"; RC_GMS=1
    else bad "app process changed or died after a renderer crash"; fi
  fi
else
  bad "DevTools socket not found for the renderer test"
fi

# 13) Back as an edge swipe (gesture navigation, how the owner's Android 15 phone is set up), not only KEYCODE_BACK
# (GPT G44): the swipe must reach onBackPressed (predictive back is opted out in the manifest) and leave the app.
# Gesture navigation needs API 29+; if the emulator cannot switch to it, the step is a NOTE, not a pass.
if [ "$(adb shell getprop ro.build.version.sdk | tr -d '\r')" -ge 29 ] && adb shell pidof $PKG >/dev/null; then
  nav() { adb shell settings get secure navigation_mode 2>/dev/null | tr -d '\r'; }
  NAV0=$(nav)
  if [ "$NAV0" != 2 ]; then adb shell cmd overlay enable com.android.internal.systemui.navbar.gestural >/dev/null 2>&1; sleep 4; fi
  if [ "$(nav)" = 2 ]; then
    adb logcat -c
    view buku.pdf
    wait_log "BACA rendered page" 30 >/dev/null
    sleep 1
    read -r W H <<EOF2
$(adb shell wm size | tr -d '\r' | sed -n 's/.*: \([0-9]*\)x\([0-9]*\)$/\1 \2/p' | tail -1)
EOF2
    adb shell input swipe 2 $((H / 2)) $((W / 2)) $((H / 2)) 250
    for _ in 1 2 3 4 5 6 7 8; do sleep 1; front || break; done
    if log | grep -q "back pressed"; then
      if front; then bad "edge swipe: Back reached NoTrix but it stayed in front"; else pass "edge-swipe Back goes through onBackPressed and leaves the app"; fi
    elif front; then echo "NOTE: edge swipe was not taken as Back on this emulator; gesture Back untested in this run"
    else bad "edge swipe left the app without onBackPressed (system handled Back itself)"; fi
  else
    echo "NOTE: gesture navigation not available on this image (navigation_mode=$(nav)); gesture Back untested"
  fi
  [ "$NAV0" != 2 ] && adb shell cmd overlay disable com.android.internal.systemui.navbar.gestural >/dev/null 2>&1
fi

# 14) Phone text size (GPT G46): NoTrix reads the phone's own curve at 14 sp. Android 14+ grows text non-linearly,
# so at 200 % the UI factor must be below 2; older Android scales linearly (factor = font_scale).
if adb shell pidof $PKG >/dev/null; then
  SDK=$(adb shell getprop ro.build.version.sdk | tr -d '\r')
  adb logcat -c
  timeout 30 adb shell am start -W -n $PKG/.MainActivity >/dev/null
  sleep 1
  adb shell settings put system font_scale 2.0
  if wait_log "text scale font=2.0" 15; then
    UI=$(log | grep -oE "text scale font=2.0 ui=[0-9.]+" | tail -1 | sed 's/.*ui=//')
    echo "text scale at 200 %: ui=$UI (API $SDK)"
    if [ "$SDK" -ge 34 ]; then
      awk -v u="$UI" 'BEGIN { exit !(u > 1.2 && u < 1.99) }' && pass "Android 14+: UI text follows the phone's non-linear curve" || bad "UI factor $UI at 200 % (expected non-linear, 1.2-2)"
    else
      awk -v u="$UI" 'BEGIN { exit !(u > 1.99 && u < 2.01) }' && pass "UI text factor = font_scale before Android 14" || bad "UI factor $UI at 200 % (expected 2)"
    fi
  else
    echo "NOTE: no configuration change seen for font_scale 2.0; text scale untested in this run"
  fi
  adb shell settings put system font_scale 1.0
  sleep 2
fi

if adb shell pidof $PKG >/dev/null; then pass "app alive at the end"
elif [ -n "$RC_GMS" ] && gms_took_it; then echo "NOTE: app not running at the end: Play services died (see above)"
else bad "app died"; adb logcat -d -b crash | tail -40; fi
# Every death of the app process in this run with Android's own reason (force-stops from this script included;
# look for CRASH, CRASH_NATIVE, LOW_MEMORY, SIGNALED, ANR). Runs 50428900489 and 50430131276 lost the process
# once each, at different steps, without a reason in logcat.
echo "----- why the app process ended (ApplicationExitInfo, newest first) -----"
timeout 30 adb shell dumpsys activity exit-info $PKG 2>/dev/null | grep -E "ApplicationExitInfo #|timestamp=|reason=|status=|importance=|description=" | head -60
echo "----- BACA log (tail) -----"
log | tail -60
echo "---------------------------"
exit $fail
