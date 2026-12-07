use std::collections::{BTreeMap, BTreeSet};
use crate::{profiles::{self, Kind}, reader::Line};

pub const VERSION: &str = "haushalt/3";

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Category { Salary, Rent, Living, Loan, Transfer, Flag, Review }

fn classify(label: &str, english: bool) -> Category {
    let label = label.to_lowercase();
    let starts = |prefix: &str| label == prefix ||
        label.strip_prefix(prefix).is_some_and(|tail| tail.starts_with(' '));
    if starts("pfändung") || starts("pfaendung") || starts("inkasso") || english && (starts("debt collection") || starts("garnishment")) {
        Category::Flag
    } else if starts("gehalt") || english && (starts("salary") || starts("payroll")) {
        Category::Salary
    } else if starts("miete") || english && starts("rent") {
        Category::Rent
    } else if starts("supermarkt") || starts("lebensmittel") || english && (starts("groceries") || starts("supermarket")) {
        Category::Living
    } else if starts("kreditrate") || starts("darlehensrate") || english && starts("loan repayment") {
        Category::Loan
    } else if starts("eigenübertrag") || starts("eigenuebertrag") || english && (starts("own account transfer") || starts("transfer between own accounts")) {
        Category::Transfer
    } else {
        Category::Review
    }
}

#[derive(Default)]
pub struct Report {
    pub entries: Vec<String>,
    pub issues: Vec<String>,
    pub income: i64,
    pub rent: i64,
    pub living: i64,
    pub loan: i64,
    pub hints_ms: f64,
}

impl Report {
    pub fn balance(&self) -> i64 { self.income - self.rent - self.living - self.loan }
}

fn overlapping_imports(documents: &[Vec<Line>], month: &str, report: &mut Report) -> BTreeSet<usize> {
    let mut named: BTreeMap<&str, BTreeSet<usize>> = BTreeMap::new();
    let mut csv = BTreeSet::new();
    let mut structured = BTreeSet::new();
    let mut unidentified = BTreeSet::new();
    for (index, lines) in documents.iter().enumerate() {
        match profiles::kind(lines) {
            Kind::MonthlyLedger => {
                for (period, account) in lines.iter().filter_map(crate::ledger::header) {
                    if period != month { continue; }
                    named.entry(account.trim_start_matches('0')).or_default().insert(index);
                    if lines.iter().any(|line| matches!(line.text.trim(), crate::statement_blocks::MARKER | crate::en_statement::TITLE)) {
                        structured.insert(index);
                    }
                    if lines[0].path.extension().and_then(|e| e.to_str())
                        .is_some_and(|e| e.eq_ignore_ascii_case("csv")) {
                        csv.insert(index);
                    }
                }
            }
            Kind::Statement if lines.iter().any(|line| {
                profiles::fields(line.text.trim()).is_some_and(|(period, _, _)| period == month)
            }) => { unidentified.insert(index); }
            _ => (),
        }
    }
    let mut blocked = BTreeSet::new();
    for group in named.values().filter(|group| group.len() > 1 && (!group.is_disjoint(&csv) || !group.is_disjoint(&structured))) {
        let sources = group.iter().filter_map(|&i| documents[i].iter().find(|l| {
            crate::ledger::header(l).is_some_and(|(period, _)| period == month)
        })).map(Line::cite).collect::<Vec<_>>().join(" · ");
        report.issues.push(format!("ÜBERLAPPENDER_KONTOIMPORT · Auszüge für denselben Monat gesperrt · {sources}"));
        blocked.extend(group.iter().copied());
    }
    if !csv.is_empty() && !unidentified.is_empty() {
        let sources = csv.union(&unidentified).map(|&i| documents[i][0].cite())
            .collect::<Vec<_>>().join(" · ");
        report.issues.push(format!("KONTOIDENTITÄT_UNKLAR · CSV und Auszüge ohne vergleichbare Konto-ID gesperrt · {sources}"));
        blocked.extend(csv.union(&unidentified).copied());
    }
    blocked
}

