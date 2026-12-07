"""Synthetic, pre-labelled cases and paired release timing for recipient hints."""
import csv
import json
import statistics
import sys

from stress_fixture import money
from stress_verify import DATA, LEDGER, MONTHS, invoke

HEADER = ["Buchungstag", "Verwendungszweck", "Betrag", "Empfänger", "Empfänger-ID", "Zahlungsdienstleister"]
A = "Virello Quarz Kontor"
B = "Virello Quarz Dienste"
PROVIDER = "Sammelpfad Demo Zahlung"
EXTRA = ("--ohne-ocr",)
OFF = (*EXTRA, "--ohne-empfaengerhinweise")
KINDS = ("EMPFAENGER_REFERENZ ·", "KLEINBETRAGSERIE ·", "EMPFAENGER_REFERENZ_OFFEN ·")

def tx(day, name, cents=-1000, identity="", provider="", purpose="Vorgang Eichenbogen"):
    return (day, purpose, cents, name, identity, provider)

# Labels are specified separately from the production reference matcher and series algorithm.
# Expected counts: alias/ID match, neutral series, explicit collision.
CASES = {
    "alias": ([tx(1, A)], (1, 0, 0), False),
    "alias-normalized": ([tx(1, "  virello   QUARZ Dienste  ")], (1, 0, 0), False),
    "id": ([tx(1, "Alternative Anzeige", identity="KB-FIKT-02")], (1, 0, 0), False),
    "similar": ([tx(1, "Virello Quarz Kontorladen")], (0, 0, 0), False),
    "text-mention": ([tx(1, "Friedliche Laube", purpose=f"Rechnung für {A}")], (0, 0, 0), False),
    "missing": ([tx(day, "", purpose=A) for day in (1, 2, 3)], (0, 0, 0), False),
    "provider-only": ([tx(day, PROVIDER, -2000) for day in (1, 2, 3)], (0, 0, 0), False),
    "provider-only-field": ([tx(day, "", provider=PROVIDER) for day in (1, 2, 3)], (0, 0, 0), False),
    "provider-not-listed": ([tx(day, "Fiktiver Dienst West", provider="Fiktiver Dienst West")
                             for day in (1, 2, 3)], (0, 0, 0), False),
    "provider-mixed-shops": ([tx(day, name, provider=PROVIDER) for day, name in
                              zip((1, 2, 3), ("Blaue Tasse", "Gelbe Tasse", "Gruene Tasse"))], (0, 0, 0), False),
    "collision-reference": ([tx(1, "Kollision Rubin Kontor")], (0, 0, 1), False),
    "collision-observed": ([tx(1, A), tx(2, A, identity="KB-FIKT-01"), tx(3, A, identity="UNBEKANNT")],
                           (0, 0, 3), False),
    "wrong-id": ([tx(1, B, identity="KB-FIKT-02")], (0, 0, 1), False),
    "credit": ([tx(1, A, cents=1000)], (0, 0, 0), False),
    "qualifier": ([tx(day, "Ltd.", purpose="Land Nimmerland") for day in (1, 2, 3)], (0, 0, 0), False),
    "subscription": ([tx(day, "Abo Wolkengarten", purpose="Regelmäßiges Abo") for day in (1, 15, 29)], (0, 0, 0), False),
    "spread": ([tx(day, "Berg Laterne") for day in (1, 3, 9)], (0, 0, 0), False),
    "two": ([tx(day, "Berg Laterne") for day in (1, 3)], (0, 0, 0), False),
    "other-amounts": ([tx(day, "Berg Laterne", -750) for day in (1, 2, 3)], (0, 0, 0), False),
    "known-category": ([tx(day, "Feld Apfel", purpose="Lebensmittel Apfel") for day in (1, 2, 3)], (0, 0, 0), False),
    "short-series": ([tx(8, "Wolken Anker", -5000), tx(1, "Wolken Anker", -1000),
                      tx(2, "Wolken Anker", -2000)], (0, 1, 0), False),
    "equal-series": ([tx(3, "Feld Laterne"), tx(3, "Feld Laterne"), tx(3, "Feld Laterne")], (0, 1, 0), False),
    "benign-series": ([tx(day, "Bastelgruppe Eibe", purpose="Beiträge Bastelmaterial") for day in (1, 4, 5)], (0, 1, 0), True),
    "resolved-provider": ([tx(2, "Werkstatt Bucht", -5000, "WERK-01", PROVIDER),
                           tx(3, "Werkstatt Bucht Online", -2000, "WERK-01", PROVIDER),
                           tx(4, "Werkstatt Bucht", -1000, "WERK-01", PROVIDER)], (0, 1, 0), True),
    "alias-repeated": ([tx(day, A) for day in (1, 2, 3)], (3, 0, 0), False),
}

def write_csv(name, month, rows, opening):
    year, number = month.split("-")
    with (DATA / name).open("w", encoding="utf-8-sig", newline="") as file:
        writer = csv.writer(file, delimiter=";")
        writer.writerows([("Konto", "00"), ("Zeitraum", month),
                           ("Anfangssaldo", money(opening)),
                           ("Endsaldo", money(opening + sum(row[2] for row in rows))), HEADER])
        for day, purpose, cents, recipient, identity, provider in rows:
            writer.writerow((f"{day:02d}.{number}.{year}", purpose, money(cents), recipient, identity, provider))

