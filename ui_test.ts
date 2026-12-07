import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.KLARBELEG_PLAYWRIGHT || "playwright");
const chrome = process.env.KLARBELEG_BROWSER || [
  join(process.env.ProgramFiles || "C:\\Program Files", "Google/Chrome/Application/chrome.exe"),
  join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Microsoft/Edge/Application/msedge.exe"),
].find(existsSync);
assert(chrome, "Chrome or Edge must be installed for the headless test.");

const profile = await mkdtemp(join(root, ".klarbeleg-browser-"));
const target = process.env.KLARBELEG_UI_TEST_URL;
const service = target ? undefined : spawn(process.execPath, ["ui-server.ts"], {
  cwd: root, windowsHide: true, env: { ...process.env, KLARBELEG_UI_PORT: "0" },
  stdio: ["ignore", "pipe", "inherit"],
});
let browser;
try {
  const url = target ?? await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Server did not start.")), 10000);
    service!.once("exit", (code) => reject(new Error("Server exited: " + code)));
    service!.stdout.on("data", (buffer) => {
      const location = buffer.toString().match(/http:\/\/127\.0\.0\.1:\d+/);
      if (location) { clearTimeout(timer); resolve(location[0]); }
    });
  });
  const originTest = await fetch(url + "/api/demo", {
    method: "POST", headers: { "Content-Type": "application/json", Origin: "http://invalid.test" }, body: "{}",
  });
  assert.equal(originTest.status, 403);
  browser = await chromium.launchPersistentContext(profile, {
    executablePath: chrome, headless: true, colorScheme: "dark", viewport: { width: 1920, height: 1080 },
    args: ["--disable-background-networking", "--disable-component-update", "--disable-sync"],
  });
  const page = browser.pages()[0] || await browser.newPage();
  const externalRequests: string[] = [];
  await page.route("**/*", (route) => {
    const request = route.request().url();
    if (request.startsWith(url + "/")) return route.continue();
    externalRequests.push(request);
    return route.abort();
  });
  page.on("pageerror", (error) => console.error(error));
  await page.goto(url);
  assert.equal(await page.locator("html").getAttribute("lang"), "en");
  assert.equal(await page.locator("html").evaluate((e) => getComputedStyle(e).colorScheme), "light");
  await page.getByRole("heading", { name: "Household budget review" }).waitFor();
  const demoPending = page.waitForResponse((response) =>
    response.url().endsWith("/api/demo") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Load sample" }).click();
  const demoResponse = await demoPending;
  assert.equal(demoResponse.status(), 200, await demoResponse.text());
  const demo = await demoResponse.json();
  assert.equal(demo.records.filter((row) => row.kind === "booking").length, 8,
    JSON.stringify(demo));
  await page.getByText("8 transactions", { exact: true }).waitFor({ timeout: 20000 });
  assert.match(await page.locator("#metrics").innerText(), /1,630\.42/);
  const enAlias = page.getByRole("button", { name: /Reference match.*Vareno Forderungsservice/ });
  await enAlias.click();
  const raw = await page.locator("#detail pre").allTextContents();
  assert(raw.some((s) => s.includes("Empfaenger Charlie")));
  assert.match(await page.locator("#detail").innerText(), /Page 1 · Line 10/);
  for (const width of [1440, 1024, 390]) {
    await page.setViewportSize({ width, height: 1040 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "English viewport overflow: " + width);
  }
  await page.setViewportSize({ width: 1920, height: 1080 });
  if (!target && process.env.KLARBELEG_TEST_SCREENSHOTS === "1") {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: join(root, "Klarbeleg-Light.png") });
  }
  await page.getByRole("combobox", { name: "Language" }).selectOption("de");
  assert.equal(await page.locator("html").getAttribute("lang"), "de");
  assert.deepEqual(await page.locator("#detail pre").allTextContents(), raw);
  assert.match(await page.locator("#detail").innerText(), /Seite 1 · Zeile 10/);
  await page.reload();
  await page.getByRole("heading", { name: "Haushaltsprüfung" }).waitFor();
  assert.equal(await page.locator("#language").inputValue(), "de");
  console.log("Language: English default, German persistence, unchanged source text, and light layout at 1440/1024/390px.");
  await page.getByRole("button", { name: "Beispiel laden" }).click();
  await page.getByText("8 Buchungen", { exact: true }).waitFor({ timeout: 20000 });
  assert.match(await page.locator("#metrics").innerText(), /2\.350,42/);
  assert.match(await page.locator("#accounts").innerText(), /Konto 27.*2\.520,42.*Abgeglichen/);
  const alias = page.getByRole("button", { name: /Listentreffer.*Vareno Forderungsservice/ });
  await alias.click();
  await page.locator("#detail").getByText(/Empfaenger Charlie Vareno Forderungsservice/).waitFor();
  assert.match(await page.locator("#detail").innerText(), /format-digital\.pdf · Seite 1 · Zeile 10/);
  if (!target && process.env.KLARBELEG_TEST_SCREENSHOTS === "1") {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: join(root, "portfolio-pruefplatz.png") });
  }
  await page.locator("#detail").getByRole("button", { name: "Zur Buchung" }).first().click();
  assert.match(await page.locator("#detail-prompt").innerText(), /Vorgang Rot/);
  await page.getByRole("button", { name: /Kurze Zahlungsserie.*Bastelgruppe/ }).click();
  assert.equal(await page.locator("#detail .evidence").count(), 6);

  await page.locator("#files").setInputFiles([join(root, "stress-data/format-digital.csv"),
    join(root, "stress-data/format-lohn.pdf")]);
  await page.getByRole("button", { name: "Dateien prüfen" }).click();
  await page.getByText("2 Belege · format-digital.csv, format-lohn.pdf").waitFor();
  await page.getByRole("button", { name: /Listentreffer.*Vareno Forderungsservice/ }).click();
  assert.match(await page.locator("#detail").innerText(), /format-digital\.csv · Zeile 8/);
  if (!target && process.env.KLARBELEG_TEST_SCREENSHOTS === "1") {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: join(root, "portfolio-csv-import.png") });
  }

  await page.locator("#files").setInputFiles(join(root, "stress-data/format-bild.png"));
  await page.getByLabel("OCR bei Scans").check();
  await page.getByRole("button", { name: "Dateien prüfen" }).click();
  await page.getByText("1 Beleg · format-bild.png").waitFor();
  await page.getByRole("button", { name: /Listentreffer.*Vareno Forderungsservice/ }).click();
  assert.match(await page.locator("#detail").innerText(), /format-bild\.png · Seite 1 · Zeile 10/);

  // Hand-calculated case; the two unclassified debits make the budget provisional.
  await page.getByLabel("OCR bei Scans").uncheck();
  await page.locator("#files").setInputFiles([join(root, "stress-data/hand.csv"), join(root, "stress-data/2026-08-pay.txt")]);
  async function checkBudget(rent: string, living: string, expected: Record<string, number>) {
    await page.locator("#rent").fill(rent);
    await page.locator("#living").fill(living);
    const pending = page.waitForResponse((response) => response.url().endsWith("/api/analyze") && response.request().method() === "POST");
    await page.getByRole("button", { name: "Dateien prüfen" }).click();
    const response = await pending;
    assert.equal(response.status(), 200);
    const report = await response.json();
    assert.deepEqual(report.summary, expected);
    assert.equal(report.status, "VORLÄUFIG");
    await page.locator("#state").getByText(/Vorl\u00e4ufig|manuell pr\u00fcfen/).waitFor();
    assert.match(await page.locator("#accounts").innerText(), /2\.665,00.*Abgeglichen/);
    return report;
  }
  await checkBudget("", "", { GEHALT:235000, MIETE:72000, LEBEN:8000, RATEN:18500, SALDO:136500 });
  await checkBudget("900,00", "", { GEHALT:235000, MIETE:90000, LEBEN:8000, RATEN:18500, SALDO:118500 });
  await checkBudget("", "599,75", { GEHALT:235000, MIETE:72000, LEBEN:59975, RATEN:18500, SALDO:84525 });
  await checkBudget("900,00", "599,75", { GEHALT:235000, MIETE:90000, LEBEN:59975, RATEN:18500, SALDO:66525 });
  await checkBudget("", "", { GEHALT:235000, MIETE:72000, LEBEN:8000, RATEN:18500, SALDO:136500 });
  const overrides = await checkBudget("850,50", "550.25", { GEHALT:235000, MIETE:85050, LEBEN:55025, RATEN:18500, SALDO:76425 });
  assert(overrides.records.some((r) => /Miete: manuelle Vorgabe.*72000 Cent/.test(r.title)));
  assert(overrides.records.some((r) => /Lebenshaltung: manuelle Pauschale.*8000 Cent/.test(r.title)));
  assert(overrides.records.some((r) => /Miete: Ist-Beleg/.test(r.title) && r.sources.some((s) => s.file === "hand.csv")));
  if (!target && process.env.KLARBELEG_TEST_SCREENSHOTS === "1") {
    await page.getByRole("button", { name: /Miete.*Eigener Betrag/ }).click();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: join(root, "Klarbeleg-Pauschalen.png") });
  }
  await checkBudget("0", "550,25", { GEHALT:235000, MIETE:0, LEBEN:55025, RATEN:18500, SALDO:161475 });
  const invalid = await fetch(url + "/api/demo", {
    method: "POST", headers: { "Content-Type": "application/json", Origin: url }, body: JSON.stringify({ rent: "-1" }),
  });
  assert.equal(invalid.status, 400);
  console.log("Pauschalen: 1.365,00 EUR Ist → 764,25 EUR mit Vorgaben; Miete 0 EUR explizit geprüft. Kontoabgleich 2.665,00 EUR bleibt unverändert.");

  assert.equal((await readdir(root)).filter((name) => name.startsWith(".klarbeleg-upload-")).length, 0);

  for (const width of [1440, 1024, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const dimensions = await page.evaluate(() => ({
      body: document.documentElement.scrollWidth,
      viewport: window.innerWidth,
      first: document.querySelector("#metrics .metric")?.getAttribute("data-key"),
    }));
    assert(dimensions.body <= dimensions.viewport + 1, "Horizontal overflow at " + width + "px");
    assert.equal(dimensions.first, "SALDO");
  }
  await page.getByRole("button", { name: /Miete.*Eigener Betrag/ }).click();
  assert.match(await page.locator("#detail").innerText(), /manuelle Vorgabe/);
  assert.equal(await page.locator("#detail-title").evaluate((e) => e === document.activeElement), true);
  await page.getByRole("searchbox", { name: "Buchungen suchen" }).fill("Musterhof");
  assert.match(await page.locator("#booking-count").innerText(), /^1 von 7/);
  await page.getByRole("combobox", { name: "Buchungen filtern" }).selectOption("in");
  await page.getByText("Keine Buchungen für diesen Filter.").waitFor();
  await page.getByRole("combobox", { name: "Buchungen filtern" }).selectOption("out");
  assert.match(await page.locator("#booking-count").innerText(), /^1 von 7/);

  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.locator("#rent").clear();
  await page.locator("#living").clear();
  const csv = await readFile(join(root, "stress-data/hand.csv"), "utf8");
  const transfers = await page.evaluateHandle((contents) => {
    const data = new DataTransfer();
    data.items.add(new File([contents], "fiktiver-auszug.csv", { type: "text/csv" }));
    return data;
  }, csv);
  await page.locator("#dropzone").dispatchEvent("dragover", { dataTransfer: transfers });
  assert.equal(await page.locator("#dropzone").evaluate((e) => e.classList.contains("is-dragging")), true);
  await page.locator("#dropzone").dispatchEvent("drop", { dataTransfer: transfers });
  assert.equal(await page.locator("#files").evaluate((e: HTMLInputElement) => e.files?.[0].name), "fiktiver-auszug.csv");
  await page.getByRole("button", { name: "Dateien prüfen" }).click();
  await page.getByText("1 Beleg · fiktiver-auszug.csv").waitFor();
  assert.equal((await page.locator("#bookings .row").count()), 7);
  console.log("Design: 1440/1024/390 px, sichtbare Belegnavigation, Suche, Richtungsfilter und Drag-and-drop bestanden.");

  if (process.env.KLARBELEG_TEST_ENGLISH_STATEMENT === "1") {
    await page.locator("#files").setInputFiles([
      join(root, "stress-data/english-account.pdf"), join(root, "stress-data/english-net-proof.txt"),
    ]);
    const pending = page.waitForResponse((response) =>
      response.url().endsWith("/api/analyze") && response.request().method() === "POST");
    await page.getByRole("button", { name: "Dateien prüfen" }).click();
    const response = await pending;
    assert.equal(response.status(), 200);
    const english = await response.json();
    assert.deepEqual(english.summary, { GEHALT:125000, MIETE:50000, LEBEN:8025, RATEN:18000, SALDO:48975 });
    await page.getByText("5 Buchungen", { exact: true }).waitFor();
    await page.getByRole("button", { name: /Rent Example Court/ }).click();
    assert.match(await page.locator("#detail").innerText(), /04-Aug-2026 \| Rent Example Court \| -500\.00/);
    console.log("English EUR: PDF import in German UI, exact budget and original evidence passed.");
    await page.locator("#rent").fill("900");
    assert.equal(await page.locator("#currency").inputValue(), "EUR");
    await page.locator("#files").setInputFiles(join(root, "stress-data/english-gbp.pdf"));
    await page.getByRole("button", { name: "Dateien prüfen" }).click();
    await page.getByText("Die Währung der eigenen Vorgaben muss der Währung der Belege entsprechen.").waitFor();
    assert.equal(await page.locator("#currency").inputValue(), "EUR");
    assert.equal(await page.locator("#rent").inputValue(), "900");
    assert.equal(await page.locator("#results").isVisible(), false);
    for (const [currency, filename, symbol] of [
      ["GBP", "english-gbp.pdf", "£"], ["USD", "english-usd.csv", "$"],
    ]) {
      await page.locator("#files").setInputFiles(join(root, "stress-data", filename));
      await page.locator("#rent").clear();
      await page.locator("#living").clear();
      const pending = page.waitForResponse((response) =>
        response.url().endsWith("/api/analyze") && response.request().method() === "POST");
      await page.getByRole("button", { name: "Dateien prüfen" }).click();
      const response = await pending;
      assert.equal(response.status(), 200);
      const data = await response.json();
      assert.equal(data.currency, currency);
      assert.equal(data.summary.SALDO, 48975);
      await page.getByText("5 Buchungen", { exact: true }).waitFor();
      assert((await page.locator('#metrics [data-key="SALDO"] strong').innerText()).includes(symbol));
      assert.equal(await page.locator("#currency").inputValue(), currency);
      if (currency === "GBP") {
        await page.getByRole("button", { name: /Rent Example Court/ }).click();
        const evidence = await page.locator("#detail pre").allTextContents();
        assert(evidence.some((line) => line.includes("04/08/2026")));
        await page.getByRole("combobox", { name: "Sprache" }).selectOption("en");
        assert.deepEqual(await page.locator("#detail pre").allTextContents(), evidence);
        assert.equal(await page.locator("#currency").inputValue(), "GBP");
        assert((await page.locator('#metrics [data-key="SALDO"] strong').innerText()).includes("£"));
        await page.getByRole("combobox", { name: "Language" }).selectOption("de");
      }
      if (currency === "GBP" && !target && process.env.KLARBELEG_TEST_SCREENSHOTS === "1") {
        await page.getByRole("combobox", { name: "Sprache" }).selectOption("en");
        await page.getByRole("button", { name: /Rent Example Court/ }).click();
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({ path: join(root, "Klarbeleg-GBP.png") });
        await page.getByRole("combobox", { name: "Language" }).selectOption("de");
      }
    }
    await page.locator("#rent").fill("600");
    await page.locator("#currency").selectOption("GBP");
    await page.getByRole("button", { name: "Dateien prüfen" }).click();
    await page.getByText("Die Währung der eigenen Vorgaben muss der Währung der Belege entsprechen.").waitFor();
    assert.equal(await page.locator("#results").isVisible(), false);
    await page.locator("#rent").clear();
    await page.locator("#files").setInputFiles([
      join(root, "stress-data/english-gbp.pdf"), join(root, "stress-data/english-usd.csv"),
    ]);
    await page.getByRole("button", { name: "Dateien prüfen" }).click();
    await page.getByText("Die Unterlagen verwenden unterschiedliche Währungen. Bitte pro Währung getrennt prüfen.").waitFor();
    assert.equal(await page.locator("#results").isVisible(), false);
    console.log("GBP/USD display and mixed currency/override rejection passed.");
  }
  assert.deepEqual(externalRequests, []);
  console.log("Headless UI: Beispiel, Fundstelle, Buchungssprung, CSV+PDF und PNG-OCR bestanden.");
} finally {
  try { await browser?.close(); }
  finally {
    service?.kill();
    await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  }
}
