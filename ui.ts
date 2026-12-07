type Source = { document: number; file: string; page?: number; line: number; excerpt: string };
type Entry = { kind: string; title: string; amount?: number; sources: Source[] };
type Currency = "EUR" | "GBP" | "USD";
type Result = { currency: Currency; month: string; status: string; summary: Record<string, number>; records: Entry[]; files: string[] };

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const notice = element<HTMLParagraphElement>("notice");
const demo = element<HTMLButtonElement>("demo");
const submit = element<HTMLButtonElement>("submit");
const filesInput = element<HTMLInputElement>("files");
const bookingSearch = element<HTMLInputElement>("booking-search");
const bookingDirection = element<HTMLSelectElement>("booking-direction");
type Language = "en" | "de";
const languagePicker = element<HTMLSelectElement>("language");
let language: Language = "en";
try { if (localStorage.getItem("klarbeleg-language") === "de") language = "de"; } catch {}
const formatters = new Map<string, Intl.NumberFormat>();
const currencyPicker = element<HTMLSelectElement>("currency");
const dictionary: Record<string, string> = {
  "Klarbeleg · Prüfplatz": "Klarbeleg · Review workspace",
  "Finanzdokumente": "Financial documents",
  "Lokal auf diesem PC": "Local on this PC",
  "Prüfplatz": "Review workspace",
  "Haushaltsprüfung": "Household budget review",
  "Kontoauszüge abgleichen und nachvollziehen, welche Buchungen in die Haushaltsrechnung einfließen.": "Reconcile bank statements and see which transactions contribute to the household budget.",
  "Beispiel laden": "Load sample",
  "Belege und Vorgaben": "Documents and budget inputs",
  "Dateien auswählen und den Prüfmonat festlegen.": "Choose files and set the review month.",
  "Belege auswählen": "Choose documents",
  "Dateien hier ablegen oder auswählen": "Drop files here or choose files",
  "PDF, CSV, TXT und Bilder · bis zu 12 Dateien": "PDF, CSV, TXT and images · up to 12 files",
  "Prüfmonat": "Review month",
  "Miete (pro Monat)": "Rent (per month)",
  "Währung für Vorgaben": "Override currency",
  "Lebenshaltung (pro Monat)": "Living costs (per month)",
  "Aus Buchungen": "From transactions",
  "Eigene Beträge ersetzen erkannte Werte und müssen zur Belegwährung passen. Ohne Vorgaben wird die Währung automatisch erkannt.": "Custom amounts replace detected values and must use the document currency. With no overrides, the currency is detected automatically.",
  "Die Unterlagen verwenden unterschiedliche Währungen. Bitte pro Währung getrennt prüfen.": "The documents use different currencies. Run a separate review for each currency.",
  "Die Währung ist nicht eindeutig oder wird nicht unterstützt. Erlaubt sind EUR, GBP und USD.": "The currency is unclear or unsupported. Use EUR, GBP or USD.",
  "Die Währung der eigenen Vorgaben muss der Währung der Belege entsprechen.": "Override currency must match the document currency.",
  "Nur EUR, GBP und USD werden unterstützt.": "Only EUR, GBP and USD are supported.",
  "OCR bei Scans": "OCR for scans",
  "Bereit zur Prüfung": "Ready to review",
  "Dateien prüfen": "Review files",
  "Noch keine Auswertung": "No results yet",
  "Mit dem fiktiven Beispiel kannst du ausprobieren, wie Klarbeleg Buchungen, Hinweise und Fundstellen anzeigt.": "Load the fictional sample to explore transactions, review notes and source excerpts.",
  "Prüfergebnis": "Review results",
  "Ergebnis": "Results",
  "Haushaltsrechnung": "Household budget",
  "Kontoabgleich": "Account reconciliation",
  "Salden": "Balances",
  "Buchungen": "transactions",
  "Buchungen suchen": "Search transactions",
  "Buchungen filtern": "Filter transactions",
  "Alle Buchungen": "All transactions",
  "Eingänge": "Incoming",
  "Ausgänge": "Outgoing",
  "Beschreibung · Fundstelle": "Description · Source",
  "Betrag": "Amount",
  "Keine Buchungen für diesen Filter.": "No transactions match this filter.",
  "Empfängerhinweise": "Payee notes",
  "Weitere Prüfpunkte": "Other review items",
  "Belegstelle": "Source excerpt",
  "Originaltext": "Original text",
  "Wähle eine Buchung, Kennzahl oder einen Hinweis aus, um die Fundstelle zu sehen.": "Select a transaction, total or review note to see its source.",
  "· Lokale, manuelle Haushaltsprüfung": "· Local household review",
  "Kreditentscheidungen erfolgen außerhalb von Klarbeleg.": "Klarbeleg does not make lending decisions.",
  "Seite": "Page",
  "Zeile": "Line",
  "Konto": "Account",
  "Anfang": "Opening",
  "Ende": "Closing",
  "Abgeglichen": "Reconciled",
  "Offen": "Unresolved",
  "Differenz": "difference",
  "Abgleich offen": "Reconciliation pending",
  "Listentreffer": "Reference match",
  "Referenz offen": "Unresolved reference",
  "Empfänger offen": "Unresolved payee",
  "Kurze Zahlungsserie": "Short payment series",
  "Buchung": "transaction",
  "von": "of",
  "Zur Buchung": "Go to transaction",
  "Für diese Position liegt keine einzelne Belegstelle vor.": "No individual source excerpt is available for this item.",
  "Fundstelle": "source reference",
  "Fundstellen": "source references",
  "Berechnung": "Calculation",
  "Vorläufig · manuell prüfen": "Provisional · manual review",
  "Ausgewertet": "Reviewed",
  "Kein Kontoabgleich verfügbar.": "No account reconciliation available.",
  "Keine Empfängerhinweise.": "No payee notes.",
  "Keine einzeln ausgewiesenen Buchungen.": "No individual transactions shown.",
  "Keine weiteren Prüfpunkte.": "No other review items.",
  "Haushaltssaldo": "Household balance",
  "Vorläufiger Betrag": "Provisional amount",
  "Nach laufenden Ausgaben": "After ongoing expenses",
  "Gehalt": "Salary",
  "Berücksichtigtes Einkommen": "Income included",
  "Miete": "Rent",
  "Eigener Betrag": "Custom amount",
  "Erkannte Mietbuchungen": "Detected rent payments",
  "Lebenshaltung": "Living costs",
  "Eigene Pauschale": "Custom allowance",
  "Erkannte Ausgaben": "Detected spending",
  "Laufende Raten": "Loan payments",
  "Erkannte Verpflichtungen": "Detected commitments",
  "1 Beleg": "1 document",
  "Belege": "documents",
  "Belege werden lokal geprüft …": "Reviewing documents locally …",
  "Lokale Prüfung fehlgeschlagen.": "Local review failed.",
  "Datei konnte nicht gelesen werden.": "Could not read the file.",
  "Dateien ausgewählt": "files selected",
  "Bitte 1 bis 12 Dateien auswählen.": "Choose between 1 and 12 files.",
  "Maximal 12 MB pro Datei und 26 MB insgesamt.": "Maximum 12 MB per file and 26 MB total.",
  "Die ausgewählten Dateien sind zusammen zu groß.": "The selected files are too large in total.",
  "Ungültige lokale Anfrage.": "Invalid local request.",
  "Dateien fehlen.": "No files supplied.",
  "Bitte einen gültigen Prüfmonat angeben.": "Enter a valid review month.",
  "Ungültige Datei.": "Invalid file.",
  "Dieses Dateiformat wird nicht unterstützt.": "This file format is not supported.",
  "Leere Datei oder mehr als 12 MB pro Datei.": "Empty file or over the 12 MB file limit.",
  "Lokale Auswertung fehlgeschlagen. Bitte Setup und Dateiformat prüfen.": "Local review failed. Check the setup and file format.",
  "Sprache": "Language"
};
const reportPhrases: Record<string, string> = {
  "ÜBERLAPPENDER_KONTOIMPORT · Auszüge für denselben Monat gesperrt": "Duplicate account import · statements for the same month were excluded",
  "KONTOIDENTITÄT_UNKLAR · CSV und Auszüge ohne vergleichbare Konto-ID gesperrt": "Unclear account identity · CSV and statements without matching account IDs were excluded",
  "Identische Auslese ausgeschlossen": "Duplicate extracted document excluded",
  "Dokumenttyp prüfen": "Review document type",
  "Positives Netto prüfen": "Check the positive net amount",
  "Eindeutigen Zeitraum und Nettobetrag prüfen": "Verify the statement period and net amount",
  "Buchungszeile oder Pflichtfeld prüfen": "Review transaction line or required field",
  "Manuell prüfen: belegter Inkasso-/Pfändungstext": "Manual review: collection or garnishment wording found",
  "Betrag oder Zuordnung prüfen": "Review amount or classification",
  "Gehaltsabrechnung fehlt zum Abgleich": "Payslip missing for reconciliation",
  "Gehaltsgutschrift fehlt zum Abgleich": "Salary deposit missing for reconciliation",
  "Eindeutiges Gehalt prüfen; Zwischensumme ohne Gehalt": "Verify salary; subtotal excludes salary",
  "Gehaltskandidat": "Possible salary",
  "Manuell prüfen: wiederholter belegter Ratentext": "Manual review: repeated loan payment description",
  "Mietkosten oder belegte Mietfreiheit prüfen": "Verify rent costs or evidence that no rent is due",
  "Lebenshaltungskosten prüfen": "Verify living costs",
  "Saldo fehlt oder widerspricht weiterer Fundstelle": "Balance missing or inconsistent with another source",
  "Abrechnungsmonat oder Konto fehlt": "Statement month or account is missing",
  "Widersprüchliche Konto- oder Monatsköpfe": "Conflicting account or month headers",
  "Kontoabgleich offen:": "Unreconciled account:",
  "Cent Differenz": "cents difference",
  "Anfangs- oder Endsaldo nicht eindeutig": "Opening or closing balance is unclear",
  "Miete: manuelle Vorgabe, beobachtetes Ist": "Rent: custom amount; detected total",
  "Lebenshaltung: manuelle Pauschale, beobachtetes Ist": "Living costs: custom allowance; detected total",
  "Miete: Ist-Beleg dokumentiert, manuelle Miete in Summe": "Rent: transaction retained, custom amount used",
  "Lebenshaltung: Ist-Beleg dokumentiert, Beispielpauschale in Summe": "Living costs: transaction retained, allowance used",
  "Miete: expliziter Buchungstext": "Rent: explicit transaction description",
  "Lebenshaltung: expliziter Buchungstext": "Living costs: explicit transaction description",
  "Laufende Rate: expliziter Buchungstext": "Loan payment: explicit transaction description",
  "Eigenübertrag: explizit bezeichnet, neutral": "Own-account transfer: explicitly identified, excluded from budget",
  "Gehaltsabgleich: ein Netto und eine Gehaltsgutschrift mit identischem Betrag im gewählten Monat": "Salary reconciliation: one net payslip amount matches one deposit in the selected month",
  "Gehalt: explizite Kontogutschrift": "Salary: explicit deposit",
  "Gehalt: ausgewiesenes Netto": "Salary: reported net pay",
  "lokale Inkasso-Prüfliste": "local collections reference list",
  "keine eindeutige Empfängeridentität": "payee identity is unclear",
  "Buchungen ·": "transactions ·",
  "Beträge in Cent:": "amounts in cents:",
  "Tage)": "days)",
  " bis ": " to ",
  "Bitte einen Betrag ohne Tausendertrennzeichen eingeben (z. B. 850,50).": "Enter an amount without thousands separators (e.g. 850.50).",
  "Betrag ist zu groß.": "Amount is too large.",
  "KEINE_LESBAREN_ZEILEN": "No readable lines",
  "DATEIFORMAT_UNBEKANNT": "Unknown document format",
  "CSV_UTF8_LESEN": "Could not read UTF-8 CSV",
  "TXT_LESEN": "Could not read text file",
  "OCR_OHNE_TEXT": "OCR found no text",
  "OCR_FEHLER": "OCR error",
  "PDF_FEHLER": "PDF error",
  " Cent": " cents"
};
const phraseEntries = Object.entries(reportPhrases);
const t = (value: string) => language === "en" ? (dictionary[value] ?? value) : value;
function words(value: string) {
  if (activeResult?.currency === "GBP") value = value.replace(/(\d) Cent\b/g, "$1 Pence");
  if (language === "de") return value;
  let out = value;
  for (const [de, english] of phraseEntries) out = out.replaceAll(de, () => english);
  return t(out);
}
const countLabel = (n: number) => n + " " + t(n === 1 ? "Buchung" : "Buchungen");
const attributeNames = ["placeholder", "aria-label"] as const;
const staticLabels: ((lang: Language) => void)[] = [];
const tree = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
for (let node = tree.nextNode(); node; node = tree.nextNode()) {
  const german = node.textContent ?? "";
  const key = german.trim();
  const english = key === "Buchungen" ? "Transactions" : dictionary[key];
  if (!english) continue;
  const target = node;
  staticLabels.push((lang) => { target.textContent = lang === "en" ? german.replace(key, () => english) : german; });
}
for (const node of document.querySelectorAll("[placeholder], [aria-label]")) {
  for (const attr of attributeNames) {
    const german = node.getAttribute(attr);
    if (!german || !dictionary[german]) continue;
    staticLabels.push((lang) => node.setAttribute(attr, lang === "en" ? dictionary[german] : german));
  }
}
let activeResult: Result | undefined;
let lastError = "";
function applyLanguage() {
  document.documentElement.lang = language;
  document.title = t("Klarbeleg · Prüfplatz");
  languagePicker.value = language;
  for (const renderLabel of staticLabels) renderLabel(language);
  updateFiles();
  if (activeResult) {
    const previous = document.querySelector<HTMLElement>('#results button[aria-pressed="true"]')?.dataset.selection;
    const search = bookingSearch.value, direction = bookingDirection.value;
    render(activeResult);
    bookingSearch.value = search;
    bookingDirection.value = direction;
    bookingSearch.dispatchEvent(new Event("input"));
    if (previous) Array.from(document.querySelectorAll<HTMLButtonElement>("#results [data-selection]")).find((b) => b.dataset.selection === previous)?.click();
  } else if (lastError) notice.textContent = words(lastError);
  else notice.textContent = t(notice.dataset.state === "working" ? "Belege werden lokal geprüft …" : "Bereit zur Prüfung");
}


