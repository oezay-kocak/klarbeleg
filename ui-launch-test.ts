import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import { createServer as createSocketServer } from "node:net";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const system = join(process.env.WINDIR || "C:\\Windows", "System32");
const ps = join(system, "WindowsPowerShell", "v1.0", "powershell.exe");

function observe(child: ChildProcess) {
  let log = "";
  let code: number | null | undefined;
  child.stdout?.on("data", (chunk) => { log += Buffer.from(chunk).toString("utf8"); });
  child.stderr?.on("data", (chunk) => { log += Buffer.from(chunk).toString("utf8"); });
  child.once("exit", (status) => { code = status; });
  return {
    get log() { return log; },
    get code() { return code; },
    async until(wanted: RegExp) {
      for (let i = 0; i < 100; i++) {
        if (wanted.test(log)) return;
        if (code !== undefined) break;
        await delay(150);
      }
      assert.fail("Expected " + wanted + " in: " + log);
    },
    async exited() {
      for (let i = 0; i < 100 && code === undefined; i++) await delay(100);
      assert.notEqual(code, undefined, log);
      return code;
    },
    stop() {
      if (child.exitCode === null && child.signalCode === null && child.pid) {
        spawnSync(join(system, "taskkill.exe"), ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true });
      }
    },
  };
}

function launch(port: number, args: string, mode = "powershell", cwd = system) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !/^(path$|CODEX|KLARBELEG|PYTHON|PIP_|CARGO|RUST|NODE|PNPM|NPM|CONDA|VIRTUAL_ENV)/i.test(key)));
  env.Path = [system, dirname(system), join(system, "Wbem"), dirname(ps)].join(";");
  env.KLARBELEG_UI_PORT = String(port);
  if (mode === "cmd") {
    return observe(spawn(join(system, "cmd.exe"), ["/d", "/s", "/c", '""' + join(root, "Klarbeleg starten.cmd") + '"' + (args === "--headless" ? " --headless" : "") + '"'],
      { cwd, env: { ...env, KLARBELEG_UI_NO_BROWSER: "1" }, windowsHide: true, windowsVerbatimArguments: true, stdio: ["ignore", "pipe", "pipe"] }));
  }
  return observe(spawn(ps, ["-NoProfile", "-NonInteractive", "-Command",
    "Set-Location -LiteralPath '" + root.replaceAll("'", "''") + "'; .\\local.ps1 ui " + args],
  { cwd: system, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }));
}

async function freePort() {
  const server = createSocketServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test port");
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return address.port;
}

const opener = '-BrowserOpener { param($address) ' +
  "$ready = Invoke-WebRequest -UseBasicParsing -Uri ($address + '/api/ready') -TimeoutSec 3; " +
  "$js = Invoke-WebRequest -UseBasicParsing -Uri ($address + '/app.js') -TimeoutSec 3; " +
  "if ($ready.StatusCode -ne 200 -or $js.Content -notmatch '/api/demo') { throw 'Endpoint not ready' }; " +
  "Write-Host ('BROWSER_STUB ' + $address) }";

const port = await freePort();
const url = "http://127.0.0.1:" + port;
const owner = launch(port, opener);
try {
  await owner.until(new RegExp("BROWSER_STUB " + url.replaceAll(".", "\\.")));
  const home = await fetch(url);
  assert.equal(home.status, 200);
  assert.match(await home.text(), /id="demo"/);
  const identity = await fetch(url + "/api/ready");
  assert.equal(identity.status, 200);
  assert.equal((await identity.json()).service, "klarbeleg");

  const reuse = launch(port, opener);
  try {
    assert.equal(await reuse.exited(), 0, reuse.log);
    assert.match(reuse.log, /aus diesem Projekt/);
    assert.match(reuse.log, /BROWSER_STUB http:/);
    assert.equal(owner.code, undefined);
    assert.equal((await fetch(url + "/api/ready")).status, 200);
  } finally { reuse.stop(); }

  const reuseCmd = launch(port, "", "cmd", dirname(root));
  try {
    assert.equal(await reuseCmd.exited(), 0, reuseCmd.log);
    assert.match(reuseCmd.log, /aus diesem Projekt/);
    assert.equal(owner.code, undefined);
  } finally { reuseCmd.stop(); }

  const openerFailure = launch(port, "-BrowserOpener { throw 'Testfehler beim Browserstart' }");
  try {
    assert.equal(await openerFailure.exited(), 0, openerFailure.log);
    assert.match(openerFailure.log, /Bitte manuell/);
    assert.equal((await fetch(url + "/api/ready")).status, 200);
  } finally { openerFailure.stop(); }

  if (process.env.KLARBELEG_PLAYWRIGHT) {
    const browser = observe(spawn(process.execPath, ["ui_test.ts"], {
      cwd: root, windowsHide: true, env: { ...process.env, KLARBELEG_UI_TEST_URL: url },
      stdio: ["ignore", "pipe", "pipe"],
    }));
    try { assert.equal(await browser.exited(), 0, browser.log); console.log(browser.log.trim()); }
    finally { browser.stop(); }
  }
} finally { owner.stop(); }

const manualPort = await freePort();
const manual = launch(manualPort, "--headless", "cmd");
try {
  await manual.until(/Klarbeleg ist bereit/);
  assert.doesNotMatch(manual.log, /BROWSER_STUB/);
  assert.match(await (await fetch("http://127.0.0.1:" + manualPort)).text(), /Klarbeleg/);
} finally { manual.stop(); }

const foreign = createServer((_request, response) => response.writeHead(200).end("Anderer Dienst"));
await new Promise<void>((resolve) => foreign.listen(0, "127.0.0.1", resolve));
try {
  const address = foreign.address();
  if (!address || typeof address === "string") throw new Error("No foreign test port");
  const conflict = launch(address.port, opener);
  try {
    assert.equal(await conflict.exited(), 1, conflict.log);
    assert.match(conflict.log, /Port \d+ ist bereits belegt/);
    assert.doesNotMatch(conflict.log, /BROWSER_STUB/);
    assert.equal(await (await fetch("http://127.0.0.1:" + address.port)).text(), "Anderer Dienst");
  } finally { conflict.stop(); }
} finally { await new Promise<void>((resolve) => foreign.close(() => resolve())); }

console.log("Launcher: CMD direkt aus System32 und Desktop, Windows-PATH, bestehender Listener, HTTP vor Browser-Stub und Portkonflikt bestanden.");
