use std::{fs, path::Path};
use crate::{en_statement, ledger, profiles, reader::{Line, ReadResult}};

const HEADER: &[&str] = &["Buchungstag", "Verwendungszweck", "Betrag"];
const RECIPIENT_HEADER: &[&str] = &[
    "Buchungstag", "Verwendungszweck", "Betrag", "Empfänger", "Empfänger-ID", "Zahlungsdienstleister",
];

struct Record<'a> {
    line: usize,
    raw: &'a str,
    fields: Vec<String>,
}

struct Records<'a> {
    remaining: &'a str,
    line: usize,
    separator: char,
}

#[derive(Clone, Copy)]
enum State { Start, Plain, Quoted, Closed }

impl<'a> Records<'a> {
    fn next(&mut self) -> Option<Result<Record<'a>, (usize, &'a str)>> {
        let input = self.remaining;
        if input.is_empty() { return None; }
        let mut state = State::Start;
        let mut fields = Vec::new();
        let mut field = String::new();
        let mut end = input.len();
        let mut consumed = end;
        let start_line = self.line;
        let mut lines = 0;
        let mut chars = input.char_indices().peekable();
        while let Some((index, ch)) = chars.next() {
            match (state, ch) {
                (State::Quoted, '"') => state = State::Closed,
                (State::Closed, '"') => { field.push('"'); state = State::Quoted; }
                (State::Quoted, '\r' | '\n') => {
                    if ch == '\r' && chars.peek().is_some_and(|(_, next)| *next == '\n') {
                        chars.next();
                    }
                    lines += 1;
                    field.push('\n');
                }
                (State::Quoted, _) => field.push(ch),
                (_, sep) if sep == self.separator => { fields.push(std::mem::take(&mut field)); state = State::Start; }
                (_, '\r' | '\n') => {
                    end = index;
                    consumed = index + 1;
                    if ch == '\r' && chars.peek().is_some_and(|(_, next)| *next == '\n') {
                        consumed += 1;
                    }
                    lines += 1;
                    break;
                }
                (State::Start, '"') => state = State::Quoted,
                (State::Plain, '"') | (State::Closed, _) => {
                    self.remaining = "";
                    return Some(Err((start_line, first_line(input))));
                }
                (_, _) => { field.push(ch); state = State::Plain; }
            }
        }
        self.remaining = &input[consumed..];
        self.line += lines;
        if matches!(state, State::Quoted) { return Some(Err((start_line, first_line(input)))); }
        fields.push(field);
        Some(Ok(Record { line: start_line, raw: &input[..end], fields }))
    }
}

fn first_line(input: &str) -> &str { input.split(['\r', '\n']).next().unwrap_or("") }

fn visible(raw: &str) -> String {
    raw.replace("\r\n", "\\n").replace('\r', "\\n").replace('\n', "\\n").replace('\t', "\\t")
}

fn line(path: &Path, row: &Record<'_>, text: String) -> Line {
    Line { path: path.into(), page: 0, number: row.line, text, evidence: Some(visible(row.raw)), recipient: None }
}

fn issue(result: &mut ReadResult, path: &Path, number: usize, raw: &str, cause: &str) {
    result.issues.push(format!("{} · Zeile {number} · {cause} · {}", path.display(), visible(raw)));
}

fn required<'a>(records: &mut Records<'a>, path: &Path, result: &mut ReadResult) -> Option<Record<'a>> {
    match records.next() {
        Some(Ok(record)) => Some(record),
        Some(Err((number, raw))) => {
            issue(result, path, number, raw, "CSV_QUOTING_UNGÜLTIG · restliche Datensätze nicht eingelesen");
            None
        }
        None => {
            issue(result, path, records.line, "", "CSV_KOPF_UNVOLLSTÄNDIG");
            None
        }
    }
}