function create<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
const money = (cents: number) => {
  const currency = activeResult?.currency ?? "EUR";
  const key = language + currency;
  if (!formatters.has(key)) formatters.set(key, new Intl.NumberFormat(language === "de" ? "de-DE" : "en-IE",
    { style: "currency", currency }));
  return formatters.get(key)!.format(cents / 100);
};
const address = (source: Source) => [source.file, source.page ? t("Seite") + " " + source.page : "", t("Zeile") + " " + source.line]
  .filter(Boolean).join(" · ");
const samePlace = (a: Source, b: Source) => a.document === b.document && a.page === b.page && a.line === b.line;

function title(entry: Entry) {
  if (entry.kind === "account") {
    const total = entry.title.match(/^KONTO (\S+) \S+ ANFANG_CENT=(-?\d+) ENDE_CENT=(-?\d+) BUCHUNGEN=(\d+) SUMME_CENT=-?\d+ DIFFERENZ_CENT=(-?\d+)$/);
    if (total) {
      const [, account, opening, closing, count, difference] = total;
      const status = Number(difference) === 0 ? t("Abgeglichen") : t("Offen") + ": " + money(Number(difference)) + " " + t("Differenz");
      return t("Konto") + " " + account + " · " + countLabel(Number(count)) + " · " + t("Anfang") + " " + money(Number(opening))
        + " · " + t("Ende") + " " + money(Number(closing)) + " · " + status;
    }
    const partial = entry.title.match(/^KONTO_TEIL (\S+) \S+ (ANFANG|ENDE)_CENT=(-?\d+)$/);
    if (partial) {
      return t("Konto") + " " + partial[1] + " · " + t(partial[2] === "ANFANG" ? "Anfang" : "Ende") + " "
        + money(Number(partial[3])) + " · " + t("Abgleich offen");
    }
  }
  if (entry.kind === "booking") return entry.title;
  return words(entry.title.replace(/^EMPFAENGER_REFERENZ · /, t("Listentreffer") + " · ")
    .replace(/^EMPFAENGER_REFERENZ_OFFEN · /, t("Referenz offen") + " · ")
    .replace(/^EMPFAENGER_ZUORDNUNG_OFFEN · /, t("Empfänger offen") + " · ")
    .replace(/^KLEINBETRAGSERIE · /, t("Kurze Zahlungsserie") + " · ")
    .replace(/^PRÜFEN · /, ""));
}

