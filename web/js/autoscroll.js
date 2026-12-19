// "Gulir otomatis": the page moves up by itself at an adjustable speed. Touching the page pauses it;
// it carries on a moment after the finger lifts.
import { $, toast } from "./ui.js";

export function initAuto(app) {
  const { R } = app;
  const container = $("viewerContainer");
  const A = { on: false, paused: false, held: false, raf: 0, last: 0, pos: 0, resumeT: 0 };

  function paint() {
    $("autoBar").hidden = !A.on;
    const paused = A.paused || A.held;
    $("autoPlay").innerHTML = `<svg><use href="#${paused ? "i-play" : "i-pause"}"/></svg>`;
    $("autoPlay").setAttribute("aria-label", paused ? "Lanjutkan" : "Jeda");
    $("autoInfo").textContent = `Kecepatan ${speedLabel()}${A.paused ? " · dijeda" : ""}`;
    app.floatsChanged();
  }
  const speedLabel = () => {
    const s = app.settings.autoSpeed;
    return s < 20 ? "sangat pelan" : s < 35 ? "pelan" : s < 60 ? "sedang" : s < 110 ? "cepat" : "sangat cepat";
  };

  function frame(t) {
    if (!A.on) return;
    A.raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (t - A.last) / 1000);
    A.last = t;
    if (A.paused || A.held) return;
    if (Math.abs(container.scrollTop - A.pos) > 2) A.pos = container.scrollTop; // the user moved it
    A.pos += app.settings.autoSpeed * dt;
    container.scrollTop = A.pos;
    if (container.scrollTop + container.clientHeight >= container.scrollHeight - 2) {
      stop();
      toast("Sampai di akhir dokumen", 2000);
    }
  }

  function start() {
    if (!R.pdf) return;
    if (app.settings.mode !== "gulir") {
      app.setMode("gulir");
      toast("Gulir otomatis pakai mode Gulir", 1800);
    }
    A.on = true;
    A.paused = false;
    A.pos = container.scrollTop;
    A.last = performance.now();
    cancelAnimationFrame(A.raf);
    A.raf = requestAnimationFrame(frame);
    app.showBars(false);
    paint();
  }

  function stop() {
    if (!A.on) return false;
    A.on = false;
    cancelAnimationFrame(A.raf);
    paint();
    return true;
  }

  function speed(f) {
    app.settings.autoSpeed = Math.min(400, Math.max(8, Math.round(app.settings.autoSpeed * f)));
    app.saveSettings();
    paint();
  }

  container.addEventListener("touchstart", () => {
    if (!A.on) return;
    A.held = true;
    clearTimeout(A.resumeT);
    paint();
  }, { passive: true });
  container.addEventListener("touchend", () => {
    if (!A.on) return;
    clearTimeout(A.resumeT);
    A.resumeT = setTimeout(() => {
      A.held = false;
      A.pos = container.scrollTop;
      paint();
    }, 1500);
  }, { passive: true });

  $("autoBtn").addEventListener("click", () => (app.closeSheets(), start()));
  $("autoStop").addEventListener("click", stop);
  $("autoPlay").addEventListener("click", () => {
    A.paused = !(A.paused || A.held);
    A.held = false;
    A.pos = container.scrollTop;
    paint();
  });
  $("autoFaster").addEventListener("click", () => speed(1.25));
  $("autoSlower").addEventListener("click", () => speed(0.8));

  return { start, stop, get active() { return A.on; } };
}
