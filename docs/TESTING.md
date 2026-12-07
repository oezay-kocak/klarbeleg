# Setup and verification

## Requirements

- Windows, PowerShell and a working Windows Rust linker. The bundled-runtime directories from the original development machine are **not** included.
- Node.js 24 or newer. No npm dependency is required to run the application.
- Python 3.12 and `requirements.txt`; set `KLARBELEG_PYTHON` as shown in the [README](../README.md).
- For the OCR checks: German Windows OCR, plus Poppler for scan PDF rendering. A standard Windows Arial font is used to generate readable synthetic image fixtures.
- For browser tests: a local Chrome or Edge, and an installation of `playwright`. Point `KLARBELEG_PLAYWRIGHT` to the package directory (for example after `npm install --no-save --package-lock=false playwright`, use `$env:KLARBELEG_PLAYWRIGHT = (Resolve-Path .\node_modules\playwright).Path`). Optionally set `KLARBELEG_BROWSER` to the browser executable.

## Synthetic regression suite

Run from the root of the source tree:

```powershell
.\local.ps1 build
.\local.ps1 fixtures
.\local.ps1 stress-fixtures
.\local.ps1 csv-fixtures
.\local.ps1 recipient-fixtures
.\local.ps1 format-fixtures
.\local.ps1 test
.\local.ps1 csv-test
.\local.ps1 recipient-test
.\local.ps1 format-test
.\local.ps1 stress-test
.\local.ps1 ui-test
```

`ui-test` uses an ephemeral loopback port and covers both languages, including the language selection after reload, PDF/CSV uploads, PNG OCR, evidence and transaction navigation, budget overrides and responsive widths. Generated fixtures, reports and screen captures are ignored by Git. Set `KLARBELEG_TEST_SCREENSHOTS=1` before `ui-test` to capture the documentation views at 1920 × 1080; the committed screenshots show only fictional names and figures.

The standalone launcher regression `node ui-launch-test.ts` targets a development copy with portable runtime files in `.runtime`. It intentionally strips the test process PATH, tests both CMD and PowerShell, and uses a stub for browser opening rather than taking over the desktop.

## Measuring performance

`node ui-benchmark.ts` needs the browser-test configuration, a built executable, and generated format fixtures. For CLI timings use `.\local.ps1 format-bench`, `.\local.ps1 csv-bench` or `.\local.ps1 stress-bench` after generating their corresponding fixtures. Record the input profile, machine, number of repeats, and whether OCR ran when comparing timings.

## Limits

The parsers target supported synthetic German and English layouts and structured CSV headers; unusual layouts may be marked unknown. Extraction does not establish that a document is authentic. Runtime tests cover the provided fixtures, not production throughput, bank compatibility or credit suitability. There is no standalone installer.

## English statement profile and currency regression

After building, run these with the Python environment configured above:

```powershell
& $env:KLARBELEG_PYTHON -B en_verify.py
$env:KLARBELEG_TEST_ENGLISH_STATEMENT = '1'
.\local.ps1 ui-test
```

The Python suite generates fictional statements for EUR, GBP and USD in TXT, digital PDF and both CSV delimiters. It checks reconciliation, exact transactions, original excerpts, duplicate imports, rejected currencies, date ambiguity and matching override currency. The optional browser pass checks GBP and USD display and that the UI hides totals after a currency error.

- **TXT / digital PDF:** the title is `Account Statement`, with `Account:`, `Period:` (YYYY-MM), `Currency:` (EUR, GBP or USD), `Opening balance:` and `Closing balance:`. Rows use `date | description | amount`. For slash dates add `Date format: DD/MM/YYYY` or `Date format: MM/DD/YYYY`.
- **CSV:** start with `Account`, `Period` and `Currency` records in that order. Provide `Opening Balance`, `Closing Balance` and optionally `Date Format` before the `Booking Date,Description,Amount` header. The first record identifies comma or semicolon separation. Quote comma-containing amounts in comma-delimited CSV. The optional recipient field group is `Recipient,Recipient ID,Payment Provider`.
- Each review uses one currency. No FX conversion is applied. For non-EUR CLI overrides pass `--waehrung GBP` or `--waehrung USD` alongside the existing minor-unit override arguments. Local recipient-list matching and payment-series heuristics stay limited to EUR. Foreign payslip layouts are not included.
- ISO (2026-08-03), English abbreviated-month dates (03-Aug-2026), and explicitly declared slash formats are supported. Data that cannot be read is flagged, not reinterpreted. Existing OCR uses the German recognition model; this profile was verified on digital statements, not English scanned documents.
