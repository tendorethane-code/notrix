"""NoTrix wordmark "Kolofon" (owner's pick, 2026-12-19): Cinzel capitals, letter-spaced, between gilt rules that end in
small lozenges, like the ex-libris plate of an old book. Letters are outlined (no font needed at run time), so it looks
the same on every phone.
Font: Cinzel by Natanael Gama, SIL Open Font License 1.1 (outlining it into a logo is allowed; the font itself is
not shipped). Get it with:  npm i --no-save @fontsource/cinzel
Run from the repo root:  python3 design/wordmark/notrix_wordmark.py   (rewrites the <h1> wordmark in web/index.html
and writes design/wordmark/notrix-wordmark.svg). Needs: pip install fonttools brotli"""
import pathlib, re
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
ROOT = pathlib.Path(__file__).resolve().parents[2]
FONT = ROOT / "node_modules/@fontsource/cinzel/files/cinzel-latin-600-normal.woff2"

def outline(ft, text, size, x0, y0, track, kern):
    s = size / ft["head"].unitsPerEm; cmap = ft.getBestCmap(); gs = ft.getGlyphSet(); x = 0.0; parts = []
    for i, ch in enumerate(text):
        g = cmap[ord(ch)]; sp = SVGPathPen(gs, ntos=lambda v: f"{v:.1f}".rstrip("0").rstrip("."))
        gs[g].draw(TransformPen(sp, (s, 0, 0, -s, x0 + x * s, y0))); parts.append(sp.getCommands())
        x += ft["hmtx"][g][0] + (track if i < len(text) - 1 else 0) + kern.get(i, 0)
    return " ".join(parts), x * s

def wordmark():
    ft = TTFont(FONT); size, base, pad = 64, 70, 18
    d, w = outline(ft, "NOTRIX", size, pad, base, track=90, kern={1: -30, 2: -40})
    W = w + 2 * pad
    def rule(y):
        L, R = pad + 8, W - pad - 8
        lz = lambda x: f"M{x - 5:.1f} {y}L{x:.1f} {y - 3.2:.1f}L{x + 5:.1f} {y}L{x:.1f} {y + 3.2:.1f}Z"
        return (f'<path d="M{L + 8:.1f} {y}H{R - 8:.1f}" stroke="var(--wm-gold,#b8893a)" stroke-width="1.3"/>'
                f'<path d="{lz(L)}{lz(R)}" fill="var(--wm-gold,#b8893a)"/>')
    # rules at y 10 and 90 hug the caps (cap height 700/1000 * 64 = 44.8: letters span y 25.2..70)
    return (f'<svg class="wordmark" viewBox="0 0 {W:.1f} 100" role="img" aria-label="NoTrix" xmlns="http://www.w3.org/2000/svg">'
            f'<title>NoTrix</title>{rule(10)}<path d="{d}" fill="currentColor"/>{rule(86)}</svg>')

if __name__ == "__main__":
    svg = wordmark()
    (ROOT / "design/wordmark/notrix-wordmark.svg").write_text(svg + "\n")
    p = ROOT / "web/index.html"; html = p.read_text()
    new, n = re.subn(r'<h1>(NoTrix|<svg class="wordmark".*?</svg>)</h1>', "<h1>" + svg + "</h1>", html, count=1, flags=re.S)
    assert n == 1, "header <h1> not found"
    p.write_text(new); print("wordmark written,", len(svg), "bytes")