function render(result: Result) {
  activeResult = result;
  const entryIndices = new Map(result.records.map((entry, index) => [entry, index]));
  const actionButtons = new Map<Entry, HTMLButtonElement>();
  const bookings = result.records.filter((row) => row.kind === "booking");
  let selected: HTMLButtonElement | undefined;
  const evidencePanel = element("evidence-panel");
  const hintRows = result.records.filter((row) => row.kind === "hint");
  const reviewRows = result.records.filter((row) => row.kind === "review");
  const filterBookings = () => {
    const query = bookingSearch.value.trim().toLocaleLowerCase("de");
    let matches = 0;
    for (const entry of bookings) {
      const row = actionButtons.get(entry);
      if (!row) continue;
      const text = (row.textContent ?? "").toLocaleLowerCase("de");
      const direction = bookingDirection.value;
      row.hidden = !text.includes(query) || (direction === "in" && !(Number(entry.amount) > 0)) ||
        (direction === "out" && !(Number(entry.amount) < 0));
      if (!row.hidden) matches++;
    }
    element("booking-empty").hidden = !bookings.length || matches > 0;
    element("booking-count").textContent = matches === bookings.length ? countLabel(bookings.length) : matches + " " + t("von") + " " + countLabel(bookings.length);
  };
  const choose = (button: HTMLButtonElement) => {
    selected?.setAttribute("aria-pressed", "false");
    selected = button;
    selected.setAttribute("aria-pressed", "true");
  };
  const show = (label: string, entries: Entry[], button: HTMLButtonElement) => {
    choose(button);
    const detail = element("detail");
    element("detail-prompt").textContent = label;
    detail.replaceChildren();
    evidencePanel.classList.add("has-selection");
    const seen = new Set<string>();
    for (const entry of entries) {
      if (entry.kind === "calculation" && entry.sources.length === 0) {
        detail.append(create("p", title(entry), "calc-note"));
      }
      for (const source of entry.sources) {
        const key = source.document + ':' + address(source) + source.excerpt;
        if (seen.has(key)) continue;
        seen.add(key);
        const card = create("div", undefined, "evidence");
        card.append(create("strong", address(source)), create("pre", source.excerpt));
        const booking = bookings.find((row) => row.sources.some((item) => samePlace(item, source)));
        const target = booking && actionButtons.get(booking);
        if (target && target !== button) {
          const link = create("button", t("Zur Buchung"), "jump");
          link.type = "button";
          link.addEventListener("click", () => {
            if (target.hidden) {
              bookingSearch.value = ""; bookingDirection.value = "all"; filterBookings();
            }
            target.click();
            target.scrollIntoView({ block: "center" });
            target.focus({ preventScroll: true });
          });
          card.append(link);
        }
        detail.append(card);
      }
    }
    if (!detail.childElementCount) detail.append(create("p", t("Für diese Position liegt keine einzelne Belegstelle vor.")));
    element("detail-count").textContent = seen.size ? seen.size + " " + t(seen.size === 1 ? "Fundstelle" : "Fundstellen") : t("Berechnung");
    if (matchMedia("(max-width: 800px)").matches) {
      element("detail-title").focus({ preventScroll: true });
      evidencePanel.scrollIntoView({ block: "nearest", behavior: "auto" });
    }
  };
  const section = (id: string, entries: Entry[], empty: string) => {
    const target = element(id);
    target.replaceChildren();
    if (!entries.length) target.append(create("p", t(empty), "empty"));
    for (const entry of entries) {
      const button = create("button", undefined, "row");
      button.type = "button";
      button.setAttribute("aria-pressed", "false");
      button.dataset.selection = "entry-" + entryIndices.get(entry);
      const heading = title(entry);
      const booking = heading.match(/^BUCHUNG (\S+) [+-]\d+ Cent · (.*)$/);
      const header = create("span", booking ? booking[2] : heading);
      if (entry.sources.length) {
        header.append(create("small", [booking?.[1], address(entry.sources[0])].filter(Boolean).join(" · ")));
      }
      button.append(header);
      if (entry.amount !== undefined) button.append(create("strong", money(entry.amount), entry.amount > 0 ? "amount in" : "amount"));
      button.addEventListener("click", () => show(booking ? booking[2] + " · " + booking[1] : heading, [entry], button));
      actionButtons.set(entry, button);
      target.append(button);
    }
  };
  const monthDate = new Date(result.month + "-02T12:00:00Z");
  element("period").textContent = t("Haushaltsrechnung") + " · " + new Intl.DateTimeFormat(language === "de" ? "de-DE" : "en-IE", { month: "long", year: "numeric", timeZone: "UTC" }).format(monthDate);
  element("state").textContent = t(result.status === "VORLÄUFIG" ? "Vorläufig · manuell prüfen" : "Ausgewertet");
  element("state").dataset.level = result.status === "VORLÄUFIG" ? "review" : "clear";
  element("hint-count").textContent = String(hintRows.length);
  element("review-count").textContent = String(reviewRows.length);
  element("booking-count").textContent = countLabel(bookings.length);
  section("accounts", result.records.filter((row) => row.kind === "account"), "Kein Kontoabgleich verfügbar.");
  section("hints", result.records.filter((row) => row.kind === "hint"), "Keine Empfängerhinweise.");
  section("bookings", bookings, "Keine einzeln ausgewiesenen Buchungen.");
  section("review", reviewRows, "Keine weiteren Prüfpunkte.");
  bookingSearch.value = ""; bookingDirection.value = "all";
  bookingSearch.oninput = bookingDirection.onchange = filterBookings;
  filterBookings();
  const metrics = element("metrics");
  metrics.replaceChildren();
  const calculation = result.records.filter((row) => row.kind === "calculation");
  for (const [key, label, pattern, note] of [
    ["SALDO", "Haushaltssaldo", /./, result.status === "VORLÄUFIG" ? "Vorläufiger Betrag" : "Nach laufenden Ausgaben"],
    ["GEHALT", "Gehalt", / · Gehalt/, "Berücksichtigtes Einkommen"],
    ["MIETE", "Miete", / · Miete:/, calculation.some((r) => /Miete: manuelle Vorgabe/.test(r.title)) ? "Eigener Betrag" : "Erkannte Mietbuchungen"],
    ["LEBEN", "Lebenshaltung", / · Lebenshaltung:/, calculation.some((r) => /Lebenshaltung: manuelle Pauschale/.test(r.title)) ? "Eigene Pauschale" : "Erkannte Ausgaben"],
    ["RATEN", "Laufende Raten", / · Laufende Rate:/, "Erkannte Verpflichtungen"],
  ] as const) {
    const button = create("button", undefined, "metric");
    button.type = "button";
    button.setAttribute("aria-pressed", "false");
    button.dataset.key = key;
    button.dataset.selection = "metric-" + key;
    if (key === "SALDO" && (result.summary[key] ?? 0) < 0) button.dataset.tone = "negative";
    button.append(create("small", t(label)), create("strong", money(result.summary[key] ?? 0)), create("small", t(note), "metric-sub"));
    button.addEventListener("click", () => show(t(label), calculation.filter((row) => pattern.test(row.title)), button));
    metrics.append(button);
  }
  element("detail").replaceChildren();
  element("detail-prompt").textContent = t("Wähle eine Buchung, Kennzahl oder einen Hinweis aus, um die Fundstelle zu sehen.");
  evidencePanel.classList.remove("has-selection");
  element("detail-count").textContent = t("Originaltext");
  element("empty-view").hidden = true;
  element("results").hidden = false;
  notice.textContent = (result.files.length === 1 ? t("1 Beleg") : result.files.length + " " + t("Belege")) + " · " + result.files.join(", ");
}

