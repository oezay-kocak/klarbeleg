"""Synthetic CSV generation, release CLI checks and a matched PDF benchmark."""
import csv
import json
from pathlib import Path
import re
import statistics
import sys

from stress_fixture import money
from stress_verify import DATA, LEDGER, MONTHS, TOTAL, group, invoke

BOOKING = re.compile(r"^BUCHUNG (\S+) ([+-]\d+) Cent · (.*?) · ([^·]+) · (?:Seite \d+, )?Zeile (\d+) · (.*)$", re.M)
HOUSEHOLD = re.compile(r"^GEHALT_CENT=(\d+) MIETE_CENT=(\d+) LEBEN_CENT=(\d+) RATEN_CENT=(\d+) SALDO_CENT=(-?\d+)", re.M)
CSV = group("", 1, MONTHS)
CSV = [name.replace(".pdf", ".csv") for name in CSV]
PDF = group("", 1, MONTHS)
PAY = [f"{month}-pay.pdf" for month in MONTHS]

def export(path, ledger, account="00"):
    with path.open("w", encoding="utf-8-sig", newline="") as file:
        rows = csv.writer(file, delimiter=";")
        rows.writerows([("Konto", account), ("Zeitraum", ledger["month"]),
                         ("Anfangssaldo", money(ledger["opening"])),
                         ("Endsaldo", money(ledger["closing"])),
                         ("Buchungstag", "Verwendungszweck", "Betrag")])
        year, month = ledger["month"].split("-")
        for row in ledger["rows"]:
            rows.writerow((f"{row['day']:02d}.{month}.{year}", row["label"], money(row["cents"])))

def fixtures():
    from reportlab.pdfgen import canvas
    for csv_name, pay_name, month in zip(CSV, PAY, MONTHS, strict=True):
        export(DATA / csv_name, LEDGER[f"{month}-konto0"])
        doc = canvas.Canvas(str(DATA / pay_name), invariant=1)
        for pos, line in enumerate((DATA / pay_name.replace(".pdf", ".txt")).read_text(encoding="utf-8").splitlines()):
            doc.drawString(48, 790 - 22 * pos, line)
        doc.save()
    export(DATA / "hand.csv", LEDGER["hand"])
    export(DATA / "konto1.csv", LEDGER["2026-08-konto1"], account="01")
    header = "Konto;00\nZeitraum;2026-08\n"
    columns = "Buchungstag;Verwendungszweck;Betrag\n"
    cases = {
        "quote": header + "Anfangssaldo;0,00\nEndsaldo;-12,35\n" + columns
                 + '03.08.2026;"Lebensmittel; ""Hof""\nZweite Zeile";-12,35\n04.08.2026;Eigenuebertrag;0,00',
        "missing": header + "Anfangssaldo;1000,00\n" + columns + "03.08.2026;Miete; -720,00\n",
        "invalid": header + "Anfangssaldo;1000,00\nEndsaldo;280,00\n" + columns
                   + "31.08.2026;Miete;1,234\n31.09.2026;Miete;-25,00\n03.08.2026;Miete;-720,00\n"
                   + "03.08.2026;Miete;EUR -50,00\n03.08.2026 Zusatz;Miete;-50,00\n",
        "bad-quote": header + columns + '03.08.2026;"unvollständig;-720,00\n04.08.2026;Miete;-550,00\n',
        "bad-columns": header + "Buchungstag;Betrag;Betrag\n03.08.2026;100,00;-100,00\n",
        "bad-saldo": header + "Anfangssaldo;SOLL\nEndsaldo;280,00\n" + columns + "03.08.2026;Miete;-720,00\n",
        "difference": header + "Anfangssaldo;1000,00\nEndsaldo;280,01\n" + columns + "03.08.2026;Miete;-720,00\n",
    }
    for name, data in cases.items():
        (DATA / f"csv-{name}.csv").write_text(data, encoding="utf-8", newline="")
    (DATA / "csv-broken.pdf").write_bytes(b"%PDF-1.7\n")
    (DATA / "csv-invalid-utf8.csv").write_bytes(b"Konto;00\n\xff\n")

def verify(content, names):
    parsed = BOOKING.findall(content)
    totals = TOTAL.findall(content)
    assert len(parsed) == 189
    assert content.count("Gehaltsabgleich") == 3
    assert content.count("PRÜFEN · Betrag oder Zuordnung prüfen (-5000 Cent)") == 6
    expected_totals = []
    expected_household = []
    for month, name in zip(MONTHS, names, strict=True):
        data = LEDGER[f"{month}-konto0"]
        rows = data["rows"]
        actual = [(date, int(cents), label) for date, cents, label, source, _, _ in parsed
                  if Path(source.strip()).name == name]
        assert actual == [(f"{month}-{row['day']:02d}", row["cents"], row["label"]) for row in rows], name
        if name.endswith(".csv"):
            assert [int(line) for _, _, _, source, line, _ in parsed if Path(source.strip()).name == name] == list(range(6, 69))
        nets = [sum(abs(row["cents"]) for row in rows if row["category"] == category)
                for category in ("income", "rent", "living", "loan")]
        expected_household.append(tuple(nets + [nets[0] - sum(nets[1:])]))
        expected_totals.append(("00", month, str(data["opening"]), str(data["closing"]),
                                str(len(rows)), str(sum(row["cents"] for row in rows)), "0"))
    assert totals == expected_totals, totals
    assert [tuple(map(int, match)) for match in HOUSEHOLD.findall(content)] == expected_household

