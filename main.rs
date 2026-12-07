mod csv_import;
mod en_statement;
mod ledger;
mod profiles;
mod reader;
mod recipient_hints;
mod rules;
mod statement_blocks;

use std::{env, path::PathBuf, process::ExitCode, time::Instant};

fn run() -> Result<(), String> {
    let start = Instant::now();
    let mut args = env::args_os().skip(1);
    let mut months = Vec::new();
    let mut allowance = None;
    let mut rent_override = None;
    let mut input_currency = None;
    let mut files = Vec::new();
    let mut allow_ocr = true;
    let mut recipient_hints = true;
    let mut paths_only = false;
    while let Some(arg) = args.next() {
        match (paths_only, arg.to_str()) {
            (false, Some("--help" | "-h")) => {
                println!("klarbeleg --monat JJJJ-MM [--monat JJJJ-MM ...] [--pauschale-cent CENT] [--miete-cent CENT] [--waehrung EUR|GBP|USD] [--ohne-ocr] [--ohne-empfaengerhinweise] [--] DATEI ...");
                return Ok(());
            }
            (false, Some("--monat")) => {
                let month = args.next().and_then(|v| v.into_string().ok())
                    .filter(|m| profiles::valid_month(m)).ok_or("--monat JJJJ-MM erforderlich")?;
                if !months.contains(&month) { months.push(month); }
            }
            (false, Some("--pauschale-cent")) => {
                allowance = Some(args.next().and_then(|v| v.to_str()?.parse::<i64>().ok())
                    .filter(|a| (0..=100_000_000_000).contains(a)).ok_or("Ungültige Pauschale in Cent")?);
            }
            (false, Some("--waehrung")) => {
                input_currency = Some(args.next().and_then(|v| en_statement::currency(v.to_str()?))
                    .ok_or("WAEHRUNG_UNGUELTIG")?);
            }
            (false, Some("--miete-cent")) => {
                rent_override = Some(args.next().and_then(|v| v.to_str()?.parse::<i64>().ok())
                    .filter(|a| (0..=100_000_000_000).contains(a)).ok_or("Ungültige Miete in Cent")?);
            }
            (false, Some("--ohne-empfaengerhinweise")) => recipient_hints = false,
            (false, Some("--ohne-ocr")) => allow_ocr = false,
            (false, Some("--")) => paths_only = true,
            (false, Some(s)) if s.starts_with('-') => return Err(format!("Unbekannte Option {s}")),
            _ => files.push(PathBuf::from(arg)),
        }
    }
    if months.is_empty() { return Err("--monat JJJJ-MM erforderlich".into()); }
    if files.is_empty() { return Err("Mindestens eine Datei erforderlich".into()); }
    let cwd = env::current_dir().map_err(|e| e.to_string())?;
    let root = env::var_os("KLARBELEG_ROOT").map(PathBuf::from).unwrap_or_else(|| cwd.clone());
    let extraction_start = Instant::now();
    let mut documents = Vec::new();
    let mut currencies = std::collections::BTreeSet::new();
    let mut issues = Vec::new();
    let mut ocr_ms = 0.0;
    let mut ocr_attempts = 0;
    for result in reader::read(&files, &root, allow_ocr) {
        if result.rejected_currency { return Err("WAEHRUNG_UNGUELTIG".into()); }
        let doc_currency = result.currency.or_else(|| {
            (profiles::kind(&result.lines) != profiles::Kind::Unknown).then_some("EUR")
        });
        if let Some(currency) = doc_currency { currencies.insert(currency); }
        documents.push(result.lines);
        issues.extend(result.issues);
        ocr_ms += result.ocr_ms;
        ocr_attempts += result.ocr_attempts;
    }
    if currencies.len() > 1 { return Err("WAEHRUNGEN_GEMISCHT".into()); }
    let currency = currencies.first().copied().unwrap_or("EUR");
    if (allowance.is_some() || rent_override.is_some()) && input_currency.unwrap_or("EUR") != currency {
        return Err("WAEHRUNG_VORGABEN_PASST_NICHT".into());
    }
    println!("WAEHRUNG={currency}");
    let extraction_ms = extraction_start.elapsed().as_secs_f64() * 1000.0;
    let mut hints_ms = 0.0;
    let references = if recipient_hints && currency == "EUR" && documents.iter().flatten().any(|line| line.recipient.is_some()) {
        let started = Instant::now();
        let loaded = recipient_hints::References::load(&root.join("empfaenger-referenzen.tsv"));
        hints_ms += started.elapsed().as_secs_f64() * 1000.0;
        match loaded {
            Ok(value) => Some(value),
            Err(error) => {
                println!("EMPFAENGER_KONFIGURATION · Hinweise offen · {error}");
                None
            }
        }
    } else { None };
    for month in months {
        let report = rules::calculate(&documents, &month, allowance, rent_override, references.as_ref());
        hints_ms += report.hints_ms;
        println!("Monat {month} · Profile {} · Regeln {}", profiles::VERSION, rules::VERSION);
        for entry in &report.entries { println!("{entry}"); }
        for issue in issues.iter().chain(report.issues.iter()) { println!("PRÜFEN · {issue}"); }
        println!("STATUS={}", if issues.is_empty() && report.issues.is_empty() {
            "KEINE_OFFENEN_HINWEISE"
        } else { "MANUELL_PRÜFEN" });
        println!("DATENSTAND={}", if issues.is_empty() && report.issues.is_empty() { "AUSGEWERTET" } else { "VORLÄUFIG" });
        println!("GEHALT_CENT={} MIETE_CENT={} LEBEN_CENT={} RATEN_CENT={} SALDO_CENT={}",
            report.income, report.rent, report.living, report.loan, report.balance());
    }
    println!("AUSLESE_MS={extraction_ms:.3} OCR_AUFRUFE={ocr_attempts} OCR_MS={ocr_ms:.3} INTERN_MS={:.3} HINWEISE_MS={hints_ms:.3}",
        start.elapsed().as_secs_f64() * 1000.0);
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("{error}");
            ExitCode::from(2)
        }
    }
}
