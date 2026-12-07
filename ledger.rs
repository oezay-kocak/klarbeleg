use crate::{profiles, reader::Line, rules::Report};

pub const TITLE: &str = "MONATSUEBERSICHT GIRO";

pub struct Booking<'a> {
    pub date: String,
    pub label: &'a str,
    pub cents: i64,
    pub line: &'a Line,
}

pub fn booking(line: &Line) -> Option<Booking<'_>> {
    let text = line.text.trim();
    let (date, tail) = text.split_once(char::is_whitespace)?;
    let (label, cents) = tail.trim().rsplit_once(char::is_whitespace)?;
    let mut date_parts = date.split('.');
    let (day, month, year) = (date_parts.next()?, date_parts.next()?, date_parts.next()?);
    if date_parts.next().is_some() || day.len() != 2 || !day.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let period = format!("{year}-{month}");
    if !profiles::valid_month(&period) { return None; }
    let year = year.parse::<u32>().ok()?;
    let days = match month {
        "02" if year % 4 == 0 && (year % 100 != 0 || year % 400 == 0) => 29,
        "02" => 28,
        "04" | "06" | "09" | "11" => 30,
        _ => 31,
    };
    if !(1..=days).contains(&day.parse::<u8>().ok()?) || label.trim().is_empty()
        || !cents.starts_with(['+', '-']) { return None; }
    Some(Booking { date: format!("{period}-{day}"), label: label.trim(), cents: profiles::cents(cents)?, line })
}

fn balance<'a>(name: &str, lines: &'a [Line], report: &mut Report) -> Option<(i64, &'a Line)> {
    let mut first = None;
    for line in lines {
        let Some(raw) = line.text.trim().strip_prefix(name) else { continue; };
        let raw = raw.trim();
        let parsed = raw.starts_with(['+', '-']).then(|| profiles::cents(raw)).flatten();
        match (first, parsed) {
            (None, Some(value)) => first = Some((value, line)),
            (Some((expected, _)), Some(value)) if value == expected => (),
            _ => {
                report.issues.push(format!("Saldo fehlt oder widerspricht weiterer Fundstelle · {}", line.cite()));
                return None;
            }
        }
    }
    first
}

pub fn header(line: &Line) -> Option<(&str, &str)> {
    let rest = line.text.trim().strip_prefix("Kontoauszug ")?;
    let (period, account) = rest.split_once("Konto ")?;
    let account = account.trim();
    let period = period.trim();
    (profiles::valid_month(period) && !account.is_empty()
        && account.bytes().all(|byte| byte.is_ascii_digit())).then_some((period, account))
}

pub fn read<'a>(lines: &'a [Line], month: &str, report: &mut Report) -> Vec<Booking<'a>> {
    let first = &lines[0];
    let headers: Vec<_> = lines.iter().filter_map(header).collect();
    let Some(&(period, account)) = headers.first() else {
        report.issues.push(format!("Abrechnungsmonat oder Konto fehlt · {}", first.cite()));
        report.entries.extend(lines.iter().map(|line| format!("UNGEPRÜFTE ZEILE · {}", line.cite())));
        return Vec::new();
    };
    if headers.iter().any(|h| *h != (period, account)) {
        report.issues.push(format!("Widersprüchliche Konto- oder Monatsköpfe · {}", first.cite()));
        return Vec::new();
    }
    if period != month { return Vec::new(); }
    let opening = balance("Anfangssaldo", lines, report);
    let closing = balance("Endsaldo", lines, report);
    let mut bookings = Vec::new();
    let mut sum = 0;
    for line in lines {
        let text = line.text.trim();
        if text.is_empty() || text == TITLE || text == crate::en_statement::TITLE || text == crate::statement_blocks::MARKER || text == "Buchungstag Verwendungszweck EUR"
            || text.starts_with("Kontoauszug ") || text.starts_with("Blatt ")
            || text.starts_with("Anfangssaldo ") || text.starts_with("Endsaldo ") {
            continue;
        }
        if let Some(row) = booking(line).filter(|b| b.date.starts_with(period)) {
            report.entries.push(format!("BUCHUNG {} {:+} Cent · {} · {}", row.date, row.cents, row.label, line.cite()));
            sum += row.cents;
            bookings.push(row);
        } else {
            report.issues.push(format!("Buchungszeile oder Pflichtfeld prüfen · {}", line.cite()));
        }
    }
    match (opening, closing) {
        (Some((open, open_line)), Some((close, close_line))) => {
            let delta = close - open - sum;
            report.entries.push(format!("KONTO {account} {period} ANFANG_CENT={open} ENDE_CENT={close} BUCHUNGEN={} SUMME_CENT={sum} DIFFERENZ_CENT={delta} · {} · {}",
                bookings.len(), open_line.cite(), close_line.cite()));
            if delta != 0 {
                report.issues.push(format!("Kontoabgleich offen: {delta:+} Cent Differenz · {}", close_line.cite()));
            }
        }
        _ => {
            for (label, known) in [("ANFANG_CENT", opening), ("ENDE_CENT", closing)] {
                if let Some((value, line)) = known {
                    report.entries.push(format!("KONTO_TEIL {account} {period} {label}={value} · {}", line.cite()));
                }
            }
            report.issues.push(format!("Anfangs- oder Endsaldo nicht eindeutig · {}", first.cite()));
        }

    }
    bookings
}
