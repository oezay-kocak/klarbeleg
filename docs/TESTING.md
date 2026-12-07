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

The parsers target supported synthetic German layouts and structured CSV headers; unusual layouts may be marked unknown. Extraction does not establish that a document is authentic. Runtime tests cover the provided fixtures, not production throughput, bank compatibility or credit suitability. There is no standalone installer.
## English EUR profile

Run en_verify.py with the configured Python after building. It generates fictional TXT, PDF and CSV cases, checks exact balances and source excerpts, and covers ambiguous dates, unsupported or missing currency and cross-format duplicates. Use the same values and headers if constructing your own fixtures:

- TXT and digital PDF: title Account Statement, with Account:, Period: (YYYY-MM), Currency: EUR, Opening balance:, and Closing balance:. Transaction lines are date | description | amount.
- CSV: Account, Period, Currency, Opening Balance and Closing Balance records in the example, followed by Booking Date, Description, Amount. Quoting protects numbers or descriptions containing commas; the Account row identifies a comma or semicolon separator. A supported optional recipient group is Recipient, Recipient ID, Payment Provider.
- Integer-cent conversion uses an English decimal point and optional comma grouping. Unclear numeric dates and invalid calendar days are not guessed. Evidence stays in the source language. Existing OCR uses the German recognition model; this profile was verified on digital statements, not English scanned documents.
