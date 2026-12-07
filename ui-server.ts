import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { execFile } from "node:child_process";
import { readFile, mkdtemp, writeFile, rm } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { stripTypeScriptTypes } from "node:module";

const root = dirname(fileURLToPath(import.meta.url));
const project = createHash("sha256").update(root.toLowerCase()).digest("hex");
const run = promisify(execFile);
const maxFile = 12 * 1024 * 1024;
const maxBody = 36 * 1024 * 1024;
const extensions = new Set([".csv", ".pdf", ".png", ".txt", ".jpg", ".jpeg", ".bmp", ".tif", ".tiff"]);
const assets = new Map([
  ["/", ["ui.html", "text/html; charset=utf-8"]],
  ["/app.css", ["ui.css", "text/css; charset=utf-8"]],
  ["/app.js", ["ui.ts", "text/javascript; charset=utf-8"]],
]);

type FileEntry = { path: string; name: string };
type Source = { document: number; file: string; page?: number; line: number; excerpt: string };
type Entry = { kind: string; title: string; amount?: number; sources: Source[] };
class InputError extends Error {}

function escaped(value: string) {
  return value.replace(/[.*+?^$\u007b\u007d()|[\]\\]/g, "\\$&");
}

function decodeReport(stdout: string, files: FileEntry[]) {
  const byPath = new Map(files.map((entry, index) => [entry.path, { name: entry.name, index }]));
  const locators = files.map((entry) => escaped(entry.path)).join("|");
  const sourcePattern = new RegExp("(" + locators + ") · (?:Seite (\\d+), )?Zeile (\\d+) · ", "g");
  const records: Entry[] = [];
  let status = "";
  let currency = "";
  let summary: Record<string, number> | undefined;
  for (const line of stdout.split(/\r?\n/)) {
    if (line.startsWith("WAEHRUNG=")) currency = line.split("=")[1];
    if (line.startsWith("DATENSTAND=")) status = line.split("=")[1];
    if (line.startsWith("GEHALT_CENT=")) {
      summary = Object.fromEntries([...line.matchAll(/([A-Z]+)_CENT=(-?\d+)/g)]
        .map((match) => [match[1], Number(match[2])]));
    }
    let kind = "";
    if (line.startsWith("BUCHUNG ")) kind = "booking";
    else if (line.startsWith("KONTO ") || line.startsWith("KONTO_TEIL ")) kind = "account";
    else if (/^(EMPFAENGER_|KLEINBETRAGSERIE )/.test(line)) kind = "hint";
    else if (line.startsWith("PRÜFEN · ")) kind = "review";
    else if (/^[+-]?\d+ Cent · /.test(line)) kind = "calculation";
    if (!kind) continue;
    const matches = [...line.matchAll(sourcePattern)];
    const sources = matches.map((match, i): Source => ({
      document: byPath.get(match[1])?.index ?? -1,
      file: byPath.get(match[1])?.name ?? match[1],
      page: match[2] ? Number(match[2]) : undefined,
      line: Number(match[3]),
      excerpt: line.slice(match.index + match[0].length, matches[i + 1]?.index ?? line.length)
        .replace(/ · $/, ""),
    }));
    let title = line.slice(0, matches[0]?.index ?? line.length).replace(/ · $/, "");
    for (const entry of files) title = title.replaceAll(entry.path, entry.name);
    const amount = kind === "booking" ? Number(title.match(/ ([+-]\d+) Cent · /)?.[1]) : undefined;
    records.push({ kind, title, amount, sources });
  }
  if (!summary) throw new Error("Rust-Bericht enthält keine Haushaltsberechnung.");
  if (!["EUR", "GBP", "USD"].includes(currency)) throw new Error("Währung fehlt im Rust-Bericht.");
  return { status, currency, summary, records };
}

async function readPayload(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const value of request) {
    const chunk = Buffer.from(value);
    length += chunk.length;
    if (length > maxBody) throw new InputError("Die ausgewählten Dateien sind zusammen zu groß.");
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new InputError("Ungültige lokale Anfrage."); }
}

function budgetArgs(input: { rent?: unknown; living?: unknown; currency?: unknown }) {
  const args: string[] = [];
  for (const [value, flag, label] of [[input.rent, "--miete-cent", "Miete"], [input.living, "--pauschale-cent", "Lebenshaltung"]] as const) {
    if (value === undefined || (typeof value === "string" && !value.trim())) continue;
    const matched = typeof value === "string" && /^(\d{1,10})(?:[,.](\d{1,2}))?$/.exec(value.trim());
    if (!matched) throw new InputError(label + ": Bitte einen Betrag ohne Tausendertrennzeichen eingeben (z. B. 850,50).");
    const cents = Number(matched[1]) * 100 + Number((matched[2] ?? "").padEnd(2, "0"));
    if (cents > 100_000_000_000) throw new InputError(label + ": Betrag ist zu groß.");
    args.push(flag, String(cents));
  }
  if (args.length) {
    const currency = input.currency ?? "EUR";
    if (currency !== "EUR" && currency !== "GBP" && currency !== "USD") throw new InputError("Nur EUR, GBP und USD werden unterstützt.");
    args.push("--waehrung", currency);
  }
  return args;
}

