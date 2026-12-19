"""NoTrix icon set: one geometry per icon (24-unit grid), drawn two ways in one <symbol>:
  normal = "dua nada" (1.8 line + soft fill of the shapes), active = "pejal" (solid, details cut out).
The owner chose this on 2026-12-19 (style B, solid when active). CSS picks the drawing with two inherited custom
properties: --ic-off (normal group, default inline) and --ic-on (active group, default none).
Run from the repo root:  python3 design/icons/notrix_icons.py   (rewrites the sprite in web/index.html)

Parts: area = closed shape, cut = stroke inside a shape (cut out when solid), cutdot = filled detail inside a shape
(cut out when solid), line = open stroke, dot = always filled."""
import re, sys, pathlib

def dots3(x, ys, r=0.9):
    return "".join(f"M{x} {y - r}a{r} {r} 0 1 1 0 {2 * r}a{r} {r} 0 1 1 0-{2 * r}z" for y in ys)
def lozenge(cx, cy, s=1.6):
    return f"M{cx} {cy - s}l{s} {s}-{s} {s}-{s}-{s}z"
def rrect(x, y, w, h, r):
    return f"M{x + r} {y}h{w - 2 * r}a{r} {r} 0 0 1 {r} {r}v{h - 2 * r}a{r} {r} 0 0 1-{r} {r}h-{w - 2 * r}a{r} {r} 0 0 1-{r}-{r}v-{h - 2 * r}a{r} {r} 0 0 1 {r}-{r}z"
def circle(cx, cy, r):
    return f"M{cx} {cy - r}a{r} {r} 0 1 1 0 {2 * r}a{r} {r} 0 1 1 0-{2 * r}z"

