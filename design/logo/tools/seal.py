"""Generates the NoTrix wax-seal logo (concept "Segel Lilin") as SVG, one file per colourway.
Usage: python3 seal.py <out-dir> [--all]   Every id is prefixed per colourway so several can sit in one page."""
import math, random, sys, os

# wax: (light, mid, dark, rim-light) ; gold: gilded monogram
WAXES = {
    "midnight": ("#4a5c8f", "#26335a", "#121a33", "#7d8fc4"),
    "oxblood":  ("#a8344a", "#6e1426", "#3d0812", "#d0637a"),
    "emerald":  ("#2f8a6b", "#11533f", "#062a1f", "#5fb894"),
    "obsidian": ("#4a4a52", "#232328", "#0c0c0f", "#7b7b86"),
    "plum":     ("#7d4a8f", "#4a2459", "#260f31", "#a77cba"),
}
GOLD = ("#fff3cf", "#e7bf68", "#b7842f", "#f9dc95", "#8a5f1c")

def blob(seed, r0=158):
    random.seed(seed)
    n = 96
    bumps = [(random.uniform(0, 2 * math.pi), random.uniform(5, 13), random.uniform(.25, .8)) for _ in range(9)]
    pts = []
    for i in range(n):
        a = 2 * math.pi * i / n
        d = sum(h * math.exp(-(math.atan2(math.sin(a - c), math.cos(a - c)) / w) ** 2) for c, h, w in bumps)
        r = r0 + d + 2.2 * math.sin(7 * a + 1.3) + 1.4 * math.sin(13 * a + .4)
        pts.append((256 + r * math.cos(a), 256 + r * math.sin(a)))
    path = f"M{pts[0][0]:.1f} {pts[0][1]:.1f}"
    for i in range(n):
        p0, p1, p2, p3 = pts[i - 1], pts[i], pts[(i + 1) % n], pts[(i + 2) % n]
        c1 = (p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6)
        c2 = (p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6)
        path += f"C{c1[0]:.1f} {c1[1]:.1f} {c2[0]:.1f} {c2[1]:.1f} {p2[0]:.1f} {p2[1]:.1f}"
    return path + "Z"

# High-contrast N (old European printers' style) with a crescent in its upper counter. Centre (256,256).
MONO = """
  <path d="M196 188h50v6c-8 .7-12 3.4-13 8h-25c-1.2-4.6-5-7.3-12-8z"/>
  <path d="M284 188h40v6c-5 .7-9 3.4-10 8h-20c-1.2-4.6-4.6-7.3-10-8z"/>
  <rect x="209" y="197" width="9" height="122"/>
  <rect x="303" y="197" width="9" height="128"/>
  <path d="M208 192h34l80 133h-34z"/>
  <path d="M194 316h40v6h-40z"/>
"""

