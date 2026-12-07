use std::{env, fs, path::{Path, PathBuf}, process::Command};
use std::os::windows::process::CommandExt;

#[derive(Clone, Debug)]
pub struct Line {
    pub path: PathBuf,
    pub page: usize,
    pub number: usize,
    pub text: String,
    pub evidence: Option<String>,
    pub recipient: Option<crate::recipient_hints::Recipient>,
}

impl Line {
    pub fn cite(&self) -> String {
        if self.page == 0 {
            format!("{} · Zeile {} · {}", self.path.display(), self.number, self.evidence.as_deref().unwrap_or(&self.text))
        } else {
            format!("{} · Seite {}, Zeile {} · {}", self.path.display(), self.page, self.number, self.evidence.as_deref().unwrap_or(&self.text))
        }
    }
}

#[derive(Default)]
pub struct ReadResult {
    pub currency: Option<&'static str>,
    pub rejected_currency: bool,
    pub lines: Vec<Line>,
    pub issues: Vec<String>,
    pub ocr_ms: f64,
    pub ocr_attempts: usize,
}

pub fn read(files: &[PathBuf], root: &Path, allow_ocr: bool) -> Vec<ReadResult> {
    let mut results: Vec<ReadResult> = (0..files.len()).map(|_| ReadResult::default()).collect();
    let mut external = Vec::new();
    for (index, path) in files.iter().enumerate() {
        let ext = path.extension().and_then(|v| v.to_str()).unwrap_or("").to_ascii_lowercase();
        let result = &mut results[index];
        match ext.as_str() {
            "csv" => crate::csv_import::read(path, result),
            "txt" => match fs::read_to_string(path) {
                Ok(text) => result.lines.extend(text.trim_start_matches('\u{feff}').lines()
                    .enumerate().map(|(i, text)| Line {
                        path: path.clone(), page: 0, number: i + 1, text: text.into(), evidence: None, recipient: None,
                    })),
                Err(error) => result.issues.push(format!("{} · TXT_LESEN · {error}", path.display())),
            },
            "pdf" | "png" | "jpg" | "jpeg" | "bmp" | "tif" | "tiff" => external.push(index),
            _ => result.issues.push(format!("{} · DATEIFORMAT_UNBEKANNT", path.display())),
        }
    }
    if !external.is_empty() {
        if let Err(error) = batch(files, &external, root, allow_ocr, &mut results) {
            for &index in &external {
                results[index].issues.push(format!("{} · {error}", files[index].display()));
            }
        }
    }
    for (path, result) in files.iter().zip(&mut results) {
        if !path.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("csv")) {
            crate::en_statement::normalize(result);
        }
        if result.currency.is_none() && crate::profiles::kind(&result.lines) != crate::profiles::Kind::Unknown {
            // The documented legacy profile is EUR-only. Do not ignore an explicit
            // contradictory declaration in an otherwise recognizable document.
            result.rejected_currency |= result.lines.iter().any(|line| {
                line.text.trim().split_once(':').is_some_and(|(key, value)| {
                    (key.trim().eq_ignore_ascii_case("Currency") || key.trim().to_lowercase() == "währung")
                        && !value.trim().eq_ignore_ascii_case("EUR")
                })
            });
        }
        crate::statement_blocks::enrich(result);
        if result.lines.is_empty() && result.issues.is_empty() {
            result.issues.push(format!("{} · KEINE_LESBAREN_ZEILEN", path.display()));
        }
    }
    results
}

fn batch(files: &[PathBuf], external: &[usize], root: &Path, allow_ocr: bool, results: &mut [ReadResult]) -> Result<(), String> {
    let python = env::var_os("KLARBELEG_PYTHON").ok_or("PDF_BILD_ADAPTER_FEHLT")?;
    let mut command = Command::new(python);
    command.arg("-B").arg(root.join("extract.py"));
    if !allow_ocr { command.arg("--ohne-ocr"); }
    let output = command
        .args(external.iter().map(|&i| &files[i])).creation_flags(0x08000000)
        .output().map_err(|error| format!("ADAPTER_START · {error}"))?;
    if !output.status.success() {
        return Err(format!("ADAPTER_FEHLER · {}", String::from_utf8_lossy(&output.stderr).trim()));
    }
    let stdout = std::str::from_utf8(&output.stdout).map_err(|_| "ADAPTER_UTF8")?;
    let mut current = None;
    let mut next = 0;
    for record in stdout.lines() {
        let parts: Vec<_> = record.splitn(4, '\t').collect();
        if let ["D", number] = parts.as_slice() {
            if number.parse::<usize>().ok() != Some(next) { return Err("ADAPTER_DOKUMENTREIHENFOLGE".into()); }
            current = external.get(next).copied();
            next += 1;
            continue;
        }
        let index = current.ok_or("ADAPTER_DOKUMENT_FEHLT")?;
        let path = &files[index];
        let result = &mut results[index];
        match parts.as_slice() {
            ["L", page, number, text] => result.lines.push(Line {
                path: path.clone(),
                page: page.parse().map_err(|_| "ADAPTER_SEITE")?,
                number: number.parse().map_err(|_| "ADAPTER_ZEILE")?,
                text: (*text).into(), evidence: None, recipient: None,
            }),
            ["T", _, ms] => {
                result.ocr_attempts += 1;
                result.ocr_ms += ms.parse::<f64>().map_err(|_| "ADAPTER_ZEIT")?;
            }
            ["E", page, issue] => result.issues.push(format!("{} · Seite {page} · {issue}", path.display())),
            _ => return Err("ADAPTER_PROTOKOLL".into()),
        }
    }
    if next != external.len() { return Err("ADAPTER_UNVOLLSTÄNDIG".into()); }
    Ok(())
}
