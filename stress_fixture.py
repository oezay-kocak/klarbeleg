"""Generate ledgers before rendering any statement. No parser dependencies."""
import json
from pathlib import Path
import random

from PIL import Image, ImageDraw, ImageFilter, ImageFont
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader

ROOT = Path(__file__).resolve().parent / "stress-data"
MONTHS = ("2026-08", "2026-09", "2026-10")
BASE = [
    (1, "Gehalt Musterwerk", 235000, "income"),
    (2, "Eigenuebertrag Sparkonto", 40000, "transfer"),
    (3, "Miete Musterhof", -72000, "rent"),
    (4, "Kreditrate Musterkasse", -18500, "loan"),
    (6, "QXV Terminal", -5000, "unknown"),
    (6, "QXV Terminal", -5000, "unknown"),
    (7, "Lebensmittel Musterladen", -8000, "living"),
]

def ledger(month, opening, dense=True, account=0):
    rng = random.Random(f"{month}/{account}")
    data = BASE.copy()
    if dense:
        for i in range(56):
            day = 8 + i // 3
            label, category = [
                ("Supermarkt Morgen", "living"), ("Baeckerei am Platz", "unknown"),
                ("Lebensmittel Nord", "living"), ("Tankstelle Ufer", "unknown"),
                ("Apotheke Baum", "unknown"), ("Buchhandlung West", "unknown"),
                ("Eigenuebertrag Ruecklage", "transfer"),
            ][i % 7]
            data.append((day, label, -rng.randrange(235, 7545), category))
    rows = [{"day": day, "label": label, "cents": cents, "category": category}
            for day, label, cents, category in data]
    closing = opening + sum(row["cents"] for row in rows)
    return {"month": month, "opening": opening, "closing": closing, "rows": rows}

def money(cents):
    sign = "-" if cents < 0 else "+"
    major, minor = divmod(abs(cents), 100)
    return f"{sign}{major},{minor:02d}"

def page_lines(data, account, page, rows, holdout):
    year, month = data["month"].split("-")
    if holdout:
        return [f"Umsatzjournal Konto {account:02d}", f"Periode {month}/{year}",
                f"Startbestand {money(data['opening'])}"] + [
                    f"{row['day']:02d}/{month} {row['label']} {money(row['cents'])}"
                    for row in rows] + [f"Schlussbestand {money(data['closing'])}"]
    return [
        "MONATSUEBERSICHT GIRO", f"Kontoauszug {data['month']}  Konto {account:02d}",
        f"Blatt {page}", f"Anfangssaldo {money(data['opening'])}",
        "Buchungstag Verwendungszweck EUR",
        *[f"{row['day']:02d}.{month}.{year}  {row['label']}  {money(row['cents'])}" for row in rows],
        f"Endsaldo {money(data['closing'])}",
    ]

def render(path, data, account=0, mode="text", holdout=False):
    pdf = canvas.Canvas(str(path), pagesize=(595, 842), invariant=1)
    rows = data["rows"]
    chunks = [rows[i:i+21] for i in range(0, len(rows), 21)]
    for index, chunk in enumerate(chunks, 1):
        lines = page_lines(data, account, index, chunk, holdout)
        if mode == "text" or (mode in ("mix", "poor") and index != 2):
            text = pdf.beginText(48, 795)
            text.setFont("Courier", 12)
            text.setLeading(21)
            for line in lines:
                text.textLine(line)
            pdf.drawText(text)
        else:
            width, height = 1190, 1684
            pic = Image.new("L", (width, height), 255)
            draw = ImageDraw.Draw(pic)
            font = ImageFont.truetype("consola.ttf", 25)
            for line_no, line in enumerate(lines):
                draw.text((96, 72 + line_no * 42), line, fill=0, font=font)
            if mode == "poor":
                # Low resolution, defocus, skew, low contrast and deterministic sensor speckle.
                rng = random.Random(741)
                pic = pic.resize((238, 337), Image.Resampling.BILINEAR)
                pic = pic.rotate(2.1, expand=False, fillcolor=224)
                pic = pic.filter(ImageFilter.GaussianBlur(0.9)).point(lambda v: 143 + v * 84 // 255)
                pic.putdata([max(0, min(255, v + rng.randrange(-14, 15))) for v in pic.tobytes()])
            pdf.drawImage(ImageReader(pic), 0, 0, 595, 842)
        pdf.showPage()
    pdf.save()

def main():
    ROOT.mkdir(exist_ok=True)
    manifest = {}
    for account in range(4):
        opening = 100000 + account * 30000
        for month in MONTHS:
            data = ledger(month, opening, account=account)
            opening = data["closing"]
            name = f"{month}-konto{account}"
            manifest[name] = data
            render(ROOT / f"{name}.pdf", data, account)
            if account != 0:
                render(ROOT / f"{name}-mix.pdf", data, account, "mix")
            if account == 0:
                for mode in ("scan", "mix", "poor"):
                    render(ROOT / f"{name}-{mode}.pdf", data, account, mode)
                (ROOT / f"{month}-pay.txt").write_text(
                    f"Gehaltsabrechnung\nZeitraum: {month}\nNetto: 2.350,00 EUR\n", encoding="utf-8")
    hand = ledger(MONTHS[0], 100000, dense=False)
    assert hand["closing"] == 266500
    manifest["hand"] = hand
    render(ROOT / "hand.pdf", hand)
    render(ROOT / "holdout.pdf", hand, holdout=True)
    (ROOT / "expected.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")

if __name__ == "__main__":
    main()
