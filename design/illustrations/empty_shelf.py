"""Empty-shelf illustration "Rak & Segel" (owner's pick, 2026-12-19): an empty shelf, a bookend, one slim book
leaning on it and a wax seal waiting on the board. Colours come from CSS variables set per theme in web/app.css
(.empty-art: --e-ink, --e-soft, --e-paper, --e-accent, --e-gold).
Run from the repo root:  python3 design/illustrations/empty_shelf.py   (rewrites the .empty-art svg in web/index.html)"""
import pathlib, re
INK = 'var(--e-ink)'; SOFT = 'var(--e-soft)'; ACC = 'var(--e-accent)'; GOLD = 'var(--e-gold)'
L = f'fill="none" stroke="{INK}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'
import math
def seal(cx, cy, r, seed=0.9, squash=0.86):
    """Flattened wax puddle with an uneven rim (never a perfect circle, never pointed)."""
    pts = []
    for i in range(72):
        a = 2 * math.pi * i / 72
        rr = r * (1 + 0.05 * math.sin(5 * a + seed) + 0.025 * math.sin(9 * a + 2.1) + 0.03 * math.sin(2 * a + seed * 2))
        pts.append((cx + rr * math.cos(a), cy + rr * math.sin(a) * squash))
    d = "M" + " L".join(f"{x:.1f} {y:.1f}" for x, y in pts) + "Z"
    return (f'<path d="{d}" fill="{ACC}"/>'
            f'<ellipse cx="{cx-0.6:.1f}" cy="{cy-0.4:.1f}" rx="{r*0.52:.1f}" ry="{r*0.52*squash:.1f}" fill="none" stroke="{GOLD}" stroke-width="1.5"/>'
            f'<path d="M{cx-r*0.55:.1f} {cy-r*0.55*squash:.1f} a{r*0.8:.1f} {r*0.8*squash:.1f} 0 0 1 {r*0.5:.1f} -{r*0.22:.1f}" fill="none" stroke="#fff" stroke-opacity=".28" stroke-width="1.4" stroke-linecap="round"/>')
def svg(body): return f'<svg class="empty-art" viewBox="0 0 200 150" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">{body}</svg>'

def rak():
    """A: an empty shelf: plank, a bookend, one slim book leaning on it, a wax seal waiting on the board."""
    return svg(f'''
<ellipse cx="100" cy="124" rx="78" ry="5" fill="{SOFT}"/>
<path d="M22 112 H178" {L}/><path d="M26 112 v8 M174 112 v8" {L}/>
<path d="M40 112 V66 H58 V112" fill="{SOFT}" stroke="{INK}" stroke-width="2" stroke-linejoin="round"/>
<path d="M58 80 H70 V112" {L}/>
<g transform="rotate(14 74 112)"><rect x="66" y="48" width="15" height="64" rx="2" fill="var(--e-paper)" stroke="{INK}" stroke-width="2"/>
<path d="M69 58 H78 M69 102 H78" stroke="{GOLD}" stroke-width="1.6" stroke-linecap="round"/></g>
{seal(134, 104, 12)}
<path d="M150 40 l2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2z M168 62 l1.2 3 3 1.2 -3 1.2 -1.2 3 -1.2 -3 -3 -1.2 3 -1.2z" fill="{GOLD}"/>''')


if __name__ == "__main__":
    root = pathlib.Path(__file__).resolve().parents[2]; p = root / "web/index.html"; html = p.read_text()
    art = re.sub(r"\s*\n\s*", "", rak())
    new, n = re.subn(r'<svg class="empty-art".*?</svg>', art, html, count=1, flags=re.S)
    assert n == 1, "empty-state svg not found"
    p.write_text(new); print("empty-shelf art written,", len(art), "bytes")
