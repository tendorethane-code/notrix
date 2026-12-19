"""Makes the test PDFs in test/fixtures (made-up content). Needs reportlab + pypdf.
Run: python3 scripts/make_fixtures.py"""
import io, os
from reportlab.lib.pagesizes import A4, landscape
from reportlab.pdfgen import canvas
from pypdf import PdfReader, PdfWriter

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "test", "fixtures")
os.makedirs(OUT, exist_ok=True)

LOREM = ("Pagi itu hujan turun pelan di atas genteng. Orang-orang berangkat kerja dengan payung "
         "warna-warni, motor berjejer di lampu merah, dan tukang bubur sudah buka sejak subuh. ")

def book(path, pages=40):
    c = canvas.Canvas(path, pagesize=A4)
    c.setTitle("Buku Contoh Baca")
    c.setAuthor("Tim Baca")
    w, h = A4
    for i in range(1, pages + 1):
        if i == 30:
            c.setPageSize(landscape(A4))
        elif i == 31:
            c.setPageSize(A4)
        pw, ph = c._pagesize
        chap = (i - 1) // 10 + 1
        c.bookmarkPage(f"p{i}")
        if (i - 1) % 10 == 0:
            c.addOutlineEntry(f"Bab {chap}: Bagian {chap}", f"p{i}", level=0)
        if (i - 1) % 10 == 4:
            c.addOutlineEntry(f"Subbab {chap}.1", f"p{i}", level=1)
        c.setFont("Helvetica-Bold", 22)
        c.drawString(60, ph - 80, f"Bab {chap} - Halaman {i}")
        c.setFont("Helvetica", 12)
        y = ph - 120
        text = LOREM * 6
        if i in (7, 23, 38):
            text = "Di halaman ini ada kata kelapa muda. " + text
        line = ""
        for word in text.split():
            if c.stringWidth(line + word, "Helvetica", 12) > pw - 120:
                c.drawString(60, y, line)
                y -= 17
                line = ""
            line += word + " "
        c.drawString(60, y, line)
        if i == 2:
            c.drawString(60, 120, "Tautan ke halaman 20 (dalam dokumen)")
            c.linkAbsolute("ke20", "p20", (55, 110, 330, 135))
            c.drawString(60, 90, "Tautan luar: https://example.com/baca")
            c.linkURL("https://example.com/baca", (55, 82, 330, 102), relative=0)
        c.setFont("Helvetica", 9)
        c.drawCentredString(pw / 2, 30, str(i))
        c.showPage()
    c.save()

def mixed(path):
    """Closer to real-world files: embedded TrueType font (subset), JPEG + PNG images, vector art,
    a form field and a link. Exercises far more of PDF.js's worker than plain Helvetica text."""
    import random
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.lib.utils import ImageReader
    from PIL import Image
    font = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
    pdfmetrics.registerFont(TTFont("DejaVu", font))
    rnd = random.Random(7)
    img = Image.new("RGB", (320, 200))
    px = img.load()
    for x in range(320):
        for y in range(200):
            px[x, y] = (x * 255 // 320, y * 255 // 200, (x * y + rnd.randint(0, 40)) % 256)
    jpg = io.BytesIO(); img.save(jpg, "JPEG", quality=80); jpg.seek(0)
    png = io.BytesIO(); img.convert("RGBA").save(png, "PNG"); png.seek(0)
    c = canvas.Canvas(path, pagesize=A4)
    c.setTitle("Campuran")
    w, h = A4
    for i in range(1, 4):
        c.setFont("DejaVu", 20)
        c.drawString(50, h - 70, f"Halaman campur {i}: ĀÉÎõü — “kutip” • €")
        c.setFont("DejaVu", 11)
        c.drawString(50, h - 95, "Font tertanam (DejaVu Sans), gambar JPEG + PNG, vektor, formulir.")
        c.drawImage(ImageReader(jpg), 50, h - 330, width=240, height=150)
        c.drawImage(ImageReader(png), 310, h - 330, width=240, height=150, mask="auto")
        c.setStrokeColorRGB(0.7, 0.3, 0.1); c.setFillColorRGB(0.95, 0.85, 0.7); c.setLineWidth(3)
        c.roundRect(50, h - 470, 240, 110, 18, stroke=1, fill=1)
        c.setFillColorRGB(0.1, 0.4, 0.7); c.circle(420, h - 415, 55, stroke=0, fill=1)
        p = c.beginPath(); p.moveTo(50, h - 520)
        for k in range(1, 50):
            p.lineTo(50 + k * 10, h - 520 + (25 if k % 2 else -25))
        c.setStrokeColorRGB(0, 0, 0); c.setLineWidth(1.2); c.drawPath(p)
        c.setFillColorRGB(0, 0, 0)
        if i == 1:
            c.acroForm.textfield(name="nama", tooltip="Nama", x=50, y=h - 620, width=250, height=24, value="Budi")
            c.drawString(50, h - 660, "https://example.com/campur")
            c.linkURL("https://example.com/campur", (45, h - 665, 260, h - 645), relative=0)
        c.showPage()
    c.save()

def locked(src, path, pw="rahasia"):
    r = PdfReader(src)
    wtr = PdfWriter()
    for p in r.pages[:3]:
        wtr.add_page(p)
    wtr.encrypt(pw, algorithm="AES-128")
    with open(path, "wb") as f:
        wtr.write(f)

if __name__ == "__main__":
    b = os.path.join(OUT, "buku.pdf")
    book(b)
    # Big enough (> 128 KB) that PDF.js uses Range requests: exercises the shell's partial responses.
    book(os.path.join(OUT, "tebal.pdf"), pages=400)
    locked(b, os.path.join(OUT, "kunci.pdf"))
    mixed(os.path.join(OUT, "campur.pdf"))
    with open(os.path.join(OUT, "rusak.pdf"), "wb") as f:
        f.write(b"%PDF-1.4\nini bukan pdf beneran\n" + bytes(range(256)) * 4)
    for n in sorted(os.listdir(OUT)):
        print(n, os.path.getsize(os.path.join(OUT, n)))
