"""Compare public CLI output to a ledger created before PDF rendering."""
from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import re
import statistics
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "stress-data"
LEDGER = json.loads((DATA / "expected.json").read_text(encoding="utf-8"))
MONTHS = ("2026-08", "2026-09", "2026-10")
BOOKING = re.compile(r"^BUCHUNG (\S+) ([+-]\d+) Cent · (.*?) · ([^·]+) · Seite", re.M)
TOTAL = re.compile(r"^KONTO (\d+) (\S+) ANFANG_CENT=(-?\d+) ENDE_CENT=(-?\d+) BUCHUNGEN=(\d+) SUMME_CENT=(-?\d+) DIFFERENZ_CENT=(-?\d+)", re.M)

def invoke(names, months=MONTHS, workers=1, extra=(), hint_timing=False):
    args = [ROOT / "klarbeleg.exe"]
    for month in months:
        args.extend(("--monat", month))
    args.extend(extra)
    args.extend(Path("stress-data") / name for name in names)
    start = time.perf_counter()
    output = subprocess.run(args, cwd=ROOT, check=True, capture_output=True, encoding="utf-8",
                            creationflags=subprocess.CREATE_NO_WINDOW,
                            env=dict(os.environ, KLARBELEG_OCR_WORKERS=str(workers))).stdout
    elapsed = (time.perf_counter() - start) * 1000
    content, timing = output.rsplit("AUSLESE_MS=", 1)
    values = timing.split()
    stats = [elapsed, float(values[0]), float(values[2].split("=")[1])]
    if hint_timing:
        stats.append(float(values[-1].removeprefix("HINWEISE_MS=")))
    return content, stats, int(values[1].split("=")[1])

def expected(name):
    return LEDGER[name.split(".")[0].removesuffix("-scan").removesuffix("-mix").removesuffix("-poor")]

def comparable(label):
    return " ".join(label.casefold().split())

def checks(content, names, exact):
    matched = extra = missing = exact_labels = count = 0
    totals = {(period, account): tuple(map(int, items))
              for account, period, *items in TOTAL.findall(content)}
    for name in names:
        target = expected(name)
        rows = target["rows"]
        wanted = [(f"{target['month']}-{r['day']:02d}", r["cents"], comparable(r["label"])) for r in rows]
        actual = [(date, int(cents), comparable(label)) for date, cents, label, source in BOOKING.findall(content)
                  if Path(source.strip()).name == name]
        counts = Counter((day, cents) for day, cents, _ in wanted)
        found = Counter((day, cents) for day, cents, _ in actual)
        matched += sum((counts & found).values())
        missing += sum((counts - found).values())
        extra += sum((found - counts).values())
        count += len(actual)
        exact_labels += sum((Counter(wanted) & Counter(actual)).values())
        if exact:
            assert wanted == actual, (name, wanted, actual)
            account = "00" if name == "hand.pdf" else name.split("konto")[1][0].zfill(2)
            assert totals[target["month"], account] == (
                target["opening"], target["closing"], len(rows),
                target["closing"] - target["opening"], 0), totals
    return dict(rows=count, date_cents_match=matched, missing=missing, extra=extra, full_match=exact_labels)

def group(mode, accounts, months):
    return [f"{m}-konto{a}{mode}.pdf" for a in range(accounts) for m in months]