pub fn calculate(documents: &[Vec<Line>], month: &str, allowance: Option<i64>, rent_override: Option<i64>,
                 references: Option<&crate::recipient_hints::References>) -> Report {
    let mut report = Report::default();
    let mut payroll = Vec::new();
    let mut credits = Vec::new();
    let mut patterns: BTreeMap<String, Vec<&Line>> = BTreeMap::new();
    let mut seen_documents = BTreeSet::new();

    let blocked = overlapping_imports(documents, month, &mut report);
    for (index, lines) in documents.iter().enumerate() {
        if blocked.contains(&index) { continue; }
        let Some(first) = lines.first() else { continue; };
        let kind = profiles::kind(lines);
        report.entries.push(format!("DOKUMENT {kind:?} · {}", first.path.display()));
        let fingerprint: Vec<_> = lines.iter().map(|l| (l.page, l.text.trim())).collect();
        if !seen_documents.insert(fingerprint) {
            report.issues.push(format!("Identische Auslese ausgeschlossen · {}", first.cite()));
            continue;
        }
        match kind {
            Kind::Unknown => {
                report.issues.push(format!("Dokumenttyp prüfen · {}", first.cite()));
                for line in lines.iter().filter(|line| !line.text.trim().is_empty()) {
                    report.entries.push(format!("UNGEPRÜFTE ZEILE · {}", line.cite()));
                }
            }
            Kind::Payroll => {
                let months: Vec<_> = lines.iter().filter(|l| l.text.trim().starts_with("Zeitraum:")).collect();
                let net: Vec<_> = lines.iter().filter(|l| l.text.trim().starts_with("Netto:")).collect();
                match (months.as_slice(), net.as_slice()) {
                    ([period], [value]) if profiles::valid_month(period.text.trim().trim_start_matches("Zeitraum:").trim()) => {
                        if period.text.trim().trim_start_matches("Zeitraum:").trim() == month {
                            if let Some(amount) = profiles::cents(value.text.trim().trim_start_matches("Netto:")).filter(|a| *a > 0) {
                                payroll.push((amount, *value));
                            } else {
                                report.issues.push(format!("Positives Netto prüfen · {}", value.cite()));
                            }
                        }
                    }
                    _ => report.issues.push(format!("Eindeutigen Zeitraum und Nettobetrag prüfen · {}", first.cite())),
                }
            }
            Kind::Statement | Kind::MonthlyLedger => {
                let english = lines.iter().any(|line| line.text.trim() == crate::en_statement::TITLE);
                let bookings: Vec<_> = if kind == Kind::MonthlyLedger {
                    crate::ledger::read(lines, month, &mut report).into_iter()
                        .map(|row| (row.label, row.cents, row.line)).collect()
                } else {
                    lines.iter().filter_map(|line| {
                        let text = line.text.trim();
                        if text.is_empty() || text.eq_ignore_ascii_case("Kontoauszug") { return None; }
                        match profiles::fields(text) {
                            Some((period, label, amount)) if period == month => Some((label, amount, line)),
                            Some(_) => None,
                            None => {
                                report.issues.push(format!("Buchungszeile oder Pflichtfeld prüfen · {}", line.cite()));
                                None
                            }
                        }
                    }).collect()
                };
                if let Some(references) = references {
                    let started = std::time::Instant::now();
                    crate::recipient_hints::collect(
                        bookings.iter().map(|(label, _, line)| (*line, classify(label, english) == Category::Review)),
                        references, &mut report.entries);
                    report.hints_ms += started.elapsed().as_secs_f64() * 1000.0;
                }
                for (label, amount, line) in bookings {
                    let reason = match (classify(label, english), amount) {
                        (Category::Salary, 1..) => {
                            credits.push((amount, line));
                            continue;
                        }
                        (Category::Rent, ..=-1) => { report.rent -= amount; "Miete: expliziter Buchungstext" }
                        (Category::Living, ..=-1) => { report.living -= amount; "Lebenshaltung: expliziter Buchungstext" }
                        (Category::Loan, ..=-1) => {
                            report.loan -= amount;
                            patterns.entry(label.to_lowercase()).or_default().push(line);
                            "Laufende Rate: expliziter Buchungstext"
                        }
                        (Category::Transfer, _) => "Eigenübertrag: explizit bezeichnet, neutral",
                        (Category::Flag, _) => {
                            report.issues.push(format!("Manuell prüfen: belegter Inkasso-/Pfändungstext {amount} Cent · {}", line.cite()));
                            continue;
                        }
                        _ => {
                            report.issues.push(format!("Betrag oder Zuordnung prüfen ({amount} Cent) · {}", line.cite()));
                            continue;
                        }
                    };
                    let reason = if allowance.is_some() && classify(label, english) == Category::Living {
                        "Lebenshaltung: Ist-Beleg dokumentiert, Beispielpauschale in Summe"
                    } else if rent_override.is_some() && classify(label, english) == Category::Rent {
                        "Miete: Ist-Beleg dokumentiert, manuelle Miete in Summe"
                    } else { reason };
                    report.entries.push(format!("{amount:+} Cent · {reason} · {}", line.cite()));
                }
            }
        }
    }
    match (payroll.as_slice(), credits.as_slice()) {
        ([(net, payslip)], [(credit, bank)]) if net == credit => {
            report.income = *credit;
            report.entries.push(format!("+{credit} Cent · Gehaltsabgleich: ein Netto und eine Gehaltsgutschrift mit identischem Betrag im gewählten Monat · {} · {}", payslip.cite(), bank.cite()));
        }
        ([], [(credit, bank)]) => {
            report.income = *credit;
            report.issues.push(format!("Gehaltsabrechnung fehlt zum Abgleich · {}", bank.cite()));
            report.entries.push(format!("+{credit} Cent · Gehalt: explizite Kontogutschrift · {}", bank.cite()));
        }
        ([(net, payslip)], []) => {
            report.income = *net;
            report.issues.push(format!("Gehaltsgutschrift fehlt zum Abgleich · {}", payslip.cite()));
            report.entries.push(format!("+{net} Cent · Gehalt: ausgewiesenes Netto · {}", payslip.cite()));
        }
        _ => {
            report.issues.push("Eindeutiges Gehalt prüfen; Zwischensumme ohne Gehalt".into());
            for (amount, source) in payroll.iter().chain(credits.iter()) {
                report.issues.push(format!("Gehaltskandidat {amount} Cent · {}", source.cite()));
            }
        }
    }
    for (label, bookings) in patterns {
        let dates: BTreeSet<_> = bookings.iter().filter_map(|l| l.text.split_whitespace().next()).collect();
        if dates.len() > 1 {
            let sources: Vec<_> = bookings.iter().map(|line| line.cite()).collect();
            report.issues.push(format!("Manuell prüfen: wiederholter belegter Ratentext {label} · {}", sources.join(" · ")));
        }
    }
    if let Some(amount) = rent_override {
        report.entries.push(format!("{amount} Cent · Miete: manuelle Vorgabe, beobachtetes Ist {} Cent", report.rent));
        report.rent = amount;
    } else if report.rent == 0 {
        report.issues.push("Mietkosten oder belegte Mietfreiheit prüfen".into());
    }
    if let Some(amount) = allowance {
        report.entries.push(format!("{amount} Cent · Lebenshaltung: manuelle Pauschale, beobachtetes Ist {} Cent", report.living));
        report.living = amount;
    } else if report.living == 0 {
        report.issues.push("Lebenshaltungskosten prüfen".into());
    }
    report
}