pub fn read(path: &Path, result: &mut ReadResult) {
    let input = match fs::read_to_string(path) {
        Ok(input) => input,
        Err(error) => {
            result.issues.push(format!("{} · CSV_UTF8_LESEN · {error}", path.display()));
            return;
        }
    };
    let input = input.trim_start_matches('\u{feff}');
    let separator = if input.starts_with("Account,") { ',' } else { ';' };
    let mut records = Records { remaining: input, line: 1, separator };
    let Some(account_row) = required(&mut records, path, result) else { return; };
    let Some(period_row) = required(&mut records, path, result) else { return; };
    let [key, account] = account_row.fields.as_slice() else {
        issue(result, path, account_row.line, account_row.raw, "CSV_KONTO_ERWARTET");
        return;
    };
    let english = key == "Account";
    if !(english || key == "Konto") || account.is_empty() || !account.bytes().all(|byte| byte.is_ascii_digit()) {
        issue(result, path, account_row.line, account_row.raw, "CSV_KONTO_ERWARTET");
        return;
    }
    let [key, period] = period_row.fields.as_slice() else {
        issue(result, path, period_row.line, period_row.raw, "CSV_ZEITRAUM_ERWARTET");
        return;
    };
    if key != if english { "Period" } else { "Zeitraum" } || !profiles::valid_month(period) {
        issue(result, path, period_row.line, period_row.raw, "CSV_ZEITRAUM_ERWARTET");
        return;
    }
    if english {
        let Some(currency) = required(&mut records, path, result) else { result.rejected_currency = true; return; };
        result.currency = match currency.fields.as_slice() {
            [key, code] if key == "Currency" => en_statement::currency(code),
            _ => None,
        };
        if result.currency.is_none() {
            result.rejected_currency = true;
            issue(result, path, currency.line, currency.raw, "EN_CSV_WAEHRUNG_UNGUELTIG");
            return;
        }
    }
    result.lines.push(line(path, &account_row, if english { en_statement::TITLE } else { ledger::TITLE }.into()));
    let mut identity = line(path, &period_row, format!("Kontoauszug {period} Konto {account}"));
    identity.evidence = Some(format!("{} / {}", visible(account_row.raw), visible(period_row.raw)));
    result.lines.push(identity);

    let mut slash = None;
    let with_recipient = loop {
        let Some(record) = required(&mut records, path, result) else { return; };
        if (!english && record.fields == HEADER)
            || (english && record.fields == ["Booking Date", "Description", "Amount"]) { break false; }
        if (!english && record.fields == RECIPIENT_HEADER)
            || (english && record.fields == ["Booking Date", "Description", "Amount", "Recipient", "Recipient ID", "Payment Provider"]) { break true; }
        match record.fields.as_slice() {
            [name, value] if english && name == "Date Format" => {
                if slash.is_some() || en_statement::SlashDate::from_label(value).is_none() {
                    issue(result, path, record.line, record.raw, "EN_CSV_DATUMSFORMAT_UNGUELTIG");
                    result.lines.clear();
                    return;
                }
                slash = en_statement::SlashDate::from_label(value);
            }
            [name, value] if !english && matches!(name.as_str(), "Anfangssaldo" | "Endsaldo") => {
                if !value.trim().is_empty() {
                    result.lines.push(line(path, &record, format!("{name} {}", signed(value))));
                }
            }
            [name, value] if english && matches!(name.as_str(), "Opening Balance" | "Closing Balance") => {
                let name = if name == "Opening Balance" { "Anfangssaldo" } else { "Endsaldo" };
                let parsed = en_statement::amount(value).unwrap_or_else(|| "INVALID".into());
                result.lines.push(line(path, &record, format!("{name} {parsed}")));
            }
            _ => {
                issue(result, path, record.line, record.raw, "CSV_SPALTEN_UNBEKANNT_ODER_MEHRDEUTIG");
                return;
            }
        }
    };

    while let Some(record) = records.next() {
        match record {
            Ok(record) => match record.fields.as_slice() {
                [empty] if empty.is_empty() => (),
                [date, label, cents, fields @ ..] if !label.trim().is_empty()
                    && fields.len() == if with_recipient { 3 } else { 0 } => {
                    let label = label.split_whitespace().collect::<Vec<_>>().join(" ");
                    let converted = if english {
                        en_statement::date(date.trim(), slash).zip(en_statement::amount(cents))
                    } else {
                        Some((date.trim().to_owned(), signed(cents)))
                    };
                    let Some((day, value)) = converted else {
                        issue(result, path, record.line, record.raw, "CSV_DATUM_ODER_BETRAG_UNGÜLTIG");
                        continue;
                    };
                    let normalized = format!("{day} {label} {value}");
                    let mut row = line(path, &record, normalized);
                    if let [name, id, provider] = fields {
                        let id = id.trim();
                        if !id.is_empty() && !crate::recipient_hints::valid_id(id)
                            || name.contains(char::is_control) || provider.contains(char::is_control) {
                            issue(result, path, record.line, record.raw, "CSV_EMPFAENGERFELDER_UNGÜLTIG");
                        } else if !name.trim().is_empty() {
                            row.recipient = Some(crate::recipient_hints::Recipient {
                                name: name.trim().into(), id: id.into(), provider: provider.trim().into(), source: None,
                            });
                        }
                    }
                    if !date.trim().contains(char::is_whitespace) && !cents.trim().contains(char::is_whitespace)
                        && ledger::booking(&row).is_some_and(|item| item.date.starts_with(period)) {
                        result.lines.push(row);
                    } else {
                        issue(result, path, record.line, record.raw, "CSV_DATUM_ODER_BETRAG_UNGÜLTIG");
                    }
                }
                _ => issue(result, path, record.line, record.raw, "CSV_BUCHUNGSFELDER_UNGÜLTIG"),
            },
            Err((number, raw)) => {
                issue(result, path, number, raw, "CSV_QUOTING_UNGÜLTIG · restliche Datensätze nicht eingelesen");
            }
        }
    }
}

fn signed(value: &str) -> String {
    let value = value.trim();
    if value.starts_with(['+', '-']) { value.into() } else { format!("+{value}") }
}