def test():
    hand, _, n = invoke(["hand.pdf", "2026-08-pay.txt"], MONTHS[:1], extra=("--pauschale-cent", "55000"))
    assert n == 0
    checks(hand, ["hand.pdf"], True)
    assert "GEHALT_CENT=235000 MIETE_CENT=72000 LEBEN_CENT=55000 RATEN_CENT=18500 SALDO_CENT=89500" in hand
    assert hand.count("PRÜFEN · Betrag oder Zuordnung prüfen (-5000 Cent)") == 2
    assert "Eigenübertrag: explizit bezeichnet, neutral" in hand and hand.count("Gehaltsabgleich") == 1
    holdout, _, _ = invoke(["holdout.pdf"], MONTHS[:1])
    assert "DOKUMENT Unknown" in holdout and holdout.count("UNGEPRÜFTE ZEILE") == 11
    summaries = {}
    for mode in ("", "-scan", "-mix", "-poor"):
        names = group(mode, 1, MONTHS)
        out, _, calls = invoke(names + [f"{m}-pay.txt" for m in MONTHS], workers=2)
        summaries[mode or "text"] = checks(out, names, exact=not mode)
        summaries[mode or "text"]["ocr_calls"] = calls
        if not mode:
            reports = re.split(r"(?m)^Monat (2026-\d\d) ", out)[1:]
            for month, report in zip(reports[::2], reports[1::2], strict=True):
                rows = LEDGER[f"{month}-konto0"]["rows"]
                by_kind = {key: sum(abs(row["cents"]) for row in rows if row["category"] == key)
                           for key in ("income", "rent", "living", "loan")}
                income, rent, living, loan = (by_kind[key] for key in ("income", "rent", "living", "loan"))
                assert f"GEHALT_CENT={income} MIETE_CENT={rent} LEBEN_CENT={living} RATEN_CENT={loan} SALDO_CENT={income-rent-living-loan}" in report
                assert report.count("Gehaltsabgleich") == 1
                assert report.count("Eigenübertrag: explizit bezeichnet, neutral") == sum(row["category"] == "transfer" for row in rows)
                assert report.count("PRÜFEN · Betrag oder Zuordnung prüfen") == sum(row["category"] == "unknown" for row in rows)
        for line in out.splitlines():
            if line.startswith(("KONTO ", "GEHALT_CENT=", "PRÜFEN · Kontoabgleich", "PRÜFEN · stress-data")):
                print(line)
        (DATA / f"check-{mode.strip('-') or 'text'}.txt").write_text(out, encoding="utf-8")
        if mode == "-poor":
            serial, _, serial_calls = invoke(names + [f"{m}-pay.txt" for m in MONTHS], workers=1)
            assert out == serial and calls == serial_calls
            assert summaries[mode]["missing"] > 0 and ("Kontoabgleich offen" in out or "OCR_OHNE_TEXT" in out)
        else:
            assert summaries[mode or "text"]["date_cents_match"] > 0 or (mode == "-scan" and "UNGEPRÜFTE ZEILE" in out)
    print(json.dumps(summaries, indent=2))
    (DATA / "correctness.json").write_text(json.dumps(summaries, indent=2), encoding="utf-8")

def bench():
    results = {}
    cases = [
        ("text-1", "", 1, MONTHS[:1], 8),
        ("text-3", "", 1, MONTHS, 8),
        ("text-12", "", 4, MONTHS, 8),
        ("scan-1", "-scan", 1, MONTHS[:1], 3),
        ("scan-3", "-scan", 1, MONTHS, 3),
        ("mix-12", "-mix", 4, MONTHS, 3),
    ]
    for title, mode, accounts, months, repeats in cases:
        names = group(mode, accounts, months)
        observations = {1: [], 2: []}
        hash_value = None
        for run in range(repeats + 1):
            for workers in ((1, 2) if run % 2 == 0 else (2, 1)):
                if not mode and workers == 2:
                    continue
                content, stats, calls = invoke(names, months, workers)
                digest = hashlib.sha256(content.encode()).hexdigest()
                if hash_value is None:
                    hash_value = digest
                    accuracy = checks(content, names, exact=not mode)
                    wanted_calls = len(names) * (3 if mode == "-scan" else 1) if mode else 0
                    assert calls == wanted_calls
                assert digest == hash_value and calls == wanted_calls, (title, run, workers)
                observations[workers].append(stats)
        timing = {workers: {"first": rows[0],
                            "median": list(map(statistics.median, zip(*rows[1:]))),
                            **({"max": list(map(max, zip(*rows[1:])))} if repeats >= 8 else {})}
                  for workers, rows in observations.items() if rows}
        result = dict(documents=len(names), pages=len(names)*3, bookings=len(names)*63,
                      ocr_calls=wanted_calls, repeat_count=repeats, accuracy=accuracy,
                      timing=timing, output_sha256=hash_value)
        results[title] = result
        print(title, json.dumps(result), flush=True)
        (DATA / "benchmark.json").write_text(json.dumps(results, indent=2), encoding="utf-8")

if __name__ == "__main__":
    {"test": test, "bench": bench}[sys.argv[1]]()
