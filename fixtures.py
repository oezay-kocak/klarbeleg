"""Generate fictional, deterministic fixtures below the project root."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader

root = Path(__file__).resolve().parent / "fixtures"
root.mkdir(exist_ok=True)
pay = ["Gehaltsabrechnung", "Zeitraum: 2026-11", "Netto: 2.500,00 EUR"]
bank = [
    "Kontoauszug", "2026-11-02 Gehalt Musterbetrieb | +2.500,00",
    "2026-11-03 Miete Musterhaus | -800,00",
    "2026-11-05 Supermarkt Muster | -120,50",
    "2026-11-06 Supermarkt Muster | -120,50",
    "2026-11-06 Supermarkt Muster | -120,50",
    "2026-11-08 Kreditrate Musterbank | -190,00",
    "2026-11-10 Eigenuebertrag Sparkonto | -900,00",
    "2026-11-10 Eigenuebertrag Girokonto | +900,00",
]
more = [
    "Kontoauszug", "2026-11-12 Kreditrate Musterbank | -190,00",
    "2026-11-13 Inkasso Musterforderung | -42,00",
    "2026-11-14 Pfaendung Musterakte | -33,00",
    "2026-11-15 QYX Muster | -100,00",
    "2026-11-16 Miete Korrektur | +10,00",
    "2026-10-31 Miete Alt | -800,00",
]
other = [
    "Kontoauszug", "2026-11-01 Gehalt Beispiel | +1.750,00",
    "2026-11-02 Miete Beispiel | -500,00",
    "2026-11-03 Lebensmittel Beispiel | -210,00",
]
scan = ["Kontoauszug", "2026-11-03 Miete Scan | -400,00"]

def pdf(name, lines, raster=None):
    out = canvas.Canvas(str(root / name), invariant=1)
    text = out.beginText(40, 790)
    text.setFont("Helvetica", 13)
    for line in lines:
        text.textLine(line)
    out.drawText(text)
    out.showPage()
    if raster is not None:
        out.drawImage(ImageReader(raster), 30, 550, width=535, height=190)
    out.save()

for name, lines in (("gehalt", pay), ("konto", bank), ("nachtrag", more), ("einzeln", other)):
    (root / (name + ".txt")).write_text("\n".join(lines) + "\n", encoding="utf-8")
    pdf(name + ".pdf", lines)

image = Image.new("RGB", (1600, 568), "white")
draw = ImageDraw.Draw(image)
font = ImageFont.truetype("arial.ttf", 54)
for index, line in enumerate(scan):
    draw.text((60, 70 + index * 100), line, fill="black", font=font)
image.save(root / "scan.png")
pdf("gemischt.pdf", ["Kontoauszug", "2026-11-04 Lebensmittel Beispiel | -50,00"], image)
(root / "unklar.txt").write_text("Gehaltsabrechnung\nZeitraum: 2026-11\nNetto: unbekannt\n", encoding="utf-8")