async function submitRequest(url: string, body: () => Promise<unknown>) {
  activeResult = undefined;
  lastError = "";
  submit.disabled = demo.disabled = true;
  notice.classList.remove("error");
  notice.dataset.state = "working";
  element("import").setAttribute("aria-busy", "true");
  element("empty-view").hidden = true;
  notice.textContent = t("Belege werden lokal geprüft …");
  element("results").hidden = true;
  try {
    const response = await fetch(url, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(await body()),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    if (!element<HTMLInputElement>("rent").value.trim() && !element<HTMLInputElement>("living").value.trim()) {
      currencyPicker.value = result.currency;
    }
    render(result);
  } catch (error) {
    notice.classList.add("error");
    lastError = error instanceof Error ? error.message : "Lokale Prüfung fehlgeschlagen.";
    notice.textContent = words(lastError);
    element("empty-view").hidden = false;
  } finally {
    delete notice.dataset.state;
    element("import").removeAttribute("aria-busy");
    submit.disabled = demo.disabled = false;
  }
}

function encode(file: File) {
  return new Promise<{ name: string; data: string }>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("error", () => reject(new Error("Datei konnte nicht gelesen werden.")));
    reader.addEventListener("load", () => resolve({ name: file.name, data: String(reader.result).split(",", 2)[1] }));
    reader.readAsDataURL(file);
  });
}

