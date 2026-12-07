# Klarbeleg

**A local Windows workbench for reviewing household finances from German statements and payslips, with an English statement profile for EUR, GBP and USD.** It highlights what was counted, what still needs review, and the source of each document-backed figure. No cloud API or credit decision.

![Klarbeleg dashboard with a synthetic statement, a reconciled account, and the source of a review cue](docs/screenshots/01-dashboard.png)

## Try it

**Windows source preview.** This repository does not bundle an executable or third-party runtimes.

1. Install Node.js 24 LTS, Python 3.12 and a Rust toolchain for Windows (including the C/C++ linker required by your Rust target). Open a fresh PowerShell and check `node --version`, `python --version`, and `rustc --version`.
2. From the project folder run:

   ```powershell
   python -m venv .venv
   .\.venv\Scripts\python.exe -m pip install -r requirements.txt
   $env:KLARBELEG_PYTHON = (Resolve-Path .\.venv\Scripts\python.exe).Path
   .\local.ps1 build
   .\local.ps1 format-fixtures
   .\local.ps1 ui
   ```

3. Open **http://127.0.0.1:8765** if the browser doesn't open, then click **Load sample**. Keep the start terminal open. Stop with Ctrl+C. The app starts in English; switch to German in the header.

For scans, enable **OCR for scans** and install the German Windows OCR language pack. Scan PDFs additionally require Poppler's `pdftoppm.exe` on PATH (or set `KLARBELEG_PDFTOPPM` to its full path). The built-in text-PDF demo does not need OCR or Poppler. See [testing and setup notes](docs/TESTING.md).

## What the sample shows

- **From documents to evidence:** import supported German CSV, UTF-8 text and digital PDF layouts. Common image formats and image-only PDF pages can use local OCR. Click a booking or review cue to see the file, line, and PDF page where applicable.
- **Two different balances:** reconcile the opening balance, booked movements and closing balance separately from the household calculation. In the built-in case, the reconciled closing balance is **€2,520.42** while the provisional household balance is **€1,630.42**. The payroll PDF and matching credit are counted once.
- **Independent overrides:** leave rent or living costs blank to use detected amounts. Enter a monthly amount in the statement currency to replace that one estimate, including an explicit zero. This does not change transactions or the bank balance.
- **Review, not judgment:** a fictional recipient-list match and a neutral repeated-payment cue are separate from the totals. A cue is not evidence of addiction, wrongdoing or creditworthiness.

[German UI with monthly overrides](docs/screenshots/02-budget-overrides-de.png) · [CSV plus payroll PDF, with a CSV source line](docs/screenshots/03-csv-evidence-de.png) · [Case study](CASE-STUDY.md)

## English statements: EUR, GBP and USD

The English profile accepts UTF-8 TXT, digital PDF and comma- or semicolon-delimited CSV for its documented layouts. Each file must declare EUR, GBP or USD. One review uses one currency; mixed currencies or mismatched overrides are rejected rather than silently converted. The interface language does not affect what the file says or how its amounts are parsed.

Use two decimal places (for example `1,250.00`), ISO dates such as `2026-08-03`, or named months such as `03-Aug-2026`. Slash dates require an explicit `DD/MM/YYYY` or `MM/DD/YYYY` declaration. The app does not infer a date convention from the currency.

To try the English sample, run `& $env:KLARBELEG_PYTHON -B en_verify.py fixtures` from the project folder. Import any **one** of the generated `english-account`, `english-gbp` or `english-usd` statements in `stress-data` and choose **August 2026**. The built-in **Load sample** button always loads the German EUR example. English scan OCR and foreign payslip layouts are outside this preview.

[View the GBP example with its original source line](docs/screenshots/04-gbp-statement.png) · [See the exact file formats and test commands](docs/TESTING.md)

## Architecture and scope

The TypeScript UI calls a Node service bound to `127.0.0.1`; the Rust CLI parses structured text and CSV, applies deterministic rules, and calculates in integer minor units. A local Python adapter handles PDF text; the optional scan path uses Windows OCR and Poppler. Source excerpts are shown as extracted; the interface does not translate them. Selected files are written temporarily to the project folder during analysis and normally removed when the request finishes. A hard stop can leave temporary files behind.

This is a portfolio prototype with **synthetic data and documented layouts**, not a universal bank-statement parser, a live banking integration, or a lending system. Dense or unclear scans can miss details; incomplete reconciliations and ambiguous classifications require manual review. Please use the synthetic sample instead of real customer records. This repository is a public source preview. No open-source license is granted. Third-party dependencies are installed separately under their own license terms.

Built by Özay Kocak with generative AI through Codex. The project translates a retail-banking workflow into explicit rules, test cases and a reviewer-facing interface.