"""Run the compiled CLI through its public arguments."""
import math
from pathlib import Path
import re
import subprocess
import sys
import time

root = Path(__file__).resolve().parent
exe = root / "klarbeleg.exe"

def invoke(files, extra=()):
    args = [exe, "--monat", "2026-11", *extra, *(Path("fixtures") / f for f in files)]
    start = time.perf_counter()
    result = subprocess.run(args, cwd=root, check=True, capture_output=True,
                            encoding="utf-8", creationflags=subprocess.CREATE_NO_WINDOW)
    return result.stdout, (time.perf_counter() - start) * 1000

def expect(text, *values):
    for value in values:
        assert value in text, (value, text)

pdfs = ["gehalt.pdf", "konto.pdf", "nachtrag.pdf"]
txts = [f.replace(".pdf", ".txt") for f in pdfs]
actual = "GEHALT_CENT=250000 MIETE_CENT=80000 LEBEN_CENT=36150 RATEN_CENT=38000 SALDO_CENT=95850"

def test():
    for files in [txts, pdfs, ["gehalt.txt", "konto.pdf", "nachtrag.txt"]]:
        out, _ = invoke(files)
        expect(out, actual, "OCR_AUFRUFE=0", "Gehaltsabgleich", "Inkasso Musterforderung",
               "Pfaendung Musterakte", "QYX Muster", "Miete Korrektur", "wiederholter belegter Ratentext")
        assert out.count("Lebenshaltung: expliziter Buchungstext") == 3
        assert out.count("Eigenübertrag: explizit bezeichnet, neutral") == 2
        assert "Miete Alt" not in out
    out, _ = invoke(pdfs, ["--pauschale-cent", "45000"])
    expect(out, "LEBEN_CENT=45000 RATEN_CENT=38000 SALDO_CENT=87000", "beobachtetes Ist 36150 Cent")
    out, _ = invoke(["einzeln.txt"])
    expect(out, "GEHALT_CENT=175000 MIETE_CENT=50000 LEBEN_CENT=21000 RATEN_CENT=0 SALDO_CENT=104000",
           "Gehaltsabrechnung fehlt")
    out, _ = invoke(["unklar.txt"])
    expect(out, "Positives Netto prüfen", "STATUS=MANUELL_PRÜFEN")
    out, _ = invoke(["scan.png"])
    expect(out, "OCR_AUFRUFE=1", "MIETE_CENT=40000", "Miete Scan")
    out, _ = invoke(["gemischt.pdf"])
    expect(out, "OCR_AUFRUFE=1", "Seite 2, Zeile", "MIETE_CENT=40000 LEBEN_CENT=5000", "Miete Scan")
    print("CLI-Tests bestanden")

def number(out, name):
    return float(re.search(r"\b" + name + r"=([0-9.]+)", out)[1])

def bench():
    for label, files, expected, runs in [
        ("3 Text-PDF", pdfs, actual, 20),
        ("3 TXT", txts, actual, 20),
        ("TXT + PDF", ["gehalt.txt", "konto.pdf", "nachtrag.txt"], actual, 20),
        ("Bild + Mehrseiten-PDF", ["scan.png", "gemischt.pdf"], "OCR_AUFRUFE=2", 8),
    ]:
        times = []
        for _ in range(runs + 1):
            out, elapsed = invoke(files)
            expect(out, expected)
            times.append([elapsed, *(number(out, key) for key in ("AUSLESE_MS", "OCR_MS", "INTERN_MS"))])
        print(label, "ms, E2E/Auslese/OCR/Intern")
        print("  erste Ausführung", " ".join(f"{v:.2f}" for v in times[0]))
        for percentile in (0.5, 0.95):
            values = [sorted(column)[math.ceil(runs * percentile) - 1] for column in zip(*times[1:])]
            print(f"  p{percentile * 100:.0f} n={runs}", " ".join(f"{v:.2f}" for v in values))

if __name__ == "__main__":
    {"test": test, "bench": bench}[sys.argv[1]]()
