import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.KLARBELEG_PLAYWRIGHT || "playwright");
const executablePath = process.env.KLARBELEG_BROWSER || [
  join(process.env.ProgramFiles || "C:\\Program Files", "Google/Chrome/Application/chrome.exe"),
  join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Microsoft/Edge/Application/msedge.exe"),
].find(existsSync);
assert(executablePath, "Chrome or Edge is required.");

const label = process.argv[2] ?? "baseline";
assert.match(label, /^[a-z0-9-]+$/);
const profile = await mkdtemp(join(root, ".klarbeleg-browser-benchmark-"));
const server = spawn(process.execPath, ["ui-server.ts"], {
  cwd: root, windowsHide: true, env: { ...process.env, KLARBELEG_UI_PORT: "0" },
  stdio: ["ignore", "pipe", "inherit"],
});
let context;
try {
  const url = await new Promise<string>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Local server did not start")), 12000);
    server.once("exit", (code) => { clearTimeout(timeout); reject(new Error("Server exited " + code)); });
    server.stdout.on("data", (chunk) => {
      const match = chunk.toString().match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) { clearTimeout(timeout); resolve(match[0]); }
    });
  });
  context = await chromium.launchPersistentContext(profile, {
    executablePath, headless: true, viewport: { width: 1440, height: 1040 },
    args: ["--disable-background-networking", "--disable-component-update", "--disable-sync"],
  });
  const page = context.pages()[0] || await context.newPage();
  await page.route("**/*", (route) => route.request().url().startsWith(url + "/") ? route.continue() : route.abort());
  await page.goto(url);
  await page.locator("#demo").waitFor();
  const scenarios = [
    { key: "demo", files: ["format-digital.pdf", "format-lohn.pdf"], selector: "#demo" },
    { key: "csv", files: ["format-digital.csv"], selector: "#submit" },
    { key: "pdf", files: ["format-digital.pdf"], selector: "#submit" },
  ].map((item) => ({ ...item, times: [] as number[], hashes: [] as string[] }));
  for (let index = 0; index < 16; index++) {
    for (let offset = 0; offset < scenarios.length; offset++) {
      const item = scenarios[(index + offset) % scenarios.length];
      if (item.key !== "demo") {
        await page.locator("#files").setInputFiles(item.files.map((name) => join(root, "stress-data", name)));
      }
      const responseWait = page.waitForResponse((response) =>
        response.url() === url + "/api/" + (item.key === "demo" ? "demo" : "analyze"));
      const duration = await page.evaluate((selector: string) => new Promise<number>((resolve, reject) => {
        const control = document.querySelector(selector) as HTMLButtonElement;
        const result = document.querySelector("#results") as HTMLElement;
        const notice = document.querySelector("#notice") as HTMLElement;
        const start = performance.now();
        const timeout = setTimeout(() => {
          observer.disconnect();
          reject(new Error("No visible result: " + notice.textContent));
        }, 10000);
        const observer = new MutationObserver(() => {
          if (!result.hidden && document.querySelector("#booking-count")?.textContent === "8 Buchungen") {
            clearTimeout(timeout);
            observer.disconnect();
            requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now() - start)));
          }
        });
        observer.observe(result, { attributes: true, attributeFilter: ["hidden"] });
        control.click();
      }), item.selector);
      const response = await responseWait;
      assert.equal(response.status(), 200);
      const data = await response.json();
      assert.equal(data.records.filter((row: { kind: string }) => row.kind === "booking").length, 8);
      assert.equal(data.summary.GEHALT, 235042);
      assert.equal(data.summary.SALDO, 163042);
      const hash = createHash("sha256").update(JSON.stringify(data)).digest("hex");
      assert.equal(hash, item.hashes[0] ?? hash, item.key);
      item.times.push(duration);
      item.hashes.push(hash);
    }
  }
  const output = Object.fromEntries(await Promise.all(scenarios.map(async (item) => {
    const bytes = await Promise.all(item.files.map(async (name) => (await readFile(join(root, "stress-data", name))).length));
    const times = item.times.slice(1).sort((a, b) => a - b);
    return [item.key, {
      files: item.files, bytes, firstMs: item.times[0], medianMs: times[7],
      p90Ms: times[13], minMs: times[0], maxMs: times[14], samplesMs: item.times, sha256: item.hashes[0],
    }];
  })));
  await writeFile(join(root, "stress-data", "ui-benchmark-" + label + ".json"),
    JSON.stringify(output, null, 2), "utf8");
  for (const [scenario, value] of Object.entries(output)) {
    console.log(scenario, "bytes", value.bytes, "first/p50/p90", ...[value.firstMs, value.medianMs, value.p90Ms].map((ms) => Math.round(ms)));
  }
} finally {
  try { await context?.close(); }
  finally {
    server.kill();
    await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  }
}