ICONS = {
  # reader bars
  "i-back": [("line", "M14.5 5.5 8 12l6.5 6.5")],
  "i-search": [("area", circle(10.5, 10.5, 6.5)), ("line", "M15.4 15.4 20 20"), ("cut", "M7.6 9.2h5.8M7.6 12h3.6")],
  "i-bookmark": [("area", "M7 3.5h10a1 1 0 0 1 1 1v16l-6-4.2-6 4.2v-16a1 1 0 0 1 1-1z")],
  "i-more": [("dot", lozenge(12, 6) + lozenge(12, 12) + lozenge(12, 18))],
  "i-list": [("area", rrect(4.5, 3.5, 15, 17, 2)), ("cut", "M8 8.5h5M8 12h5M8 15.5h3.5"), ("cutdot", dots3(16, (8.5, 12, 15.5)))],
  "i-grid": [("area", rrect(4, 3.5, 7, 8, 1)), ("area", "M14 3.5h3.2L20 6.3v4.2a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z"),
             ("area", rrect(4, 13.5, 7, 7, 1)), ("area", rrect(13, 13.5, 7, 7, 1)), ("cut", "M17.2 3.5v2.8H20")],
  "i-pen": [("area", "M12 3c3.6 3.9 5.6 7.4 5.1 10.9L12 21l-5.1-7.1C6.4 10.4 8.4 6.9 12 3z"), ("cut", "M12 20.4v-6.3"),
            ("cutdot", circle(12, 12.1, 1.5))],
  "i-headphones": [("area", "M3.5 13.2c3-1 6-.6 8.5.9c2.5-1.5 5.5-1.9 8.5-.9v7c-3-1-6-.6-8.5.9c-2.5-1.5-5.5-1.9-8.5-.9z"),
                   ("cut", "M12 14.1v6.8"), ("line", "M9.1 9.2a4.1 4.1 0 0 1 5.8 0M6.5 6.6a7.8 7.8 0 0 1 11 0")],
  "i-type": [("line", "M3.8 19.5 8.6 6.5l4.8 13M5.6 15.2h6"), ("area", "M18.3 4.6a3.9 3.9 0 1 0 2.4 6.9a3.2 3.2 0 1 1-2.4-6.9z")],
  # edit tools
  "i-marker": [("area", "M14 4.2a1.6 1.6 0 0 1 2.3 0l3.5 3.5a1.6 1.6 0 0 1 0 2.3L12 17.8 6.2 12z"), ("area", "M6.2 12l5.8 5.8-2.4 2.4H4.3v-3.5z"),
               ("line", "M14.5 21h5.5")],
  "i-text": [("area", "M5 4h14a1.5 1.5 0 0 1 1.5 1.5v10A1.5 1.5 0 0 1 19 17h-9l-4 3.4V17H5a1.5 1.5 0 0 1-1.5-1.5v-10A1.5 1.5 0 0 1 5 4z"),
             ("cut", "M8.5 8h7M12 8v5.5")],
  "i-hand": [("line", "M12 4v16M4 12h16M9.6 6.4 12 4l2.4 2.4M9.6 17.6 12 20l2.4-2.4M6.4 9.6 4 12l2.4 2.4M17.6 9.6 20 12l-2.4 2.4"),
             ("dot", lozenge(12, 12, 2))],
  "i-undo": [("line", "M9 8h6a5 5 0 0 1 0 10h-4M9 8l3-3M9 8l3 3")],
  "i-redo": [("line", "M15 8H9a5 5 0 0 0 0 10h4M15 8l-3-3M15 8l-3 3")],
  "i-save": [("area", "M4.5 13.5h4l1.5 2.5h4l1.5-2.5h4v5a1.5 1.5 0 0 1-1.5 1.5H6a1.5 1.5 0 0 1-1.5-1.5z"), ("line", "M12 3.5v9M8.3 9l3.7 3.7L15.7 9")],
  # find, small controls
  "i-up": [("line", "M6 15l6-6 6 6")],
  "i-down": [("line", "M6 9l6 6 6-6")],
  "i-x": [("line", "M6.5 6.5l11 11M17.5 6.5l-11 11")],
  "i-plus": [("line", "M12 5v14M5 12h14")],
  "i-minus": [("line", "M5 12h14")],
  "i-check": [("line", "M5 12.5l4.5 4.5L19 7.5")],
  # shelf
  "i-sliders": [("line", "M4 7h8.2M17.8 7H20M4 17h2.2M11.8 17H20"), ("area", "M15 4.2 17.8 7 15 9.8 12.2 7z"), ("area", "M9 14.2 11.8 17 9 19.8 6.2 17z")],
  "i-file-plus": [("area", "M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"), ("cut", "M14 3v5h5M12.5 11v6M9.5 14h6")],
  "i-trash": [("area", "M6.5 7.5h11l-1 12.2a1.5 1.5 0 0 1-1.5 1.3H9a1.5 1.5 0 0 1-1.5-1.3z"), ("line", "M4.5 7.5h15M9.5 7.5V5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v2.5"),
              ("cut", "M10.3 11v6M13.7 11v6")],
  "i-doc": [("area", "M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"), ("cut", "M14 3v5h5")],
  "i-star": [("area", "M12 3.8l2.5 5.2 5.6.7-4.1 3.9 1 5.6L12 16.5l-5 2.7 1-5.6-4.1-3.9 5.6-.7z")],
  "i-sort": [("line", "M7 4.5v15M4 16.5l3 3 3-3M13 7h7M13 12h5M13 17h3")],
  "i-view-list": [("area", rrect(4, 5, 16, 5, 1.5)), ("area", rrect(4, 14, 16, 5, 1.5))],
  "i-view-grid": [("area", rrect(4, 4, 7, 7, 1.5)), ("area", rrect(13, 4, 7, 7, 1.5)), ("area", rrect(4, 13, 7, 7, 1.5)), ("area", rrect(13, 13, 7, 7, 1.5))],
  # listen, autoscroll
  "i-play": [("dot", "M8 5.5v13l10.5-6.5z")],
  "i-pause": [("dot", rrect(6.5, 5, 3.8, 14, 1.2) + rrect(13.7, 5, 3.8, 14, 1.2))],
  "i-autoscroll": [("line", "M7 4.5l5 5 5-5M7 11.5l5 5 5-5M6 21h12")],
  # view sheet
  "i-sun": [("area", circle(12, 12, 4)), ("line", "M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4")],
  "i-sun-low": [("area", circle(12, 12, 3.4)), ("line", "M12 5.5v.5M12 18v.5M5.5 12h.5M18 12h.5")],
  "i-scroll": [("area", rrect(6, 2.5, 12, 8, 1.5)), ("area", rrect(6, 13.5, 12, 8, 1.5))],
  "i-page": [("area", rrect(6, 3.5, 12, 17, 1.8)), ("cut", "M9 8h6M9 11h6M9 14h3.5")],
  "i-spread": [("area", "M12 6.3C9.6 5 6.5 4.6 3 5.2v13.6c3.5-.6 6.6-.2 9 1.1z"), ("area", "M12 6.3c2.4-1.3 5.5-1.7 9-1.1v13.6c-3.5-.6-6.6-.2-9 1.1z")],
  "i-fitw": [("line", "M3 12h18M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3")],
  "i-fitp": [("area", rrect(5, 3.5, 14, 17, 1.8)), ("cut", "M9.5 8.5 8 7M14.5 8.5 16 7M9.5 15.5 8 17M14.5 15.5 16 17")],
  "i-rotate": [("line", "M19 12a7 7 0 1 1-2.1-5M19 4v4h-4")],
  # menus
  "i-share": [("line", "M12 3.5v11M8 7.5l4-4 4 4M5.5 12v6.5A1.5 1.5 0 0 0 7 20h10a1.5 1.5 0 0 0 1.5-1.5V12")],
  "i-info": [("area", circle(12, 12, 8.5)), ("cut", "M12 11v5.5"), ("cutdot", circle(12, 7.8, 1.15))],
  "i-lock": [("area", rrect(5, 10.5, 14, 10, 2)), ("line", "M8 10.5V8a4 4 0 0 1 8 0v2.5"), ("cutdot", circle(12, 15.5, 1.4))],
  "i-shield": [("area", "M12 3l7 3v5.5c0 4.4-3 8-7 9.5-4-1.5-7-5.1-7-9.5V6z"), ("cut", "M9 12l2.2 2.2L15.5 10")],
}