def fixtures():
    labels = {}
    for name, (rows, expected, benign) in CASES.items():
        write_csv(f"empfaenger-{name}.csv", MONTHS[0], rows, 100000)
        labels[name] = {"rows": len(rows), "expected_counts": expected, "benign_series": benign}
    (DATA / "empfaenger-soll.json").write_text(json.dumps(labels, indent=2), encoding="utf-8")
    for month in MONTHS:
        source = LEDGER[f"{month}-konto0"]
        rows = [tx(row["day"], f'Kontofeld {index % 11}', row["cents"], purpose=row["label"])
                for index, row in enumerate(source["rows"])]
        rows[3] = tx(rows[3][0], A, rows[3][2], purpose=rows[3][1])
        rows[4:7] = [tx(day, "Wolken Eiche", -1000) for day in (6, 6, 7)]
        write_csv(f"empfaenger-last-{month}.csv", month, rows, source["opening"])

def filtered(content):
    return "\n".join(line for line in content.splitlines() if not line.startswith((*KINDS, "EMPFAENGER_ZUORDNUNG_OFFEN ·")))

def test():
    expected = json.loads((DATA / "empfaenger-soll.json").read_text(encoding="utf-8"))
    scores = {"referenz": [0, 0, 0, 0, 0], "serie": [0, 0, 0, 0, 0]}
    benign = 0
    for name, definition in expected.items():
        filename = f"empfaenger-{name}.csv"
        out, _, calls = invoke([filename], MONTHS[:1], extra=EXTRA)
        without, _, _ = invoke([filename], MONTHS[:1], extra=OFF)
        actual = tuple(sum(line.startswith(kind) for line in out.splitlines()) for kind in KINDS)
        wanted = definition["expected_counts"]
        assert calls == 0 and filtered(out) == filtered(without), name
        assert out.count("BUCHUNG ") == definition["rows"], name
        for score, index in zip(scores.values(), (0, 1), strict=True):
            score[0] += bool(wanted[index])
            score[1] += not wanted[index]
            score[2] += bool(wanted[index] and actual[index])
            score[3] += bool(not wanted[index] and actual[index])
            score[4] += bool(wanted[index] and not actual[index])
        benign += bool(definition["benign_series"] and actual[1])
        assert list(actual) == wanted, (name, actual, wanted, out)
        if name == "short-series":
            line = next(l for l in out.splitlines() if l.startswith(KINDS[1]))
            assert "3 Abbuchungen" in line and "2026-08-01 bis 2026-08-08 (7 Tage)" in line
            assert "-1000, -2000, -5000" in line
            assert all(f"{filename} · Zeile {n}" in line for n in (6, 7, 8))
        if name == "equal-series":
            assert "-1000, -1000, -1000" in out and "(0 Tage)" in out
    for name in ("alias", "equal-series"):
        filename = f"empfaenger-{name}.csv"
        out, _, _ = invoke([filename, "hand.pdf"], MONTHS[:1], extra=EXTRA)
        assert "ÜBERLAPPENDER_KONTOIMPORT" in out and not any(
            line.startswith(KINDS) for line in out.splitlines())
    result = {"cases": len(expected), "fields": ["positive", "negative", "hit", "false_hint", "missed"],
              **scores, "benign_series_hints": benign}
    (DATA / "empfaenger-test.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(json.dumps(result))

def bench():
    files = [f"empfaenger-last-{month}.csv" for month in MONTHS]
    rows = []
    for index in range(41):
        pair = {}
        for tag, opts in (("an", EXTRA), ("aus", OFF))[::(-1 if index % 2 else 1)]:
            content, stat, calls = invoke(files, extra=opts, hint_timing=True)
            assert calls == 0 and content.count("BUCHUNG ") == 189
            pair[tag] = (content, stat[0], stat[-1])
        assert filtered(pair["an"][0]) == filtered(pair["aus"][0])
        assert pair["an"][0].count("KLEINBETRAGSERIE ·") == 3
        assert pair["an"][0].count("EMPFAENGER_REFERENZ ·") == 3
        rows.append([pair["aus"][1], pair["an"][1], pair["an"][1] - pair["aus"][1], pair["an"][2]])
    result = {"runs_per_mode": len(rows), "repeat_count": len(rows)-1, "csvs": 3, "bookings": 189,
              "first_ms": rows[0], "median_ms": [statistics.median(col) for col in zip(*rows[1:])],
              "fields": ["disabled", "enabled", "paired_delta", "internal_hints"], "raw_ms": rows}
    (DATA / "empfaenger-benchmark.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    print("Empfänger-Hinweise, erste Messung und Median in ms (aus, an, paarweise Differenz, intern)",
          result["first_ms"], result["median_ms"])

if __name__ == "__main__":
    {"fixtures": fixtures, "test": test, "bench": bench}[sys.argv[1]]()
