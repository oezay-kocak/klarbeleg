"""Extract ordered lines locally. Stdout carries the UTF-8 line protocol."""
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unicodedata

ROOT = Path(__file__).resolve().parent
IMAGES = {".png", ".jpg", ".jpeg", ".bmp", ".tif", ".tiff"}
HEADLESS = subprocess.CREATE_NO_WINDOW

def line_records(page, lines):
    return [f"L\t{page}\t{i}\t{line.replace(chr(9), ' ')}"
            for i, line in enumerate(lines, 1)]

def ocr(path, page):
    started = time.perf_counter()
    try:
        result = subprocess.run(
            [Path(os.environ["WINDIR"]) / "System32/WindowsPowerShell/v1.0/powershell.exe",
             "-NoProfile", "-NonInteractive", "-File", ROOT / "ocr.ps1", path],
            capture_output=True, encoding="utf-8", errors="replace", timeout=45,
            creationflags=HEADLESS)
        if result.returncode:
            message = result.stderr.strip().splitlines()
            records = [f"E\t{page}\t{message[-1] if message else 'OCR_FEHLER'}"]
        elif result.stdout.strip():
            records = line_records(page, result.stdout.splitlines())
        else:
            records = [f"E\t{page}\tOCR_OHNE_TEXT"]
    except (OSError, subprocess.TimeoutExpired):
        records = [f"E\t{page}\tOCR_START_ODER_ZEITLIMIT"]
    records.append(f"T\t{page}\t{(time.perf_counter() - started) * 1000:.3f}")
    return records

def usable(lines):
    text = " ".join(lines)
    return (sum(c.isalnum() for c in text) >= 8
            and "(cid:" not in text
            and not any(c == "\ufffd" or unicodedata.category(c) == "Co" for c in text))

def render_and_ocr(path, page):
    with tempfile.TemporaryDirectory(dir=ROOT, prefix="ocr-") as folder:
        output = Path(folder) / "page"
        try:
            result = subprocess.run(
                [os.environ.get("KLARBELEG_PDFTOPPM") or "pdftoppm", "-f", str(page), "-l", str(page), "-singlefile",
                 "-scale-to", "2000", "-png", path, output],
                capture_output=True, timeout=30, creationflags=HEADLESS)
            if result.returncode:
                return [f"E\t{page}\tPDF_RENDER_FEHLER"]
            return ocr(output.with_suffix(".png"), page)
        except FileNotFoundError:
            return [f"E\t{page}\tPDF_RENDERER_FEHLT"]
        except (OSError, subprocess.TimeoutExpired):
            return [f"E\t{page}\tPDF_RENDER_START_ODER_ZEITLIMIT"]

def read(path, schedule, allow_ocr):
    path = Path(path).resolve()
    if not path.is_file():
        yield ["E\t0\tDATEI_FEHLT"]
        return
    if path.suffix.lower() in IMAGES:
        yield schedule(ocr, path, 1) if allow_ocr else ["E\t1\tOCR_DEAKTIVIERT"]
        return
    import pdfplumber
    with pdfplumber.open(path) as pdf:
        for index, page in enumerate(pdf.pages, 1):
            try:
                lines = (page.extract_text(x_tolerance=2, y_tolerance=3) or "").splitlines()
            except Exception:
                lines = []
            if usable(lines):
                yield line_records(index, lines)
            elif allow_ocr:
                yield schedule(render_and_ocr, path, index)
            else:
                yield [f"E\t{index}\tPDF_TEXT_UNBRAUCHBAR_OCR_DEAKTIVIERT"]

def documents(schedule):
    allow_ocr = sys.argv[1] != "--ohne-ocr"
    for index, path in enumerate(sys.argv[1 if allow_ocr else 2:]):
        yield [f"D\t{index}"]
        try:
            yield from read(path, schedule, allow_ocr)
        except Exception as error:
            yield [f"E\t0\tPDF_AUSLESE_{type(error).__name__}"]

def main():
    sys.stdout.reconfigure(encoding="utf-8")
    workers = 1 if os.environ.get("KLARBELEG_OCR_WORKERS") == "1" else 2
    if workers == 1:
        for records in documents(lambda fn, *args: fn(*args)):
            for record in records:
                print(record)
        return
    # Defer waiting so later independent pages can run concurrently. The bounded
    # pool owns the raster temp directories. Emit records in input order.
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for batch in list(documents(pool.submit)):
            for record in batch if isinstance(batch, list) else batch.result():
                print(record)

if __name__ == "__main__":
    main()
