"""Cross-format fixtures and independent assertions for the structured statement."""
import csv
import json
import statistics
import sys

from stress_fixture import money
from stress_fixture import ROOT as DATA, MONTHS
HEADER = ["Buchungstag", "Verwendungszweck", "Betrag", "Empfänger", "Empfänger-ID", "Zahlungsdienstleister"]

ROWS = [
    ("Alpha", 1, "Gehalt Musterwerk", 235042, "Fiktiv Musterwerk GmbH"),
    ("Bravo", 2, "Miete Musterhof", -72000, "Hausgruppe Musterhof GmbH"),
    ("Charlie", 3, "Vorgang Rot", -1000, "Vareno Forderungsservice GmbH"),
    ("Delta", 4, "Vorgang Blau", -2000, "Vareno Businesspark GmbH"),
    ("Echo", 5, "Vorgang Gruen", -5000, "VARENO"),
    ("Foxtrot", 6, "Material A", -1000, "Bastelgruppe Eibe"),
    ("Golf", 7, "Material B", -1000, "Bastelgruppe Eibe"),
    ("Hotel", 8, "Material C", -1000, "Bastelgruppe Eibe"),
]
OPEN = 100000
CLOSE = 252042
MONTH = MONTHS[0]
SUP = "Kontoauszug 2026-08 Konto 27"

def date(day):
    return f"{day:02d}.08.2026"

def lines(rows, alternate=False):
    values = ["MONATSUEBERSICHT GIRO", "BUCHUNGSDETAILS", SUP, "Anfangssaldo +1000,00"]
    for key, day, purpose, cents, recipient in rows:
        values.append(f"Posten {key} {date(day)} {purpose} {money(cents)}")
        if key == "Charlie" and alternate:
            values.append("Empfaenger Delta Vareno Forderungsservice GmbH")
        else:
            values.append(f"Empfaenger {key} {recipient}")
    return [*values, f"Endsaldo {money(CLOSE)}"]

def fixtures():
    DATA.mkdir(exist_ok=True)
    from PIL import Image, ImageDraw, ImageFont
    from reportlab.lib.utils import ImageReader
    from reportlab.pdfgen import canvas
    rows = lines(ROWS)
    assert OPEN + sum(row[3] for row in ROWS) == CLOSE
    (DATA / "format-expected.json").write_text(json.dumps({
        "opening": OPEN, "closing": CLOSE, "rows": ROWS, "reference": "Charlie",
        "short_open": "Echo", "series": ["Foxtrot", "Golf", "Hotel"],
        "salary_cents": 235042, "rent_cents": 72000,
    }, indent=2), encoding="utf-8")
    for filename, values in [("format-digital.pdf", rows), ("format-abweichend.pdf", lines(ROWS, True))]:
        pdf = canvas.Canvas(str(DATA / filename), invariant=1, pagesize=(595, 842))
        pdf.setFont("Helvetica", 13)
        for index, text in enumerate(values):
            pdf.drawString(42, 790 - 27 * index, text)
        pdf.save()

    payroll = canvas.Canvas(str(DATA / "format-lohn.pdf"), invariant=1, pagesize=(595, 842))
    for index, text in enumerate(("Gehaltsabrechnung", "Zeitraum: 2026-08", "Netto: 2.350,42 EUR")):
        payroll.drawString(42, 790 - 27 * index, text)
    payroll.save()

    raster = Image.new("RGB", (1785, 2526), "white")
    draw = ImageDraw.Draw(raster)
    font = ImageFont.truetype("arial.ttf", 39)
    for index, text in enumerate(rows):
        draw.text((126, 128 + 81 * index), text, font=font, fill="black")
    raster.save(DATA / "format-bild.png")
    pdf = canvas.Canvas(str(DATA / "format-scan.pdf"), invariant=1, pagesize=(595, 842))
    pdf.drawImage(ImageReader(raster), 0, 0, 595, 842)
    pdf.save()
    with (DATA / "format-digital.csv").open("w", encoding="utf-8-sig", newline="") as file:
        writer = csv.writer(file, delimiter=";")
        writer.writerows([("Konto", "27"), ("Zeitraum", MONTH), ("Anfangssaldo", money(OPEN)),
                           ("Endsaldo", money(CLOSE)), HEADER])
        for _, day, purpose, cents, recipient in ROWS:
            writer.writerow((date(day), purpose, money(cents), recipient, "", ""))

