// "Dengar": reads the document aloud with the phone's text-to-speech, page after page, from the current page.
import { speechChunks, TTS_RATES } from "./logic.js";
import { $, toast } from "./ui.js";

export function initSpeak(app) {
  const { R, host } = app;
  const S = { on: false, paused: false, page: 1, chunks: [], idx: 0, run: 0, empty: 0 };
  let warnedVoice = false;

  const rateLabel = () => `${String(app.settings.ttsRate).replace(".", ",")}×`;
  function paint() {
    $("ttsBar").hidden = !S.on;
    $("ttsBtn").setAttribute("aria-pressed", String(S.on));
    $("ttsPlay").innerHTML = `<svg><use href="#${S.paused ? "i-play" : "i-pause"}"/></svg>`;
    $("ttsPlay").setAttribute("aria-label", S.paused ? "Lanjutkan" : "Jeda");
    $("ttsRate").textContent = rateLabel();
    $("ttsInfo").textContent = S.on ? `Halaman ${S.page}${S.chunks.length > 1 ? ` · bagian ${Math.min(S.idx + 1, S.chunks.length)}/${S.chunks.length}` : ""}${S.paused ? " · dijeda" : ""}` : "";
    app.floatsChanged();
  }

  async function pageText(n) {
    const page = await R.pdf.getPage(n);
    const tc = await page.getTextContent();
    let s = "";
    let line = "";
    for (const it of tc.items) {
      if (typeof it.str !== "string") continue;
      line += it.str;
      if (!it.hasEOL) continue;
      // A short line without a full stop is a heading: give it its own sentence (a pause when spoken).
      const t = line.trim();
      s += t && t.length <= 60 && !/[.!?:;,\-]$/.test(t) ? line + ".\n" : line + "\n";
      line = "";
    }
    s += line;
    // Join words broken across lines ("ber-\nangkat"), then flatten.
    return s.replace(/(\w)-\n(\w)/g, "$1$2").replace(/\s+/g, " ").trim();
  }

  async function loop(run) {
    while (S.on && !S.paused && run === S.run) {
      if (S.idx >= S.chunks.length) {
        // Next page (the first call loads the starting page).
        if (S.chunks.length) S.page++;
        if (S.page > R.pdf.numPages) {
          stop();
          toast("Selesai dibacakan sampai halaman terakhir", 2500);
          return;
        }
        let text = "";
        try {
          text = await pageText(S.page);
        } catch {}
        if (run !== S.run) return;
        S.chunks = speechChunks(text);
        S.idx = 0;
        if (!S.chunks.length) {
          if (++S.empty >= 3) {
            stop();
            toast("Halamannya nggak ada teks (hasil scan/gambar), jadi nggak bisa dibacakan.", 4000);
            return;
          }
          S.chunks = [];
          continue;
        }
        S.empty = 0;
        if (R.viewer.currentPageNumber !== S.page) R.viewer.currentPageNumber = S.page;
      }
      paint();
      try {
        await host.tts.speak(S.chunks[S.idx], app.settings.ttsRate);
      } catch (e) {
        if (run !== S.run || !S.on || S.paused) return;
        const info = host.tts.info?.();
        stop();
        toast(info?.unavailable ? "HP ini nggak punya mesin suara (text-to-speech). Pasang \"Speech Services by Google\" dari Play Store." : "Suara berhenti karena ada masalah. Coba lagi.", 4500);
        return;
      }
      if (run !== S.run) return;
      S.idx++;
      maybeWarnVoice();
    }
  }

  function maybeWarnVoice() {
    const info = host.tts.info?.();
    if (!warnedVoice && info && info.indonesian === false) {
      warnedVoice = true;
      toast("Suara Bahasa Indonesia belum terpasang, jadi pakai suara bawaan. Pasang di Setelan HP → Text-to-speech.", 5000);
    }
  }

  function start() {
    if (!R.pdf) return;
    S.on = true;
    S.paused = false;
    S.page = R.viewer.currentPageNumber;
    S.chunks = [];
    S.idx = 0;
    S.empty = 0;
    S.run++;
    app.onSpeaking(true);
    paint();
    // First page: load it without advancing.
    S.page--;
    S.chunks = [""];
    S.idx = 1;
    loop(S.run);
  }

  function stop() {
    if (!S.on) return;
    S.on = false;
    S.paused = false;
    S.run++;
    host.tts.stop();
    app.onSpeaking(false);
    paint();
  }

  function togglePause() {
    if (!S.on) return;
    S.paused = !S.paused;
    S.run++;
    if (S.paused) host.tts.stop();
    else loop(S.run);
    paint();
  }

  $("ttsBtn").addEventListener("click", () => (S.on ? stop() : start()));
  $("ttsStop").addEventListener("click", stop);
  $("ttsPlay").addEventListener("click", togglePause);
  $("ttsRate").addEventListener("click", () => {
    const i = TTS_RATES.indexOf(app.settings.ttsRate);
    app.settings.ttsRate = TTS_RATES[(i + 1) % TTS_RATES.length];
    app.saveSettings();
    if (S.on && !S.paused) {
      // Say the current part again at the new speed.
      S.run++;
      host.tts.stop();
      loop(S.run);
    }
    paint();
  });

  return { stop, get active() { return S.on; } };
}
