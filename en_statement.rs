use crate::{profiles, reader::ReadResult};

pub const TITLE: &str = "ENGLISH STATEMENT";
pub fn currency(raw: &str) -> Option<&'static str> {
    ["EUR", "GBP", "USD"].into_iter().find(|code| raw.eq_ignore_ascii_case(code))
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum SlashDate { DayFirst, MonthFirst }
impl SlashDate {
    pub fn from_label(raw: &str) -> Option<Self> {
        match raw {
            "DD/MM/YYYY" => Some(Self::DayFirst),
            "MM/DD/YYYY" => Some(Self::MonthFirst),
            _ => None,
        }
    }
}

/// English-style decimals, optionally grouped with commas. Validate the entire
/// token before converting it to the core's canonical signed decimal string.
pub fn amount(raw: &str) -> Option<String> {
    let raw = raw.trim();
    let (sign, value) = match raw.as_bytes().first() {
        Some(b'-') => ('-', &raw[1..]),
        Some(b'+') => ('+', &raw[1..]),
        _ => ('+', raw),
    };
    let (whole, fraction) = value.split_once('.')?;
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    if fraction.len() != 2 || !digits(fraction) { return None; }
    let mut groups = whole.split(',');
    let lead = groups.next()?;
    if !digits(lead) || whole.contains(',') && lead.len() > 3
        || groups.any(|group| group.len() != 3 || !digits(group)) { return None; }
    let canonical = format!("{sign}{},{fraction}", whole.replace(',', ""));
    profiles::cents(&canonical)?;
    Some(canonical)
}

/// ISO and named-month dates only; never guess whether 03/04 means March or April.
pub fn date(raw: &str, slash: Option<SlashDate>) -> Option<String> {
    if raw.contains('/') {
        let mut parts = raw.split('/');
        let (a, b, y) = (parts.next()?, parts.next()?, parts.next()?);
        if parts.next().is_some() { return None; }
        let (d, m) = if slash? == SlashDate::DayFirst { (a, b) } else { (b, a) };
        return (d.len() == 2 && d.bytes().all(|b| b.is_ascii_digit())
            && profiles::valid_month(&format!("{y}-{m}"))).then(|| format!("{d}.{m}.{y}"));
    }
    let mut parts = raw.split('-');
    let (a, b, c) = (parts.next()?, parts.next()?, parts.next()?);
    if parts.next().is_some() { return None; }
    let (y, m, d) = if a.len() == 4 {
        (a, b, c)
    } else {
        let month = match b.to_ascii_lowercase().as_str() {
            "jan" => "01", "feb" => "02", "mar" => "03", "apr" => "04", "may" => "05", "jun" => "06",
            "jul" => "07", "aug" => "08", "sep" => "09", "oct" => "10", "nov" => "11", "dec" => "12",
            _ => return None,
        };
        (c, month, a)
    };
    (d.len() == 2 && d.bytes().all(|b| b.is_ascii_digit())
        && profiles::valid_month(&format!("{y}-{m}")))
        .then(|| format!("{d}.{m}.{y}")) // Calendar validation is shared in ledger::booking.
}

fn field<'a>(s: &'a str, key: &str) -> Option<&'a str> {
    let (name, value) = s.split_once(':')?;
    name.trim().eq_ignore_ascii_case(key).then(|| value.trim())
}

pub fn normalize(result: &mut ReadResult) {
    let lines = &mut result.lines;
    let Some(first) = lines.iter().position(|line| !line.text.trim().is_empty()) else { return; };
    if !lines[first].text.trim().eq_ignore_ascii_case("Account Statement") { return; }
    let values = |key| lines.iter().filter_map(|line| field(line.text.trim(), key)).collect::<Vec<_>>();
    let declared_currency = match values("Currency").as_slice() {
        [one] => currency(one),
        _ => None,
    };
    let slash = match values("Date format").as_slice() {
        [] => Some(None),
        [one] => SlashDate::from_label(one).map(Some),
        _ => None,
    };
    result.rejected_currency = declared_currency.is_none();
    let valid = declared_currency.is_some() && slash.is_some()
        && matches!(values("Account").as_slice(), [a] if !a.is_empty() && a.bytes().all(|b| b.is_ascii_digit()))
        && matches!(values("Period").as_slice(), [p] if profiles::valid_month(p));
    if !valid {
        result.issues.push(format!("EN_KONTO_MONAT_WAEHRUNG_ODER_DATUMSFORMAT_UNGUELTIG · {}", lines[first].cite()));
        lines.clear();
        return;
    }
    result.currency = declared_currency;
    let slash = slash.flatten();
    let account = values("Account")[0].to_owned();
    let period = values("Period")[0].to_owned();

    for (index, line) in lines.iter_mut().enumerate() {
        let raw = line.text.trim();
        let normalized = if index == first {
            TITLE.into()
        } else if field(raw, "Period").is_some() {
            format!("Kontoauszug {period} Konto {account}")
        } else if raw.is_empty() || field(raw, "Currency").is_some() || field(raw, "Account").is_some()
            || field(raw, "Date format").is_some() || raw.eq_ignore_ascii_case("Booking Date | Description | Amount") {
            String::new()
        } else if let Some(value) = field(raw, "Opening balance") {
            format!("Anfangssaldo {}", amount(value).unwrap_or_else(|| "INVALID".into()))
        } else if let Some(value) = field(raw, "Closing balance") {
            format!("Endsaldo {}", amount(value).unwrap_or_else(|| "INVALID".into()))
        } else {
            // Fixed table layout, not a heuristic over arbitrary PDF lines.
            let parts: Vec<_> = raw.split('|').map(str::trim).collect();
            match parts.as_slice() {
                [when, label, value] if !label.is_empty() => {
                    match (date(when, slash), amount(value)) {
                        (Some(when), Some(value)) => format!("{when} {label} {value}"),
                        _ => "UNRECOGNIZED".into(),
                    }
                }
                _ => "UNRECOGNIZED".into(),
            }
        };
        line.evidence = Some(std::mem::replace(&mut line.text, normalized));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_locale() {
        assert_eq!(amount("1,250.00").as_deref(), Some("+1250,00"));
        assert_eq!(amount("-10.01").as_deref(), Some("-10,01"));
        assert_eq!(amount("+1,000.01").as_deref(), Some("+1000,01"));
        for bad in ["1.250,00", "12,50.00", "1.0", "1,250", "1250.00 GBP", "$12.00", "1e2.00", "1,000,000,001.00"] {
            assert_eq!(amount(bad), None, "{bad}");
        }
        assert_eq!(date("2026-08-03", None).as_deref(), Some("03.08.2026"));
        assert_eq!(date("03-Aug-2026", None).as_deref(), Some("03.08.2026"));
        assert_eq!(date("08/03/2026", None), None);
        assert_eq!(date("08/03/2026", Some(SlashDate::MonthFirst)).as_deref(), Some("03.08.2026"));
        assert_eq!(date("08/03/2026", Some(SlashDate::DayFirst)).as_deref(), Some("08.03.2026"));
    }
}