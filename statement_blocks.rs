use std::collections::BTreeMap;
use crate::{ledger, reader::ReadResult, recipient_hints::Recipient};

pub const MARKER: &str = "BUCHUNGSDETAILS";

fn tagged<'a>(line: &'a str, label: &str) -> Option<(&'a str, &'a str)> {
    let (kind, rest) = line.trim().split_once(char::is_whitespace)?;
    if !kind.eq_ignore_ascii_case(label) { return None; }
    let (tag, value) = rest.trim().split_once(char::is_whitespace).unwrap_or((rest.trim(), ""));
    if !(3..=12).contains(&tag.len()) || !tag.bytes().all(|b| b.is_ascii_alphabetic()) {
        return None;
    }
    Some((tag, value.trim()))
}

pub fn enrich(result: &mut ReadResult) {
    if !result.lines.iter().any(|line| line.text.trim() == MARKER) { return; }

    let mut counts: BTreeMap<(usize, String), (usize, usize)> = BTreeMap::new();
    for line in &result.lines {
        if let Some((tag, _)) = tagged(&line.text, "Posten") {
            counts.entry((line.page, tag.to_ascii_lowercase())).or_default().0 += 1;
        } else if let Some((tag, _)) = tagged(&line.text, "Empfaenger") {
            counts.entry((line.page, tag.to_ascii_lowercase())).or_default().1 += 1;
        }
    }

    let mut input = std::mem::take(&mut result.lines).into_iter().peekable();
    while let Some(mut line) = input.next() {
        if let Some((tag, payload)) = tagged(&line.text, "Posten") {
            let key = (line.page, tag.to_ascii_lowercase());
            let payload = payload.to_owned();
            let original = std::mem::replace(&mut line.text, payload);
            line.evidence = Some(original);
            let adjacent = input.peek().is_some_and(|next| {
                line.page == next.page && next.number == line.number + 1
                    && tagged(&next.text, "Empfaenger")
                        .is_some_and(|(child, _)| child.eq_ignore_ascii_case(&key.1))
            });
            if ledger::booking(&line).is_none() {
                result.issues.push(format!("Buchungsblock unlesbar · {}", line.cite()));
                if adjacent {
                    let source = input.next().expect("adjacent line");
                    result.issues.push(format!("Empfänger ohne lesbare Buchung · {}", source.cite()));
                }
                continue;
            }
            let mut resolved = false;
            if adjacent {
                let source = input.next().expect("adjacent line");
                let (_, name) = tagged(&source.text, "Empfaenger").expect("validated tag");
                if counts.get(&key) == Some(&(1, 1)) && name.chars().any(char::is_alphabetic)
                    && !name.contains(['?', '\u{fffd}']) && !name.eq_ignore_ascii_case("unlesbar") {
                    line.recipient = Some(Recipient {
                        name: name.into(), id: String::new(), provider: String::new(), source: Some(source.cite()),
                    });
                    resolved = true;
                } else {
                    result.issues.push(format!("Empfängerfeld mehrdeutig oder unlesbar · {}", source.cite()));
                }
            }
            if !resolved {
                result.issues.push(format!("Empfängerzuordnung offen · {}", line.cite()));
            }
            result.lines.push(line);
        } else if tagged(&line.text, "Empfaenger").is_some() {
            result.issues.push(format!("Empfänger ohne eindeutig zugeordneten Posten · {}", line.cite()));
        } else {
            result.lines.push(line);
        }
    }
}