def svg(name, wax, seed=7, paper=True, scale=1.08):
    L, M, D, R = wax
    g1, g2, g3, g4, g5 = GOLD
    p = "s" + name  # unique per colourway (oxblood/obsidian share a first letter)
    b = blob(seed)
    paper_layer = (f'<rect width="512" height="512" fill="url(#{p}-paper)"/>\n  <rect width="512" height="512" filter="url(#{p}-fiber)"/>' if paper else "")
    dots = "".join(f'<circle cx="{256 + 101 * math.cos(2 * math.pi * k / 56):.1f}" cy="{256 + 101 * math.sin(2 * math.pi * k / 56):.1f}" r="2.1"/>' for k in range(56))
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <!-- NoTrix · Segel Lilin ({name}): a wax seal pressed with a gilded N and crescent (Noctavo: nocte + octavo). -->
  <defs>
    <linearGradient id="{p}-paper" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f8f2e7"/><stop offset="1" stop-color="#e9dfcd"/></linearGradient>
    <filter id="{p}-fiber" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".85" numOctaves="2" seed="4"/><feColorMatrix values="0 0 0 0 .42  0 0 0 0 .34  0 0 0 0 .24  0 0 0 .07 0"/></filter>
    <radialGradient id="{p}-wax" cx="200" cy="180" r="260" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="{L}"/><stop offset=".5" stop-color="{M}"/><stop offset="1" stop-color="{D}"/></radialGradient>
    <linearGradient id="{p}-rim" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="{R}" stop-opacity=".9"/><stop offset=".5" stop-color="{M}" stop-opacity="0"/><stop offset="1" stop-color="{D}" stop-opacity=".9"/></linearGradient>
    <radialGradient id="{p}-well" cx="282" cy="286" r="150" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="{M}"/><stop offset=".7" stop-color="{M}"/><stop offset="1" stop-color="{D}"/></radialGradient>
    <linearGradient id="{p}-gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="{g1}"/><stop offset=".3" stop-color="{g2}"/><stop offset=".55" stop-color="{g4}"/><stop offset=".8" stop-color="{g3}"/><stop offset="1" stop-color="{g2}"/></linearGradient>
    <filter id="{p}-drop" x="-25%" y="-25%" width="150%" height="150%"><feDropShadow dx="0" dy="12" stdDeviation="11" flood-color="#2a1a0c" flood-opacity=".38"/><feDropShadow dx="0" dy="2" stdDeviation="2" flood-color="#2a1a0c" flood-opacity=".25"/></filter>
    <filter id="{p}-grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="1.6" numOctaves="1" seed="9"/><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 .05 0"/></filter>
    <filter id="{p}-relief" x="-15%" y="-15%" width="130%" height="130%">
      <feOffset dx="-1.5" dy="-2" in="SourceAlpha" result="u"/><feFlood flood-color="#fffbe9" flood-opacity=".85"/><feComposite in2="u" operator="in" result="lite"/>
      <feOffset dx="1.5" dy="2.5" in="SourceAlpha" result="d"/><feFlood flood-color="{g5}" flood-opacity=".95"/><feComposite in2="d" operator="in" result="dark"/>
      <feGaussianBlur in="SourceAlpha" stdDeviation="3" result="blur"/><feOffset dx="0" dy="3" in="blur" result="sh"/><feFlood flood-color="#000" flood-opacity=".45"/><feComposite in2="sh" operator="in" result="shadow"/>
      <feMerge><feMergeNode in="shadow"/><feMergeNode in="dark"/><feMergeNode in="lite"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
    <filter id="{p}-soft"><feGaussianBlur stdDeviation="7"/></filter>
    <clipPath id="{p}-clip"><path d="{b}"/></clipPath>
    <mask id="{p}-moon"><rect width="512" height="512" fill="#000"/><circle cx="281" cy="227" r="12.5" fill="#fff"/><circle cx="286.5" cy="222.5" r="10.5" fill="#000"/></mask>
  </defs>
  {paper_layer}
  <g id="{p}-fg" transform="translate(256 256) scale({scale}) translate(-256 -256)">
    <path d="{b}" fill="url(#{p}-wax)" filter="url(#{p}-drop)"/>
    <g clip-path="url(#{p}-clip)">
      <rect width="512" height="512" filter="url(#{p}-grain)"/>
      <path d="{b}" fill="none" stroke="url(#{p}-rim)" stroke-width="10" opacity=".7"/>
      <ellipse cx="190" cy="150" rx="70" ry="26" fill="#fff" opacity=".18" transform="rotate(-32 190 150)" filter="url(#{p}-soft)"/>
    </g>
    <!-- pressed ring and recessed field of the stamp -->
    <circle cx="256" cy="256" r="122" fill="none" stroke="url(#{p}-rim)" stroke-width="14"/>
    <circle cx="256" cy="256" r="112" fill="url(#{p}-well)"/>
    <circle cx="256" cy="256" r="112" fill="none" stroke="{D}" stroke-opacity=".7" stroke-width="3"/>
    <g fill="url(#{p}-gold)" opacity=".95">{dots}</g>
    <g fill="url(#{p}-gold)" filter="url(#{p}-relief)" transform="translate(256 256) scale(.97) translate(-259 -256)">{MONO}
      <rect width="512" height="512" mask="url(#{p}-moon)"/>
    </g>
  </g>
</svg>
'''

def paper_svg():
    """Background layer of the adaptive icon: the textured paper alone."""
    return '''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="pp-paper" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f8f2e7"/><stop offset="1" stop-color="#e9dfcd"/></linearGradient>
    <filter id="pp-fiber" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".85" numOctaves="2" seed="4"/><feColorMatrix values="0 0 0 0 .42  0 0 0 0 .34  0 0 0 0 .24  0 0 0 .07 0"/></filter>
  </defs>
  <rect width="512" height="512" fill="url(#pp-paper)"/>
  <rect width="512" height="512" filter="url(#pp-fiber)"/>
</svg>
'''

def mono_svg(seed=7, scale=1.08):
    """Monochrome layer (Android 13+ themed icons): the seal's shape with the ring and the N cut out."""
    b = blob(seed)
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <mask id="mo-m"><rect width="512" height="512" fill="#000"/><path d="{b}" fill="#fff"/>
      <circle cx="256" cy="256" r="112" fill="none" stroke="#000" stroke-width="9"/>
      <g fill="#000" transform="translate(256 256) scale(.97) translate(-259 -256)">{MONO}</g>
      <circle cx="281" cy="227" r="12.5" fill="#000"/><circle cx="286.5" cy="222.5" r="10.5" fill="#fff"/>
    </mask>
  </defs>
  <g transform="translate(256 256) scale({scale}) translate(-256 -256)"><rect width="512" height="512" fill="#000" mask="url(#mo-m)"/></g>
</svg>
'''

if __name__ == "__main__":
    out = sys.argv[1]
    os.makedirs(out, exist_ok=True)
    for name, wax in WAXES.items():
        if name == "oxblood" or "--all" in sys.argv:  # other colourways only on request (owner chose oxblood)
            open(os.path.join(out, f"segel-{name}.svg"), "w").write(svg(name, wax))
    print("written", ", ".join(WAXES))
    # The chosen colourway (owner, 2026-12-19: Merah Anggur) as the app's icon layers and in-app mark.
    open(os.path.join(out, "notrix-icon.svg"), "w").write(svg("oxblood", WAXES["oxblood"]))
    open(os.path.join(out, "notrix-icon-fg.svg"), "w").write(svg("oxblood", WAXES["oxblood"], paper=False, scale=.74))
    open(os.path.join(out, "notrix-icon-bg.svg"), "w").write(paper_svg())
    open(os.path.join(out, "notrix-icon-mono.svg"), "w").write(mono_svg(scale=.74))
    open(os.path.join(out, "notrix-mark.svg"), "w").write(svg("oxblood", WAXES["oxblood"], paper=False, scale=1.18))
    print("written notrix-icon*.svg, notrix-mark.svg")