async function analyze(files: FileEntry[], month: string, ocr: boolean, budget: string[] = []) {
  const args = ["--monat", month, ...budget, ...(ocr ? [] : ["--ohne-ocr"]), "--", ...files.map((file) => file.path)];
  try {
    const { stdout } = await run(join(root, "klarbeleg.exe"), args, {
      cwd: root, windowsHide: true, timeout: 90_000, maxBuffer: 12 * 1024 * 1024,
    });
    return { month, files: files.map((file) => file.name), ...decodeReport(stdout, files) };
  } catch (error) {
    const code = String((error as { stderr?: string } | null)?.stderr ?? "").trim();
    if (code === "WAEHRUNGEN_GEMISCHT") throw new InputError("Die Unterlagen verwenden unterschiedliche Währungen. Bitte pro Währung getrennt prüfen.");
    if (code === "WAEHRUNG_UNGUELTIG") throw new InputError("Die Währung ist nicht eindeutig oder wird nicht unterstützt. Erlaubt sind EUR, GBP und USD.");
    if (code === "WAEHRUNG_VORGABEN_PASST_NICHT") throw new InputError("Die Währung der eigenen Vorgaben muss der Währung der Belege entsprechen.");
    throw error;
  }
}

async function uploaded(payload: unknown) {
  if (!payload || typeof payload !== "object") throw new InputError("Dateien fehlen.");
  const { month, files, ocr } = payload as {
    month: unknown; files: unknown; ocr?: unknown; rent?: unknown; living?: unknown;
  };
  if (typeof month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    throw new InputError("Bitte einen gültigen Prüfmonat angeben.");
  }
  if (!Array.isArray(files) || files.length === 0 || files.length > 12) {
    throw new InputError("Bitte 1 bis 12 Dateien auswählen.");
  }
  const budget = budgetArgs(payload as { rent?: unknown; living?: unknown; currency?: unknown });
  const folder = await mkdtemp(join(root, ".klarbeleg-upload-"));
  try {
    const entries: FileEntry[] = [];
    for (const [index, item] of files.entries()) {
      if (!item || typeof item.name !== "string" || typeof item.data !== "string") {
        throw new InputError("Ungültige Datei.");
      }
      const name = basename(item.name).replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 160);
      const type = extname(name).toLowerCase();
      if (!extensions.has(type)) throw new InputError("Dieses Dateiformat wird nicht unterstützt.");
      const bytes = Buffer.from(item.data, "base64");
      if (!bytes.length || bytes.length > maxFile) {
        throw new InputError("Leere Datei oder mehr als 12 MB pro Datei.");
      }
      const path = join(folder, "beleg-" + (index + 1) + type);
      await writeFile(path, bytes, { flag: "wx" });
      entries.push({ path, name });
    }
    return await analyze(entries, month, ocr === true, budget);
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }
}

const server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Content-Security-Policy",
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");
  const address = server.address();
  const host = address && typeof address === "object" ? "127.0.0.1:" + address.port : "";
  if (request.headers.host !== host) { response.writeHead(403).end(); return; }
  const route = request.url || "";
  try {
    if (request.method === "GET" && route === "/api/ready") {
      response.writeHead(200, { "Content-Type": "application/json; charset=utf-8" })
        .end(JSON.stringify({ service: "klarbeleg", project }));
      return;
    }
    if (request.method === "GET" && assets.has(route)) {
      const [file, type] = assets.get(route)!;
      const source = await readFile(join(root, file), "utf8");
      response.writeHead(200, { "Content-Type": type })
        .end(route === "/app.js" ? stripTypeScriptTypes(source) : source);
      return;
    }
    if (request.method !== "POST" || !["/api/demo", "/api/analyze"].includes(route)) {
      response.writeHead(404).end(); return;
    }
    if (request.headers.origin !== "http://" + host ||
        request.headers["content-type"] !== "application/json") {
      response.writeHead(403).end(); return;
    }
    let data;
    if (route === "/api/demo") {
      const files = ["format-digital.pdf", "format-lohn.pdf"].map((name) => ({
        path: join(root, "stress-data", name), name,
      }));
      const options = await readPayload(request);
      if (!options || typeof options !== "object") throw new InputError("Ungültige lokale Anfrage.");
      data = await analyze(files, "2026-08", false, budgetArgs(options));
    } else {
      data = await uploaded(await readPayload(request));
    }
    response.writeHead(200, { "Content-Type": "application/json; charset=utf-8" }).end(JSON.stringify(data));
  } catch (error) {
    const input = error instanceof InputError;
    const message = input ? error.message : "Lokale Auswertung fehlgeschlagen. Bitte Setup und Dateiformat prüfen.";
    response.writeHead(input ? 400 : 500, { "Content-Type": "application/json; charset=utf-8" })
      .end(JSON.stringify({ error: message }));
  }
});
server.requestTimeout = 120_000;
server.on("error", (error: NodeJS.ErrnoException) => {
  console.error(error.code === "EADDRINUSE"
    ? "Klarbeleg: Der lokale Prüfplatz-Port ist bereits belegt."
    : "Klarbeleg: Der lokale Prüfplatz konnte nicht gestartet werden. " + error.message);
  process.exitCode = 1;
});
server.listen(Number(process.env.KLARBELEG_UI_PORT ?? 8765), "127.0.0.1", () => {
  const address = server.address();
  if (address && typeof address === "object") console.log("Klarbeleg: http://127.0.0.1:" + address.port);
});