const dropzone = element("dropzone");
function updateFiles() {
  const files = Array.from(filesInput.files ?? []);
  element("file-summary").textContent = files.length === 0 ? t("Dateien hier ablegen oder auswählen") :
    files.length === 1 ? files[0].name : files.length + " " + t("Dateien ausgewählt") + " · " + files[0].name;
}
filesInput.addEventListener("change", updateFiles);
for (const name of ["dragenter", "dragover", "dragleave", "drop"] as const) {
  dropzone.addEventListener(name, (event) => {
    event.preventDefault();
    dropzone.classList.toggle("is-dragging", name === "dragenter" || name === "dragover");
    if (name === "drop" && event.dataTransfer?.files.length && !submit.disabled) {
      filesInput.files = event.dataTransfer.files;
      updateFiles();
    }
  });
}

function budget() {
  const rent = element<HTMLInputElement>("rent").value, living = element<HTMLInputElement>("living").value;
  return { rent, living, currency: currencyPicker.value };
}

demo.addEventListener("click", () => {
  element<HTMLInputElement>("month").value = "2026-08";
  void submitRequest("/api/demo", async () => budget());
});
element<HTMLFormElement>("import").addEventListener("submit", (event) => {
  event.preventDefault();
  void submitRequest("/api/analyze", async () => {
    const files = Array.from(element<HTMLInputElement>("files").files || []);
    if (!files.length || files.length > 12) throw new Error("Bitte 1 bis 12 Dateien auswählen.");
    if (files.some((file) => file.size > 12 * 1024 * 1024) ||
        files.reduce((size, file) => size + file.size, 0) > 26 * 1024 * 1024) {
      throw new Error("Maximal 12 MB pro Datei und 26 MB insgesamt.");
    }
    return {
      ...budget(),
      files: await Promise.all(files.map(encode)),
      month: element<HTMLInputElement>("month").value,
      ocr: element<HTMLInputElement>("ocr").checked,
    };
  });
});

languagePicker.addEventListener("change", () => {
  language = languagePicker.value === "de" ? "de" : "en";
  try { localStorage.setItem("klarbeleg-language", language); } catch {}
  applyLanguage();
});
applyLanguage();
