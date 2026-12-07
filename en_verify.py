"""Generate and validate fictional English-language EUR statements."""
import csv
import subprocess
from pathlib import Path
import sys

from reportlab.pdfgen import canvas

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "stress-data"
MONTH = "2026-08"
TITLE = "Account Statement"
ROWS = [
    ("2026-08-03", "Salary Example Works", "1,250.00"),
    ("04-Aug-2026", "Rent Example Court", "-500.00"),
    ("2026-08-05", "Groceries Example Market", "-80.25"),
    ("2026-08-06", "Loan repayment Example", "-180.00"),
    ("2026-08-07", "Own account transfer Savings", "100.00"),
]
TEXT = [TITLE, "Account: 81", f"Period: {MONTH}", "Currency: EUR", "Opening balance: 1,000.00",
        "Booking Date | Description | Amount", *[" | ".join(row) for row in ROWS], "Closing balance: 1,589.75"]

def fixtures():
    DATA.mkdir(exist_ok=True)
    (DATA / "english-account.txt").write_text("\n".join(TEXT) + "\n", encoding="utf-8")
    (DATA / "english-ambiguous.txt").write_text("\n".join(TEXT).replace("04-Aug-2026", "08/04/2026"), encoding="utf-8")
    (DATA / "english-invalid-date.txt").write_text("\n".join(TEXT).replace("04-Aug-2026", "2026-08-32"), encoding="utf-8")
    (DATA / "english-sterling.txt").write_text("\n".join(TEXT).replace("Currency: EUR", "Currency: GBP"), encoding="utf-8")
    (DATA / "english-conflicting-currency.txt").write_text("\n".join(TEXT).replace("Currency: EUR", "Currency: EUR\nCurrency: GBP"), encoding="utf-8")
    (DATA / "english-no-currency.txt").write_text("\n".join(x for x in TEXT if not x.startswith("Currency:")), encoding="utf-8")
    (DATA / "english-net-proof.txt").write_text("Gehaltsabrechnung\nZeitraum: 2026-08\nNetto: 1.250,00 EUR\n", encoding="utf-8")
    doc = canvas.Canvas(str(DATA / "english-account.pdf"), invariant=1)
    for i, line in enumerate(TEXT):
        doc.drawString(40, 790 - 24 * i, line)
    doc.save()
    for product, separator, currency in [("english-account.csv", ",", "EUR"),
                                         ("english-semicolon.csv", ";", "EUR"),
                                         ("english-sterling.csv", ",", "GBP")]:
        with (DATA / product).open("w", newline="", encoding="utf-8") as file:
            csv.writer(file, delimiter=separator).writerows([
                ("Account", "81"), ("Period", MONTH), ("Currency", currency),
                ("Opening Balance", "1,000.00"), ("Closing Balance", "1,589.75"),
                ("Booking Date", "Description", "Amount"), *ROWS,
            ])

def run(*files):
    return subprocess.run([ROOT / "klarbeleg.exe", "--monat", MONTH, "--ohne-ocr", "--", *[DATA / f for f in files]],
                          cwd=ROOT, check=True, capture_output=True, encoding="utf-8",
                          creationflags=subprocess.CREATE_NO_WINDOW).stdout

def test():
    expected = "GEHALT_CENT=125000 MIETE_CENT=50000 LEBEN_CENT=8025 RATEN_CENT=18000 SALDO_CENT=48975"
    for filename in ["english-account.txt", "english-account.pdf", "english-account.csv", "english-semicolon.csv"]:
        report = run(filename, "english-net-proof.txt")
        assert expected in report, report
        assert "ANFANG_CENT=100000 ENDE_CENT=158975 BUCHUNGEN=5 SUMME_CENT=58975 DIFFERENZ_CENT=0" in report, report
        assert "BUCHUNG 2026-08-04 -50000 Cent" in report and "04-Aug-2026" in report, report
        assert "BUCHUNG 2026-08-03 +125000 Cent" in report and "1,250.00" in report, report
        assert report.count("Gehaltsabgleich:") == 1 and "OCR_AUFRUFE=0" in report, report
        assert report.count("\nBUCHUNG ") == 5 and "DATENSTAND=AUSGEWERTET" in report, report
    for filename in ["english-sterling.txt", "english-sterling.csv", "english-conflicting-currency.txt", "english-no-currency.txt"]:
        report = run(filename)
        assert "\nBUCHUNG " not in report and "SALDO_CENT=0" in report and "DATENSTAND=VORLÄUFIG" in report, report
    for filename in ["english-ambiguous.txt", "english-invalid-date.txt"]:
        report = run(filename)
        assert "BUCHUNGEN=4" in report and "DIFFERENZ_CENT=-50000" in report, report
        assert "DATENSTAND=VORLÄUFIG" in report, report
    report = run("english-account.txt", "english-account.pdf")
    assert "\nBUCHUNG " not in report and "DATENSTAND=VORLÄUFIG" in report, report
    print("English EUR: TXT, digital PDF and both CSV delimiters; five exact transactions per input, original evidence, salary match, locale and currency rejection, duplicate protection.")

if __name__ == "__main__":
    fixtures()
    if sys.argv[1:] != ["fixtures"]:
        test()