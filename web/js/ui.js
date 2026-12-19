// Shared UI bits: element lookup, storage, toast, sheets, dialogs, action menus.
export const $ = (id) => document.getElementById(id);

export const store = {
  get(k, d = null) {
    try {
      const v = localStorage.getItem("baca:" + k);
      return v == null ? d : JSON.parse(v);
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem("baca:" + k, JSON.stringify(v));
    } catch (e) {
      console.warn("BACA storage full?", e);
    }
  },
  del(k) {
    try {
      localStorage.removeItem("baca:" + k);
    } catch {}
  },
};

let toastTimer = 0;
/** Short message at the bottom; optional action button (e.g. "Urungkan"). */
export function toast(msg, ms = 2200, action = null) {
  const t = $("toast");
  $("toastMsg").textContent = msg;
  const b = $("toastAct");
  b.hidden = !action;
  b.onclick = null;
  if (action) {
    b.textContent = action.label;
    b.onclick = () => {
      t.hidden = true;
      action.run();
    };
  }
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}

// ---------- bottom sheets ----------
const closers = new Map(); // sheet id -> callback when it closes
export function openSheet(id, onClose) {
  closeSheets();
  $("scrim").hidden = false;
  $(id).hidden = false;
  if (onClose) closers.set(id, onClose);
}
export function closeSheets() {
  let closed = false;
  document.querySelectorAll(".sheet").forEach((s) => {
    if (!s.hidden) {
      closed = true;
      const cb = closers.get(s.id);
      closers.delete(s.id);
      s.hidden = true;
      cb?.();
    }
  });
  $("scrim").hidden = true;
  return closed;
}
$("scrim").addEventListener("click", closeSheets);
// Drag a sheet down (from its top, or when its list is scrolled to the top) to close it.
document.querySelectorAll(".sheet").forEach((sh) => {
  let y0 = null;
  sh.addEventListener("touchstart", (e) => {
    const body = sh.querySelector(".sheet-body");
    const onBody = body?.contains(e.target);
    y0 = !onBody || body.scrollTop <= 0 ? e.touches[0].clientY : null;
  }, { passive: true });
  sh.addEventListener("touchmove", (e) => {
    if (y0 == null) return;
    const dy = e.touches[0].clientY - y0;
    sh.style.transform = dy > 0 ? `translateY(${dy}px)` : "";
  }, { passive: true });
  sh.addEventListener("touchend", (e) => {
    if (y0 == null) return;
    const dy = e.changedTouches[0].clientY - y0;
    y0 = null;
    sh.style.transform = "";
    if (dy > 90) closeSheets();
  });
});

// ---------- dialogs ----------
// "Batal" is type=button so Enter on the keyboard submits the main action, not the cancel.
document.querySelectorAll("dialog [data-cancel]").forEach((b) => b.addEventListener("click", () => b.closest("dialog").close("cancel")));

/** Yes/no question. Resolves true when confirmed. */
export function ask(title, msg, ok = "OK") {
  return new Promise((resolve) => {
    const d = $("confirmDlg");
    $("confirmTitle").textContent = title;
    $("confirmMsg").textContent = msg;
    $("confirmOk").textContent = ok;
    d.showModal();
    d.addEventListener("close", () => resolve(d.returnValue === "ok"), { once: true });
  });
}

/** Opens a dialog and resolves with its returnValue. */
export function dialogResult(id) {
  return new Promise((resolve) => {
    const d = $(id);
    d.returnValue = "";
    d.showModal();
    d.addEventListener("close", () => resolve(d.returnValue || "cancel"), { once: true });
  });
}

const svgUse = (icon) => `<svg><use href="#${icon}"/></svg>`;
export const icon = svgUse;

/**
 * Action sheet. head: element or null. items: [{ icon, label, run, danger, on }].
 */
export function showMenu(head, items) {
  const h = $("menuHead");
  h.replaceChildren();
  h.hidden = !head;
  if (head) h.append(head);
  const ul = $("menuList");
  ul.replaceChildren();
  for (const it of items) {
    if (!it) continue;
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.innerHTML = svgUse(it.icon);
    const span = document.createElement("span");
    span.textContent = it.label;
    b.append(span);
    if (it.danger) b.classList.add("danger");
    if (it.on) b.classList.add("on");
    b.addEventListener("click", () => {
      closeSheets();
      it.run();
    });
    li.append(b);
    ul.append(li);
  }
  openSheet("menuSheet");
}

/** Long press (touch) or right click on an element. */
export function onLongPress(el, fn) {
  let timer = 0;
  let start = null;
  el.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse") return;
    start = { x: e.clientX, y: e.clientY };
    timer = setTimeout(() => {
      timer = 0;
      el.dataset.longpress = "1";
      navigator.vibrate?.(12);
      fn();
    }, 480);
  });
  const cancel = (e) => {
    if (timer && (!start || e.type !== "pointermove" || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10)) {
      clearTimeout(timer);
      timer = 0;
    }
  };
  el.addEventListener("pointermove", cancel);
  el.addEventListener("pointerup", cancel);
  el.addEventListener("pointercancel", cancel);
  el.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    if (e.pointerType === "mouse" || !e.pointerType) fn();
  });
  // Swallow the click that follows a long press.
  el.addEventListener("click", (e) => {
    if (el.dataset.longpress) {
      delete el.dataset.longpress;
      e.stopImmediatePropagation();
      e.preventDefault();
    }
  }, true);
}
