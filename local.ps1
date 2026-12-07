[CmdletBinding(PositionalBinding=$false)]
param([Parameter(Mandatory=$true,Position=0)][ValidateSet('build','fixtures','test','bench','run','stress-fixtures','stress-test','stress-bench','csv-fixtures','csv-test','csv-bench','recipient-fixtures','recipient-test','recipient-bench','format-fixtures','format-test','format-bench','ui','ui-test')][string]$Action, [Parameter(ValueFromRemainingArguments=$true)][string[]]$CliArgs, [switch]$NoBrowser, [scriptblock]$BrowserOpener)
$ErrorActionPreference = 'Stop'
$env:KLARBELEG_ROOT = $PSScriptRoot
$env:PYTHONUTF8 = '1'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$OutputEncoding = [Console]::OutputEncoding
function Get-KlarbelegNode {
    $portable = Join-Path $PSScriptRoot '.runtime\node\node.exe'
    if (Test-Path -LiteralPath $portable -PathType Leaf) { return $portable }
    $installed = Get-Command node.exe -CommandType Application -TotalCount 1 -ErrorAction SilentlyContinue
    if ($installed) { return $installed.Source }
    throw 'Klarbeleg-Start nicht möglich: Die lokale Node-Laufzeit .runtime\node\node.exe fehlt.'
}
Push-Location -LiteralPath $PSScriptRoot
try {
    $portablePython = Join-Path $PSScriptRoot '.runtime\python\python.exe'
    $portableRenderer = Join-Path $PSScriptRoot '.runtime\poppler\bin\pdftoppm.exe'
    if ((Test-Path -LiteralPath $portablePython -PathType Leaf) -and ($Action -eq 'ui' -or !$env:KLARBELEG_PYTHON)) {
        $env:KLARBELEG_PYTHON = $portablePython
    }
    if ((Test-Path -LiteralPath $portableRenderer -PathType Leaf) -and ($Action -eq 'ui' -or !$env:KLARBELEG_PDFTOPPM)) {
        $env:KLARBELEG_PDFTOPPM = $portableRenderer
    }
    if (!$env:KLARBELEG_PYTHON) {
        $python = Get-Command python.exe -CommandType Application -TotalCount 1 -ErrorAction SilentlyContinue
        if ($python) { $env:KLARBELEG_PYTHON = $python.Source }
    }
    if (!$env:KLARBELEG_PYTHON) {
        $poppler = (Get-Command pdftoppm.exe -TotalCount 1 -ErrorAction SilentlyContinue).Source
        if ($poppler) {
            $deps = $poppler
            1..5 | ForEach-Object { $deps = Split-Path $deps }
            $candidate = Join-Path $deps 'python\python.exe'
            if (Test-Path -LiteralPath $candidate) { $env:KLARBELEG_PYTHON = $candidate }
        }
    }
    $exe = Join-Path $PSScriptRoot 'klarbeleg.exe'
    switch ($Action) {
        'build' {
            $toolchain = Join-Path $PSScriptRoot 'rust-1.85.1-x86_64-pc-windows-gnu'
            $bin = Join-Path $toolchain 'rustc\bin'
            $rustc = Join-Path $bin 'rustc.exe'
            if (!(Test-Path -LiteralPath $rustc)) {
                $installed = Get-Command rustc.exe -CommandType Application -TotalCount 1 -ErrorAction SilentlyContinue
                if (!$installed) { throw 'Rust compiler not found. Install Rust and reopen PowerShell.' }
                $rustc = $installed.Source
            }
            $env:TEMP = $PSScriptRoot
            $env:TMP = $PSScriptRoot
            $options = @('--edition=2021', '--crate-name', 'klarbeleg')
            & $rustc @options -C opt-level=3 main.rs -o klarbeleg.exe
            if ($LASTEXITCODE -ne 0) { throw 'Release-Build fehlgeschlagen' }
            & $rustc @options --test main.rs -o unit-tests.exe
            if ($LASTEXITCODE -ne 0) { throw 'Test-Build fehlgeschlagen' }
        }
        'fixtures' { & $env:KLARBELEG_PYTHON -B fixtures.py }
        'run' { & $exe @CliArgs }
        'test' {
            & '.\unit-tests.exe'
            if ($LASTEXITCODE -ne 0) { throw 'Unit-Tests fehlgeschlagen' }
            & $env:KLARBELEG_PYTHON -B verify.py test
        }
        'stress-fixtures' { & $env:KLARBELEG_PYTHON -B stress_fixture.py }
        'stress-test' { & $env:KLARBELEG_PYTHON -B stress_verify.py test }
        'stress-bench' { & $env:KLARBELEG_PYTHON -B stress_verify.py bench }
        'csv-fixtures' { & $env:KLARBELEG_PYTHON -B csv_verify.py fixtures }
        'csv-test' { & $env:KLARBELEG_PYTHON -B csv_verify.py test }
        'csv-bench' { & $env:KLARBELEG_PYTHON -B csv_verify.py bench }
        'recipient-fixtures' { & $env:KLARBELEG_PYTHON -B recipient_verify.py fixtures }
        'recipient-test' { & $env:KLARBELEG_PYTHON -B recipient_verify.py test }
        'recipient-bench' { & $env:KLARBELEG_PYTHON -B recipient_verify.py bench }
        'format-fixtures' { & $env:KLARBELEG_PYTHON -B format_verify.py fixtures }
        'format-test' { & $env:KLARBELEG_PYTHON -B format_verify.py test }
        'format-bench' { & $env:KLARBELEG_PYTHON -B format_verify.py bench }
        'ui' {
            . (Join-Path $PSScriptRoot 'ui-launch.ps1')
            Start-KlarbelegUi -Root $PSScriptRoot -NoBrowser:($NoBrowser -or $env:KLARBELEG_UI_NO_BROWSER -eq "1") -BrowserOpener $BrowserOpener -Prepare {
                $node = Get-KlarbelegNode
                foreach ($file in @('klarbeleg.exe','ui-server.ts','ui.ts','ui.html','ui.css','extract.py','empfaenger-referenzen.tsv')) {
                    if (!(Test-Path -LiteralPath $file -PathType Leaf)) {
                        throw "Klarbeleg-Start nicht möglich: Die Projektdatei $file fehlt. Für klarbeleg.exe zuerst .\local.ps1 build ausführen."
                    }
                }
                foreach ($sample in @('stress-data\format-digital.pdf','stress-data\format-lohn.pdf')) {
                    if (!(Test-Path -LiteralPath $sample -PathType Leaf)) {
                        throw "Klarbeleg-Beispiel fehlt: $sample. Einmal .\local.ps1 format-fixtures ausführen."
                    }
                }
                if (!$env:KLARBELEG_PYTHON -or !(Test-Path -LiteralPath $env:KLARBELEG_PYTHON -PathType Leaf)) {
                    throw 'Klarbeleg-Start nicht möglich: Die lokale Python-Laufzeit für PDF-Dateien fehlt (.runtime\python\python.exe).'
                }
                & $env:KLARBELEG_PYTHON -B -c 'import pdfplumber'
                if ($LASTEXITCODE -ne 0) {
                    throw 'Klarbeleg-Start nicht möglich: Die lokale Python-Laufzeit kann pdfplumber nicht laden.'
                }
                $nodeVersion = & $node --version
                if ($LASTEXITCODE -ne 0 -or $nodeVersion -notmatch '^v(\d+)\.' -or [int]$Matches[1] -lt 24) {
                    throw 'Klarbeleg-Start nicht möglich: Die lokale Node-Laufzeit ist inkompatibel. Erforderlich ist Node.js 24 mit TypeScript-Unterstützung.'
                }
                $node
            }
            exit 0
        }
        'ui-test' {
            if (!$env:KLARBELEG_PLAYWRIGHT) {
                $bundled = Get-Command pdftoppm.exe -CommandType Application -TotalCount 1 -ErrorAction SilentlyContinue
                if ($bundled) {
                    $runtime = $bundled.Source
                    1..5 | ForEach-Object { $runtime = Split-Path $runtime }
                    $env:KLARBELEG_PLAYWRIGHT = Join-Path $runtime 'node\node_modules\playwright'
                }
            }
            if (!$env:KLARBELEG_PLAYWRIGHT -or !(Test-Path -LiteralPath $env:KLARBELEG_PLAYWRIGHT)) {
                throw 'Headless-Test benötigt einen gültigen KLARBELEG_PLAYWRIGHT-Pfad. Der normale UI-Start benötigt Playwright nicht.'
            }
            $node = Get-KlarbelegNode
            & $node ui_test.ts
        }
        'bench' { & $env:KLARBELEG_PYTHON -B verify.py bench }
    }
    exit $LASTEXITCODE
} finally { Pop-Location }
