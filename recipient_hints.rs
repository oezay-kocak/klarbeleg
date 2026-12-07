use std::{collections::{BTreeMap, BTreeSet}, fs, path::Path};
use crate::{ledger, reader::Line};

#[derive(Debug, Clone)]
pub struct Recipient {
    pub name: String,
    pub id: String,
    pub provider: String,
    pub source: Option<String>,
}

#[derive(Default)]
pub struct References {
    aliases: BTreeMap<String, BTreeSet<String>>,
    ids: BTreeSet<String>,
    providers: BTreeSet<String>,
}

fn normalize(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

pub fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64
        && id.bytes().all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, b'-' | b'_'))
}

impl References {
    pub fn load(path: &Path) -> Result<Self, String> {
        let text = fs::read_to_string(path).map_err(|error| format!("{} · {error}", path.display()))?;
        let mut rows = text.trim_start_matches('\u{feff}').lines();
        if rows.next() != Some("Typ\tID\tName") {
            return Err(format!("{} · Zeile 1 · Referenzkopf ungültig", path.display()));
        }
        let mut result = Self::default();
        for (offset, row) in rows.enumerate() {
            if row.trim().is_empty() || row.starts_with('#') { continue; }
            let fields: Vec<_> = row.split('\t').collect();
            match fields.as_slice() {
                ["Alias", id, label] if valid_id(id) && !label.trim().is_empty() => {
                    result.ids.insert((*id).into());
                    result.aliases.entry(normalize(label)).or_default().insert((*id).into());
                }
                ["Dienstleister", "", label] if !label.trim().is_empty() => {
                    result.providers.insert(normalize(label));
                }
                _ => return Err(format!("{} · Zeile {} · Referenzdatensatz ungültig", path.display(), offset + 2)),
            }
        }
        Ok(result)
    }
}

struct Payment<'a> {
    line: &'a Line,
    recipient: &'a Recipient,
    name: String,
    cents: i64,
    day: u8,
    date: String,
    unassigned: bool,
}

impl<'a> Payment<'a> {
    fn cite(&self) -> String {
        let booking = self.line.cite();
        match &self.recipient.source {
            Some(recipient) => format!("{booking} · {recipient}"),
            None => booking,
        }
    }

    fn new(line: &'a Line, unassigned: bool, references: &References) -> Option<Self> {
        let recipient = line.recipient.as_ref()?;
        let name = normalize(&recipient.name);
        if name.is_empty() || references.providers.contains(&name)
            || name == normalize(&recipient.provider) {
            return None;
        }
        let booking = ledger::booking(line)?;
        if booking.cents >= 0 { return None; }
        let day = booking.date.rsplit_once('-')?.1.parse().ok()?;
        Some(Self { line, recipient, name, cents: booking.cents, day, date: booking.date, unassigned })
    }
}

enum Evidence<'a> { Known(&'a str), Collision, Unknown }

fn evidence<'a>(payment: &Payment<'_>, references: &'a References, observed_collision: bool) -> Evidence<'a> {
    let aliases = references.aliases.get(&payment.name);
    if observed_collision || aliases.is_some_and(|ids| ids.len() != 1) {
        return Evidence::Collision;
    }
    let alias_id = aliases.and_then(|ids| ids.first()).map(String::as_str);
    let given_id = payment.recipient.id.as_str();
    if let Some(id) = alias_id {
        if !given_id.is_empty() && id != given_id {
            return Evidence::Collision;
        }
        return Evidence::Known(id);
    }
    if let Some(id) = references.ids.get(given_id) {
        return Evidence::Known(id);
    }
    Evidence::Unknown
}

pub fn collect<'a>(rows: impl Iterator<Item = (&'a Line, bool)>, references: &References, out: &mut Vec<String>) {
    let payments: Vec<_> = rows.filter_map(|(line, unassigned)| Payment::new(line, unassigned, references)).collect();
    let mut observed: BTreeMap<&str, BTreeSet<&str>> = BTreeMap::new();
    for payment in &payments {
        if !payment.recipient.id.is_empty() {
            observed.entry(&payment.name).or_default().insert(&payment.recipient.id);
        }
    }
    let mut groups: BTreeMap<(&str, &str), Vec<&Payment<'_>>> = BTreeMap::new();
    for payment in &payments {
        let conflict = observed.get(payment.name.as_str()).is_some_and(|ids| ids.len() > 1);
        match evidence(payment, references, conflict) {
            Evidence::Known(id) => out.push(format!(
                "EMPFAENGER_REFERENZ · lokale Inkasso-Prüfliste · ID {id} · {} · {:+} Cent · {}",
                payment.recipient.name, payment.cents, payment.cite())),
            Evidence::Collision => out.push(format!(
                "EMPFAENGER_REFERENZ_OFFEN · Namens- oder ID-Konflikt · {} · {}",
                payment.recipient.name, payment.cite())),
            Evidence::Unknown if payment.recipient.id.is_empty() && !payment.name.contains(' ') => {
                out.push(format!("EMPFAENGER_ZUORDNUNG_OFFEN · keine eindeutige Empfängeridentität · {} · {}",
                    payment.recipient.name, payment.cite()));
            }
            Evidence::Unknown if payment.unassigned && matches!(payment.cents, -1000 | -2000 | -5000) => {
                let id = payment.recipient.id.as_str();
                // With no stable ID, only a multiword name is specific enough for this hint.
                if !id.is_empty() || payment.name.contains(' ') {
                    let key = if id.is_empty() { ("Name", payment.name.as_str()) } else { ("ID", id) };
                    groups.entry(key).or_default().push(payment);
                }
            }
            Evidence::Unknown => (),
        }
    }
    for group in groups.values_mut() {
        group.sort_by_key(|payment| payment.day);
        let mut end = 0;
        let mut best = 0..0;
        for start in 0..group.len() {
            while end < group.len() && group[end].day - group[start].day <= 7 {
                end += 1;
            }
            if end - start > best.len() { best = start..end; }
        }
        if best.len() < 3 { continue; }
        let series = &group[best];
        let first = series[0];
        let last = series[series.len() - 1];
        let amounts = series.iter().map(|p| format!("{:+}", p.cents)).collect::<Vec<_>>().join(", ");
        let sources = series.iter().map(|p| p.cite()).collect::<Vec<_>>().join(" · ");
        out.push(format!(
            "KLEINBETRAGSERIE · {} · {} Abbuchungen · {} bis {} ({} Tage) · Beträge in Cent: {amounts} · {sources}",
            first.recipient.name, series.len(), first.date, last.date, last.day - first.day));
    }
}
