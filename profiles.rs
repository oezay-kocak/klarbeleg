use crate::reader::Line;

pub const VERSION: &str = "de-fiktiv/5+en-eur/1";

#[derive(Debug, PartialEq, Eq)]
pub enum Kind { Payroll, Statement, MonthlyLedger, Unknown }

pub fn kind(lines: &[Line]) -> Kind {
    let payroll = lines.iter().any(|l| l.text.trim().eq_ignore_ascii_case("Gehaltsabrechnung"));
    let statement = lines.iter().any(|l| l.text.trim().eq_ignore_ascii_case("Kontoauszug"));
    let monthly = lines.iter().any(|l| matches!(l.text.trim(), crate::ledger::TITLE | crate::en_statement::TITLE));
    if monthly { return if payroll || statement { Kind::Unknown } else { Kind::MonthlyLedger }; }
    match (payroll, statement) {
        (true, false) => Kind::Payroll,
        (false, true) => Kind::Statement,
        _ => Kind::Unknown,
    }
}

pub fn cents(raw: &str) -> Option<i64> {
    let raw = raw.trim().strip_suffix(" EUR").unwrap_or(raw.trim());
    let (sign, raw) = match raw.as_bytes().first() {
        Some(b'-') => (-1, &raw[1..]),
        Some(b'+') => (1, &raw[1..]),
        _ => (1, raw),
    };
    let (whole, fract) = raw.split_once(',')?;
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    if fract.len() != 2 || !digits(fract) { return None; }
    let grouped: Vec<_> = whole.split('.').collect();
    if !digits(grouped[0]) || (grouped.len() > 1 && grouped[0].len() > 3)
        || grouped.iter().skip(1).any(|p| p.len() != 3 || !digits(p)) {
        return None;
    }
    // Bound a single entry to one billion euros, well within aggregate i64 bounds.
    let euros: i64 = grouped.concat().parse().ok()?;
    if euros > 1_000_000_000 { return None; }
    Some(sign * (euros * 100 + fract.parse::<i64>().ok()?))
}

pub fn valid_month(month: &str) -> bool {
    let Some((year, m)) = month.split_once('-') else { return false; };
    year.len() == 4 && year.bytes().all(|b| b.is_ascii_digit()) &&
        m.len() == 2 && m.bytes().all(|b| b.is_ascii_digit()) &&
        matches!(m.parse::<u8>(), Ok(1..=12))
}

pub fn fields(text: &str) -> Option<(&str, &str, i64)> {
    let (date, rest) = text.split_once(char::is_whitespace)?;
    let (month, day) = date.rsplit_once('-')?;
    if !valid_month(month) || day.len() != 2 || !day.bytes().all(|b| b.is_ascii_digit())
        || !matches!(day.parse::<u8>(), Ok(1..=31)) { return None; }
    let (label, value) = rest.rsplit_once('|')?;
    let label = label.trim();
    if label.is_empty() { return None; }
    Some((month, label, cents(value)?))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn signed_amounts() {
        assert_eq!(cents("-1.234,56 EUR"), Some(-123456));
        assert_eq!(cents("+20,05"), Some(2005));
        assert_eq!(cents("12.34,05"), None);
        assert_eq!(cents("12,0"), None);
    }
}
