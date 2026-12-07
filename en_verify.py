"""Fictional English-language statements and end-to-end CLI checks."""
import csv
import subprocess
from pathlib import Path
import sys
from reportlab.pdfgen import canvas

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "stress-data"
MONTH = "2026-08"
ROWS = [
    (3, "Salary Example Works", "1,250.00"),
    (4, "Rent Example Court", "-500.00"),
    (5, "Groceries Example Market", "-80.25"),
    (6, "Loan repayment Example", "-180.00"),
    (7, "Own account transfer Savings", "100.00"),
]
PROFILES = {"EUR": ("english-account", None, "81"),
            "GBP": ("english-gbp", "DD/MM/YYYY", "82"),
            "USD": ("english-usd", "MM/DD/YYYY", "83")}

def fixtures():
    DATA.mkdir(exist_ok=True)
    for code, (name, convention, account) in PROFILES.items():
        def date(day):
            if convention == "DD/MM/YYYY":
                return f"{day:02d}/08/2026"
            if convention == "MM/DD/YYYY":
                return f"08/{day:02d}/2026"
            return "04-Aug-2026" if day == 4 else f"2026-08-{day:02d}"

        rows = [(date(day), label, value) for day, label, value in ROWS]
        text = ["Account Statement", f"Account: {account}", f"Period: {MONTH}", f"Currency: {code}"]
        metadata = [("Account", account), ("Period", MONTH), ("Currency", code)]
        if convention:
            text.append(f"Date format: {convention}")
            metadata.append(("Date Format", convention))
        text += ["Opening balance: 1,000.00", "Booking Date | Description | Amount",
                 *[" | ".join(row) for row in rows], "Closing balance: 1,589.75"]
        (DATA / f"{name}.txt").write_text("\n".join(text) + "\n", encoding="utf-8")
        doc = canvas.Canvas(str(DATA / f"{name}.pdf"), invariant=1)
        for i, line in enumerate(text):
            doc.drawString(40, 790 - 24 * i, line)
        doc.save()
        for suffix, separator in [("", ","), ("-semicolon", ";")]:
            with (DATA / f"{name}{suffix}.csv").open("w", newline="", encoding="utf-8") as file:
                csv.writer(file, delimiter=separator).writerows([
                    *metadata, ("Opening Balance", "1,000.00"), ("Closing Balance", "1,589.75"),
                    ("Booking Date", "Description", "Amount"), *rows,
                ])
        if code == "EUR":
            original = "\n".join(text) + "\n"
            for filename, variant in {
                "english-invalid-date.txt": original.replace("04-Aug-2026", "2026-08-32"),
                "english-ambiguous.txt": original.replace("04-Aug-2026", "08/04/2026"),
                "english-conflicting-currency.txt": original.replace("Currency: EUR", "Currency: EUR\nCurrency: GBP"),
                "english-no-currency.txt": original.replace("Currency: EUR\n", ""),
                "english-unsupported.txt": original.replace("Currency: EUR", "Currency: CAD"),
            }.items():
                (DATA / filename).write_text(variant, encoding="utf-8")
    (DATA / "english-unsupported.csv").write_text("Account,12\nPeriod,2026-08\nCurrency,AUD\n", encoding="utf-8")
    (DATA / "english-net-proof.txt").write_text("Gehaltsabrechnung\nZeitraum: 2026-08\nNetto: 1.250,00 EUR\n", encoding="utf-8")
    (DATA / "german-contradictory-currency.txt").write_text(
        "Gehaltsabrechnung\nZeitraum: 2026-08\nWährung: USD\nNetto: 1.250,00 EUR\n", encoding="utf-8")

def run(*files, flags=(), failure=None):
    process = subprocess.run([ROOT / "klarbeleg.exe", "--monat", MONTH, "--ohne-ocr", *flags, "--", *[DATA / f for f in files]],
                             cwd=ROOT, capture_output=True, encoding="utf-8", creationflags=subprocess.CREATE_NO_WINDOW)
    if failure:
        assert process.returncode == 2 and process.stderr.strip() == failure and not process.stdout, process
    else:
        process.check_returncode()
    return process.stdout

def test():
    expected = "GEHALT_CENT=125000 MIETE_CENT=50000 LEBEN_CENT=8025 RATEN_CENT=18000 SALDO_CENT=48975"
    for code, (name, _, _) in PROFILES.items():
        for suffix in [".txt", ".pdf", ".csv", "-semicolon.csv"]:
            files = [name + suffix] + (["english-net-proof.txt"] if code == "EUR" else [])
            report = run(*files)
            assert f"WAEHRUNG={code}\n" in report and expected in report, report
            assert "ANFANG_CENT=100000 ENDE_CENT=158975 BUCHUNGEN=5 SUMME_CENT=58975 DIFFERENZ_CENT=0" in report, report
            assert "BUCHUNG 2026-08-04 -50000 Cent" in report and "Rent Example Court" in report, report
            assert "BUCHUNG 2026-08-03 +125000 Cent" in report and "1,250.00" in report, report
            assert report.count("\nBUCHUNG ") == 5 and "OCR_AUFRUFE=0" in report, report
            if code == "EUR":
                assert report.count("Gehaltsabgleich:") == 1 and "DATENSTAND=AUSGEWERTET" in report, report
    run("english-gbp.pdf", "english-usd.csv", failure="WAEHRUNGEN_GEMISCHT")
    run("english-usd.pdf", "english-net-proof.txt", failure="WAEHRUNGEN_GEMISCHT")
    run("english-gbp.txt", flags=("--miete-cent","60000"), failure="WAEHRUNG_VORGABEN_PASST_NICHT")
    run("english-usd.txt", flags=("--miete-cent","60000","--waehrung","GBP"), failure="WAEHRUNG_VORGABEN_PASST_NICHT")
    for code in ("GBP", "USD"):
        report = run(f"english-{code.lower()}.txt", flags=("--miete-cent","60000","--waehrung",code))
        assert f"WAEHRUNG={code}\n" in report and "MIETE_CENT=60000" in report and "SALDO_CENT=38975" in report, report
    for filename in ["english-conflicting-currency.txt","english-no-currency.txt","english-unsupported.txt",
                     "english-unsupported.csv","german-contradictory-currency.txt"]:
        run(filename, failure="WAEHRUNG_UNGUELTIG")
    for filename in ["english-ambiguous.txt","english-invalid-date.txt"]:
        report = run(filename)
        assert "BUCHUNGEN=4" in report and "DIFFERENZ_CENT=-50000" in report and "DATENSTAND=VORLÄUFIG" in report, report
    report = run("english-account.txt","english-account.pdf")
    assert "\nBUCHUNG " not in report and "DATENSTAND=VORLÄUFIG" in report, report
    print("EUR/GBP/USD: 12 exact-format comparisons, original evidence, safe date parsing, salary match, duplicates, currency separation and overrides passed.")

if __name__ == "__main__":
    fixtures()
    if sys.argv[1:] != ["fixtures"]:
        test()