def run(names, months=MONTHS):
    out, stats, calls = invoke(names, months, extra=("--ohne-ocr",))
    assert calls == 0
    return out, stats

def test():
    for group_names in (CSV, PDF):
        content, _ = run(group_names + PAY)
        verify(content, group_names)
    mixed = [CSV[0], PDF[1], CSV[2]]
    verify(run(mixed + PAY)[0], mixed)
    solo, _ = run(["hand.csv", PAY[0]], MONTHS[:1])
    assert len(BOOKING.findall(solo)) == 7
    assert "ENDE_CENT=266500" in solo and "Gehaltsabgleich" in solo

    for files in ([CSV[0], PDF[0]], [PDF[0], CSV[0]], [CSV[0], CSV[0]]):
        out, _ = run(files + [PAY[0]], MONTHS[:1])
        assert "ÜBERLAPPENDER_KONTOIMPORT" in out and "DATENSTAND=VORLÄUFIG" in out
        assert not BOOKING.search(out), files
    distinct, _ = run([CSV[0], "konto1.csv"], MONTHS[:1])
    assert len(BOOKING.findall(distinct)) == 126 and "ÜBERLAPPENDER_KONTOIMPORT" not in distinct
    different_format, _ = run([CSV[0], "2026-08-konto1.pdf"], MONTHS[:1])
    assert len(BOOKING.findall(different_format)) == 126 and "ÜBERLAPPENDER_KONTOIMPORT" not in different_format
    broken, _ = run([CSV[0], "csv-broken.pdf"], MONTHS[:1])
    assert len(BOOKING.findall(broken)) == 63 and "csv-broken.pdf" in broken
    assert "PDF_AUSLESE_" in broken and "DATENSTAND=VORLÄUFIG" in broken
    skipped, _ = run([CSV[0], "2026-08-konto0-poor.pdf"], MONTHS[:1])
    assert "ÜBERLAPPENDER_KONTOIMPORT" in skipped and not BOOKING.search(skipped)
    assert "Seite 2 · PDF_TEXT_UNBRAUCHBAR_OCR_DEAKTIVIERT" in skipped
    quote, _ = run(["csv-quote.csv"], MONTHS[:1])
    records = BOOKING.findall(quote)
    assert [(date, cents, label, line) for date, cents, label, _, line, _ in records] == [
        ("2026-08-03", "-1235", 'Lebensmittel; "Hof" Zweite Zeile', "6"),
        ("2026-08-04", "+0", "Eigenuebertrag", "8"),
    ], records
    assert r'""Hof""\nZweite Zeile' in quote
    for case, marker, count in [
        ("missing", "Anfangs- oder Endsaldo nicht eindeutig", 1),
        ("invalid", "CSV_DATUM_ODER_BETRAG_UNGÜLTIG", 1),
        ("bad-saldo", "Saldo fehlt", 1),
        ("difference", "Kontoabgleich offen: +1 Cent", 1),
        ("bad-quote", "CSV_QUOTING_UNGÜLTIG", 0),
        ("bad-columns", "CSV_SPALTEN_UNBEKANNT_ODER_MEHRDEUTIG", 0),
        ("invalid-utf8", "CSV_UTF8_LESEN", 0),
    ]:
        output, _ = run([f"csv-{case}.csv"], MONTHS[:1])
        assert marker in output and "DATENSTAND=VORLÄUFIG" in output, (case, output)
        assert len(BOOKING.findall(output)) == count, output
        if case == "missing":
            assert "ANFANG_CENT=100000" in output and "ENDE_CENT=" not in output
        if case == "invalid":
            assert output.count(marker) == 4 and "Zeile 6" in output
    print("CSV-, PDF- und gemischte Sollprüfungen bestanden (189 Buchungen pro Variante)")

def bench():
    runs = {"CSV": [], "PDF": []}
    for i in range(17):
        comparisons = [("CSV", CSV), ("PDF", PDF)]
        for mode, names in comparisons if i % 2 == 0 else reversed(comparisons):
            content, stats = run(names + [f"{m}-pay.txt" for m in MONTHS])
            verify(content, names)
            runs[mode].append(stats)
    results = {
        "documents_per_input": 6, "bank_documents": 3, "payroll_txt_documents": 3,
        "pdf_pages": 9, "months": 3, "bookings": 189, "ocr_calls": 0, "repetitions": 16,
        "columns": ["end_to_end_ms", "extraction_ms", "ocr_ms"],
        "results": {
            mode: {"first_ms": times[0], "median_ms": [statistics.median(col) for col in zip(*times[1:])],
                   "samples_ms": times}
            for mode, times in runs.items()
        },
    }
    (DATA / "csv-benchmark.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
    for mode, values in results["results"].items():
        print(mode, "first/median ms", [round(x, 3) for x in values["first_ms"]],
              [round(x, 3) for x in values["median_ms"]])

if __name__ == "__main__":
    {"fixtures": fixtures, "test": test, "bench": bench}[sys.argv[1]]()