def symbol(name, parts, sw=1.8):
    st = lambda d, w=sw: f'<path d="{d}" fill="none" stroke="currentColor" stroke-width="{w}" stroke-linecap="round" stroke-linejoin="round"/>'
    off, on, mask = [], [], ""
    for k, d in parts:
        if k == "area": off += [f'<path d="{d}" fill="currentColor" fill-opacity=".17"/>', st(d)]
        elif k == "cut": off.append(st(d, 1.6))
        elif k in ("cutdot", "dot"): off.append(f'<path d="{d}" fill="currentColor"/>')
        elif k == "line": off.append(st(d))
    areas = [d for k, d in parts if k == "area"]
    if areas:
        mid = "icm-" + name[2:]
        m = "".join(f'<path d="{d}" fill="#fff" stroke="#fff" stroke-width="{sw}" stroke-linejoin="round"/>' for d in areas)
        m += "".join(f'<path d="{d}" fill="none" stroke="#000" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>' if k == "cut"
                     else f'<path d="{d}" fill="#000"/>' for k, d in parts if k in ("cut", "cutdot"))
        mask = f'<mask id="{mid}" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24"><rect width="24" height="24" fill="#000"/>{m}</mask>'
        on.append(f'<rect width="24" height="24" fill="currentColor" mask="url(#{mid})"/>')
    for k, d in parts:
        if k == "line": on.append(st(d, 2.1))
        if k == "dot": on.append(f'<path d="{d}" fill="currentColor"/>')
    if not areas:  # nothing to fill: the active drawing is the same, a touch bolder
        return f'<symbol id="{name}" viewBox="0 0 24 24">{"".join(off)}</symbol>'
    return (f'<symbol id="{name}" viewBox="0 0 24 24">{mask}<g style="display:var(--ic-off,inline)">{"".join(off)}</g>'
            f'<g style="display:var(--ic-on,none)">{"".join(on)}</g></symbol>')

def sprite():
    return "\n".join("      " + symbol(n, p) for n, p in ICONS.items())

if __name__ == "__main__":
    root = pathlib.Path(__file__).resolve().parents[2]
    html = (root / "web/index.html").read_text()
    start, end = "<!-- icons:start (design/icons/notrix_icons.py) -->", "<!-- icons:end -->"
    if start not in html:  # first run: wrap the hand-written symbols
        a = html.index("      <symbol id="); b = html.rindex("</symbol>") + len("</symbol>")
        html = html[:a] + "      " + start + "\n" + html[a:b] + "\n      " + end + html[b:]
    a = html.index(start) + len(start); b = html.index(end)
    html = html[:a] + "\n" + sprite() + "\n      " + html[b:]
    (root / "web/index.html").write_text(html)
    print(f"{len(ICONS)} icons written")