def check(output, expected, filename):
    assert f"ANFANG_CENT={expected['opening']} ENDE_CENT={expected['closing']} BUCHUNGEN=8 " in output
    assert "DIFFERENZ_CENT=0" in output and "GEHALT_CENT=235042 MIETE_CENT=72000" in output
    assert output.count("BUCHUNG ") == 8
    for _, day, purpose, cents, _ in expected["rows"]:
        prefix = f"BUCHUNG {MONTH}-{day:02d} {cents:+} Cent · "
        assert prefix in output
        if filename != "format-scan.pdf":
            assert prefix + purpose in output
    exact_texts = sum(f"BUCHUNG {MONTH}-{day:02d} {cents:+} Cent · {purpose}" in output
                     for _, day, purpose, cents, _ in expected["rows"])
    references = [line for line in output.splitlines() if line.startswith("EMPFAENGER_REFERENZ ·")]
    assert len(references) == 1 and "Vareno Forderungsservice GmbH" in references[0]
    assert "Businesspark" not in references[0] and filename in references[0]
    assert "EMPFAENGER_ZUORDNUNG_OFFEN · keine eindeutige Empfängeridentität · VARENO" in output
    series = [line for line in output.splitlines() if line.startswith("KLEINBETRAGSERIE ·")]
    assert len(series) == 1 and "3 Abbuchungen" in series[0] and "-1000, -1000, -1000" in series[0]
    if not filename.endswith(".csv"):
        assert "Seite 1" in references[0] and "Empfaenger Charlie" in references[0]
        assert all(f"Empfaenger {tag}" in series[0] for tag in expected["series"])
    return exact_texts

def trial(name):
    from stress_verify import invoke
    extra = ("--ohne-ocr",) if name in ("format-digital.csv", "format-abweichend.pdf") else ()
    return invoke([name], MONTHS[:1], extra=extra)

def test():
    from stress_verify import invoke
    expected = json.loads((DATA / "format-expected.json").read_text(encoding="utf-8"))
    for name, wanted_calls in (("format-digital.csv", 0), ("format-digital.pdf", 0),
                               ("format-bild.png", 1), ("format-scan.pdf", 1)):
        output, _, calls = trial(name)
        (DATA / f"pruefung-{name}.txt").write_text(output, encoding="utf-8")
        assert calls == wanted_calls, (name, calls)
        print(name, 'exakte Verwendungszwecke', check(output, expected, name), '/ 8')
    output, _, calls = trial("format-abweichend.pdf")
    assert calls == 0 and output.count("BUCHUNG ") == 8
    assert "Empfängerzuordnung offen" in output and not "EMPFAENGER_REFERENZ ·" in output
    assert "KLEINBETRAGSERIE ·" in output and "DATENSTAND=VORLÄUFIG" in output
    for names in (["format-digital.pdf", "format-digital.csv"], ["format-digital.pdf", "format-bild.png"]):
        output, _, _ = invoke(names, MONTHS[:1])
        assert "ÜBERLAPPENDER_KONTOIMPORT" in output and "BUCHUNG " not in output
    print("Formatvergleich bestanden: 8 Buchungen, 1 Referenz, 1 offene Kurzform und 1 Serie je Format")

def bench():
    expected = json.loads((DATA / "format-expected.json").read_text(encoding="utf-8"))
    results = {}
    for name in ("format-digital.csv", "format-digital.pdf", "format-bild.png", "format-scan.pdf"):
        times = []
        for _ in range(9):
            output, stats, calls = trial(name)
            exact_texts = check(output, expected, name)
            times.append(stats)
        results[name] = {"ocr": calls, "verwendungszweck_exakt": exact_texts, "erst_ms": times[0], "median_ms": list(map(statistics.median, zip(*times[1:]))),
                         "samples_ms": times}
    (DATA / "format-benchmark.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
    print(json.dumps({name: {key: value for key, value in data.items() if key != "samples_ms"}
                      for name, data in results.items()}))

if __name__ == "__main__":
    {"fixtures": fixtures, "test": test, "bench": bench}[sys.argv[1]]()
