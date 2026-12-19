// "Coret": highlight, pen and text notes with PDF.js's annotation editor, saved into the PDF itself
// (so other apps show them too). Saving makes a new file or replaces the open one.
import { annotatedName } from "./logic.js";
import { $, toast, dialogResult } from "./ui.js";

const PALETTE = {
  highlight: ["#FFE45C", "#7CE38B", "#6FC3FF", "#FF7A90", "#C49BFF"],
  ink: ["#1d1b18", "#e5383b", "#1e6fd9", "#2a9d4b", "#f08c00"],
  text: ["#1d1b18", "#e5383b", "#1e6fd9", "#2a9d4b", "#f08c00"],
};
const SIZE = {
  ink: { min: 1, max: 16, def: 3 },
  text: { min: 10, max: 40, def: 18 },
};

export function initAnnotate(app) {
  const { R, host } = app;
  // dirty: the PDF's annotation storage changed. pending: an edit was made since the last commit/save that
  // the storage may not hold yet (PDF.js keeps pen strokes in an open session until the tool changes).
  // Counted: uiManager.addCommands (every new edit) +1, undo -1, redo +1 since the last commit/save
  // ("below" counts undos past that point; those change the storage, so dirty covers them).
  // Not from "editingstateschanged" alone: it only fires when a state flips, so a 2nd stroke sends nothing.
  const E = { on: false, tool: null, ui: null, dirty: false, pending: false, edits: 0, below: 0, saving: false, color: {}, size: { ink: SIZE.ink.def, text: SIZE.text.def } };
  const T = () => R.lib.pdfjsLib.AnnotationEditorType;
  const P = () => R.lib.pdfjsLib.AnnotationEditorParamsType;

  /** Called once the viewer exists. */
  function attach(eventBus) {
    eventBus.on("annotationeditoruimanager", ({ uiManager }) => {
      E.ui = uiManager;
      if (!uiManager.__bacaHooked) {
        const add = uiManager.addCommands.bind(uiManager);
        uiManager.addCommands = (params) => {
          add(params);
          E.edits++;
          E.below = 0;
          E.pending = true;
          paintSave();
        };
        uiManager.__bacaHooked = true;
      }
      applyParams();
    });
    eventBus.on("editingstateschanged", ({ details }) => {
      $("editUndo").disabled = !details.hasSomethingToUndo;
      $("editRedo").disabled = !details.hasSomethingToRedo;
      if (details.hasSomethingToUndo === false && E.pending) {
        clearPending(); // everything undone
        paintSave();
      }
    });
  }

  /** Called for every newly opened document. */
  function onDocument(pdf) {
    E.dirty = false;
    clearPending();
    paintSave();
    pdf.annotationStorage.onSetModified = () => ((E.dirty = true), paintSave());
    pdf.annotationStorage.onResetModified = () => ((E.dirty = false), paintSave());
  }

  function paintSave() {
    const changed = E.dirty || E.pending;
    $("editSave").disabled = !changed || E.saving;
    $("editBtn").setAttribute("aria-pressed", String(E.on));
    $("editBtn").classList.toggle("has-dot", changed);
  }

  function enter(tool = "highlight") {
    if (!R.pdf || R.viewer.annotationEditorMode === T().DISABLE) {
      toast("PDF ini nggak bisa dicoret (misalnya formulir XFA).", 3000);
      return;
    }
    E.on = true;
    app.stopFloats();
    app.closeFind();
    document.body.classList.add("is-editing");
    $("reader").classList.add("editing");
    $("topBar").hidden = true;
    $("bottomBar").hidden = true;
    $("editTop").hidden = false;
    $("editBar").hidden = false;
    app.showBars(true);
    pick(tool);
    paintSave();
  }

  /** Turns strokes still being drawn into annotations (PDF.js does that when the tool changes). */
  async function commit() {
    let mode = 0;
    try {
      mode = R.viewer.annotationEditorMode;
    } catch {}
    if (!(mode > 0)) return;
    const done = new Promise((resolve) => {
      const t = setTimeout(resolve, 1500);
      R.eventBus.on("annotationeditormodechanged", function f(e) {
        if (e.mode !== T().NONE) return;
        clearTimeout(t);
        R.eventBus.off("annotationeditormodechanged", f);
        resolve();
      });
    });
    R.viewer.annotationEditorMode = { mode: T().NONE };
    await done;
    await new Promise((r) => setTimeout(r, 30));
  }

  function clearPending() {
    E.pending = false;
    E.edits = 0;
    E.below = 0;
  }

  function leave() {
    if (!E.on) return false;
    const changed = E.dirty || E.pending;
    E.on = false;
    try {
      R.viewer.annotationEditorMode = { mode: T().NONE };
    } catch {}
    clearPending();
    if (changed) E.dirty = true; // committed by the mode change above
    E.tool = null;
    document.body.classList.remove("is-editing");
    $("reader").classList.remove("editing");
    $("editTop").hidden = true;
    $("editBar").hidden = true;
    $("topBar").hidden = false;
    $("bottomBar").hidden = false;
    paintSave();
    if (changed) toast("Coretan belum disimpan. Ketuk Simpan di menu ⋮ atau di mode Coret.", 2800);
    return true;
  }

  function pick(tool) {
    E.tool = tool;
    document.querySelectorAll("#editTools .tool").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tool === tool)));
    const mode = { highlight: T().HIGHLIGHT, ink: T().INK, text: T().FREETEXT, pan: T().NONE }[tool];
    try {
      R.viewer.annotationEditorMode = { mode };
    } catch (e) {
      console.warn("BACA editor mode", e?.message);
    }
    paintOptions();
    applyParams();
  }

  function paintOptions() {
    const tool = E.tool;
    const opts = $("editOpts");
    const colors = $("editColors");
    colors.replaceChildren();
    opts.querySelector(".edit-hint")?.remove();
    if (tool === "pan") {
      const hint = document.createElement("span");
      hint.className = "edit-hint";
      hint.textContent = "Geser & zoom halaman. Pilih alat lagi buat lanjut mencoret.";
      opts.prepend(hint);
      opts.classList.add("no-size");
      return;
    }
    const list = PALETTE[tool];
    const cur = E.color[tool] || list[0];
    for (const c of list) {
      const b = document.createElement("button");
      b.className = "swatch";
      b.style.setProperty("--c", c);
      b.setAttribute("aria-label", `Warna ${c}`);
      b.setAttribute("aria-pressed", String(c === cur));
      b.addEventListener("click", () => {
        E.color[tool] = c;
        paintOptions();
        applyParams();
      });
      colors.append(b);
    }
    const sz = SIZE[tool];
    opts.classList.toggle("no-size", !sz);
    if (sz) {
      const r = $("editSize");
      r.min = sz.min;
      r.max = sz.max;
      r.value = E.size[tool];
      r.setAttribute("aria-label", tool === "text" ? "Ukuran huruf" : "Ketebalan");
    }
  }

  function applyParams() {
    const ui = E.ui;
    const tool = E.tool;
    if (!ui || !tool || tool === "pan") return;
    const p = P();
    const color = E.color[tool] || PALETTE[tool][0];
    try {
      if (tool === "highlight") ui.updateParams(p.HIGHLIGHT_COLOR, color);
      if (tool === "ink") {
        ui.updateParams(p.INK_COLOR, color);
        ui.updateParams(p.INK_THICKNESS, E.size.ink);
      }
      if (tool === "text") {
        ui.updateParams(p.FREETEXT_COLOR, color);
        ui.updateParams(p.FREETEXT_SIZE, E.size.text);
      }
    } catch (e) {
      console.warn("BACA editor params", e?.message);
    }
  }

  /**
   * Save dialog. leaving=true adds "Buang coretan". Resolves true when it is fine to go on
   * (saved or discarded), false when the user cancelled or saving failed.
   */
  async function save(leaving = false) {
    if (!R.pdf || E.saving) return false;
    const doc = R.doc;
    const tool = E.on ? E.tool : null;
    if (E.pending) {
      await commit();
      clearPending();
      E.dirty = true;
    }
    const back = () => tool && E.on && pick(tool);
    const w = await host.writeInfo(doc).catch(() => ({ ok: false }));
    $("saveOver").hidden = !w.ok;
    // A file opened from WhatsApp & co. is NoTrix's own copy: say that the original is not changed (0.2.2).
    $("saveOverTitle").textContent = w.local && host.kind === "android" ? "Simpan di salinan NoTrix" : "Timpa file ini";
    $("saveOverHint").textContent = w.local && host.kind === "android"
      ? "File asli di aplikasi asalnya (mis. WhatsApp) nggak berubah. Bagikan dari rak kalau perlu dikirim."
      : "Ganti isi file yang sedang dibuka.";
    $("saveDiscard").hidden = !leaving;
    $("saveTitle").textContent = leaving ? "Simpan coretan dulu?" : "Simpan coretan";
    $("saveCopyHint").textContent = host.kind === "android"
      ? "Pilih folder, mis. Download. File yang dibuka nggak diubah."
      : "Diunduh sebagai file baru. File yang dibuka nggak diubah.";
    const choice = await dialogResult("saveDlg");
    if (choice === "discard") {
      E.dirty = false;
      paintSave();
      return true;
    }
    if (choice !== "copy" && choice !== "over") return back(), false;
    E.saving = true;
    paintSave();
    toast("Menyimpan…", 20000);
    try {
      const bytes = await R.pdf.saveDocument();
      const res = await host.save(doc, bytes, choice, annotatedName(doc.name));
      if (!res?.ok) {
        toast(res?.cancelled ? "Batal disimpan" : res?.error || "Gagal menyimpan.", 3000);
        back();
        return false;
      }
      E.dirty = false;
      toast(choice === "over" ? "Tersimpan ke file ini" : res.downloaded ? "Diunduh sebagai file baru" : "Tersimpan sebagai file baru", 2400);
      console.info(`BACA saved mode=${choice} bytes=${bytes.length}`);
      if (res.doc && !leaving) await app.reopen(res.doc);
      else back();
      return true;
    } catch (e) {
      console.error("BACA save failed", e?.name, e?.message);
      toast("Gagal menyimpan coretan.", 3000);
      return false;
    } finally {
      E.saving = false;
      paintSave();
    }
  }

  /** Before closing the document: offer to save unsaved annotations. */
  async function confirmLeave() {
    if (!(E.dirty || E.pending) || !R.pdf) return true;
    return save(true);
  }

  $("editBtn").addEventListener("click", () => (E.on ? leave() : enter()));
  $("editDone").addEventListener("click", leave);
  $("editSave").addEventListener("click", () => save(false));
  $("editUndo").addEventListener("click", () => {
    E.ui?.undo();
    if (E.edits > 0) E.edits--;
    else E.below++;
    E.pending = E.edits > 0;
    paintSave();
  });
  $("editRedo").addEventListener("click", () => {
    E.ui?.redo(); // brings an edit back without addCommands
    if (E.below > 0) E.below--;
    else E.edits++;
    E.pending = E.edits > 0;
    paintSave();
  });
  document.querySelectorAll("#editTools .tool").forEach((b) => b.addEventListener("click", () => pick(b.dataset.tool)));
  $("editSize").addEventListener("input", (e) => {
    if (!SIZE[E.tool]) return;
    E.size[E.tool] = +e.target.value;
    applyParams();
  });

  return {
    attach, onDocument, enter, leave, save, confirmLeave,
    get editing() { return E.on; },
    get dirty() { return E.dirty || E.pending; },
  };
}
