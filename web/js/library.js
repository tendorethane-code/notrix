// Home screen: "Lanjut baca" card + the shelf (grid or list), filters, sort, name search, per-file menu.
import { docStatus, libraryView, displayName, humanSize, timeAgo, SORTS } from "./logic.js";
import { $, store, toast, showMenu, icon, onLongPress } from "./ui.js";
import { clothCover } from "./covers.js";

export function initLibrary(app) {
  const { host } = app;
  let filter = "all";
  let query = "";
  let all = [];
  const removing = new Map(); // id -> timer (removal waits a few seconds so it can be undone)
  const metaOf = (d) => store.get("doc:" + d.id, {});

  function cover(doc, meta, cls = "cover") {
    const c = document.createElement("span");
    c.className = cls;
    if (meta.thumb) {
      const img = document.createElement("img");
      img.alt = "";
      img.src = meta.thumb;
      img.decoding = "async";
      c.append(img);
    } else c.innerHTML = clothCover(displayName(doc.name));
    return c;
  }

  function progress(pct) {
    const p = document.createElement("span");
    p.className = "prog";
    const i = document.createElement("i");
    i.style.width = `${pct}%`;
    p.append(i);
    return p;
  }

  function metaLine(doc, meta, now, long) {
    const st = docStatus(meta);
    const parts = [];
    if (long && meta.pages) parts.push(st.done ? "Selesai" : `hal ${Math.min(meta.page || 1, meta.pages)}/${meta.pages}`);
    else return st.done ? "Selesai" : st.started ? `${st.pct}% dibaca` : "Belum dibaca";
    parts.push(timeAgo(doc.opened, now));
    if (long && doc.size) parts.push(humanSize(doc.size));
    return parts.filter(Boolean).join(" · ");
  }

  function renderHero(list, now) {
    const pick = list.find((d) => !docStatus(metaOf(d)).done && !removing.has(d.id));
    const show = pick && filter === "all" && !query;
    $("hero").hidden = !show;
    if (!show) return;
    const meta = metaOf(pick);
    const st = docStatus(meta);
    $("heroCover").replaceChildren(...cover(pick, meta, "x").childNodes);
    $("heroTitle").textContent = displayName(pick.name);
    $("heroMeta").textContent = meta.pages
      ? `Halaman ${Math.min(meta.page || 1, meta.pages)} dari ${meta.pages} · ${st.pct}%`
      : `${timeAgo(pick.opened, now)}${pick.size ? " · " + humanSize(pick.size) : ""}`;
    $("heroProg").style.width = `${st.pct}%`;
    $("heroOpen").onclick = () => app.openDoc(pick);
  }

  async function render() {
    try {
      all = await host.listRecents();
    } catch {
      all = [];
    }
    console.debug(`BACA recents n=${all.length}`);
    paint();
  }

  function paint() {
    const now = Date.now();
    const list = all.filter((d) => !removing.has(d.id));
    const s = app.settings;
    document.documentElement.dataset.lib = s.libView;
    $("viewToggle").innerHTML = icon(s.libView === "grid" ? "i-view-list" : "i-view-grid");
    $("viewToggle").setAttribute("aria-label", s.libView === "grid" ? "Tampilkan sebagai daftar" : "Tampilkan sebagai sampul");
    $("sortLabel").textContent = SORTS[s.sort].replace("Terakhir dibuka", "Terakhir");
    $("emptyState").hidden = !!list.length;
    $("recentWrap").hidden = !list.length;
    if (host.kind !== "android") $("emptyHint").innerHTML = "Ketuk <b>Buka file</b>, atau seret file PDF ke sini.";
    renderHero(list, now);
    document.querySelectorAll("#libChips .chip").forEach((c) => c.setAttribute("aria-selected", String(c.dataset.filter === filter)));
    const rows = libraryView(list, metaOf, { filter, query, sort: s.sort });
    $("libTitle").innerHTML = `Rak <small>${list.length}</small>`;
    const ul = $("recentList");
    ul.replaceChildren();
    const long = s.libView === "list";
    for (const doc of rows) {
      const meta = metaOf(doc);
      const st = docStatus(meta);
      const li = document.createElement("li");
      li.className = "doc recent";
      li.dataset.id = doc.id;
      const open = document.createElement("button");
      open.className = "doc-open recent-main";
      const c = cover(doc, meta, "cover recent-thumb");
      if (meta.fav) c.insertAdjacentHTML("beforeend", `<span class="fav" aria-label="Favorit">${icon("i-star")}</span>`);
      if (st.done) c.insertAdjacentHTML("beforeend", `<span class="done">SELESAI</span>`);
      else if (st.started) c.append(progress(st.pct));
      const tx = document.createElement("span");
      tx.className = "doc-text";
      const nm = document.createElement("span");
      nm.className = "doc-name";
      nm.textContent = displayName(doc.name);
      const mt = document.createElement("span");
      mt.className = "doc-meta recent-meta";
      mt.textContent = metaLine(doc, meta, now, long);
      tx.append(nm, mt);
      if (long && st.started && !st.done) {
        const p = progress(st.pct);
        p.style.marginTop = "8px";
        tx.append(p);
      }
      open.append(c, tx);
      open.addEventListener("click", () => app.openDoc(doc));
      onLongPress(open, () => docMenu(doc));
      const more = document.createElement("button");
      more.className = "doc-more recent-x";
      more.setAttribute("aria-label", `Menu ${displayName(doc.name)}`);
      more.innerHTML = icon("i-more");
      more.addEventListener("click", () => docMenu(doc));
      li.append(open, more);
      ul.append(li);
    }
    const none = $("libNone");
    none.hidden = !!rows.length || !list.length;
    none.textContent = query
      ? `Nggak ada file yang namanya mengandung "${query}".`
      : { fav: "Belum ada favorit. Tahan sampul buku → Favorit.", reading: "Nggak ada yang sedang dibaca.", done: "Belum ada yang selesai dibaca." }[filter] || "";
  }

  function docMenu(doc) {
    const meta = metaOf(doc);
    const st = docStatus(meta);
    const head = document.createElement("div");
    head.style.cssText = "display:flex;gap:14px;align-items:center;width:100%";
    const t = document.createElement("div");
    t.className = "mh-text";
    t.innerHTML = "<b></b><span></span>";
    t.firstChild.textContent = displayName(doc.name);
    t.lastChild.textContent = [meta.pages ? `${meta.pages} halaman` : "", humanSize(doc.size)].filter(Boolean).join(" · ");
    head.append(cover(doc, meta), t);
    const setMeta = (patch) => store.set("doc:" + doc.id, { ...metaOf(doc), ...patch });
    showMenu(head, [
      { icon: "i-play", label: st.started && !st.done ? "Lanjutkan baca" : "Buka", run: () => app.openDoc(doc) },
      {
        icon: "i-star", label: meta.fav ? "Hapus dari favorit" : "Jadikan favorit", on: meta.fav,
        run: () => (setMeta({ fav: !meta.fav }), paint(), toast(meta.fav ? "Dihapus dari favorit" : "Ditambahkan ke favorit", 1500)),
      },
      meta.pages > 1 && {
        icon: "i-check", label: st.done ? "Tandai belum selesai" : "Tandai selesai dibaca",
        run: () => (setMeta(st.done ? { page: 1, done: false } : { page: meta.pages, done: true }), paint()),
      },
      host.canShare && { icon: "i-share", label: "Bagikan file", run: () => host.share(doc.id) },
      { icon: "i-trash", label: "Hapus dari rak", danger: true, run: () => removeLater(doc) },
    ]);
  }

  async function commitRemove(id) {
    clearTimeout(removing.get(id));
    removing.delete(id);
    await host.remove(id);
    store.del("doc:" + id);
    all = all.filter((d) => d.id !== id);
  }
  // Leaving the app: do pending removals now (the undo window is over).
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") [...removing.keys()].forEach(commitRemove);
  });

  function removeLater(doc) {
    removing.set(doc.id, setTimeout(() => commitRemove(doc.id), 4500));
    paint();
    toast("Dihapus dari rak (file aslinya tetap ada)", 4500, {
      label: "Urungkan",
      run: () => {
        clearTimeout(removing.get(doc.id));
        removing.delete(doc.id);
        paint();
      },
    });
  }

  // Filters, sort, view, search
  document.querySelectorAll("#libChips .chip").forEach((c) => c.addEventListener("click", () => ((filter = c.dataset.filter), paint())));
  $("viewToggle").addEventListener("click", () => {
    app.settings.libView = app.settings.libView === "grid" ? "list" : "grid";
    app.saveSettings();
    paint();
  });
  $("sortBtn").addEventListener("click", () => {
    showMenu(null, Object.entries(SORTS).map(([k, label]) => ({
      icon: k === app.settings.sort ? "i-check" : "i-sort", label, on: k === app.settings.sort,
      run: () => ((app.settings.sort = k), app.saveSettings(), paint()),
    })));
  });
  const searchBar = $("libSearchBar");
  $("libSearchBtn").addEventListener("click", () => {
    searchBar.hidden = false;
    $("libSearch").focus();
  });
  const closeSearch = () => {
    if (searchBar.hidden) return false;
    searchBar.hidden = true;
    $("libSearch").value = "";
    query = "";
    paint();
    return true;
  };
  $("libSearchClose").addEventListener("click", closeSearch);
  $("libSearch").addEventListener("input", (e) => ((query = e.target.value), paint()));
  $("libSearch").addEventListener("keydown", (e) => e.key === "Enter" && e.target.blur());

  return { render, closeSearch };
}
