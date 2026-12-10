import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

const browser = process.env.CHROME_BIN || [
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
].find(existsSync);
if (!browser) throw new Error("Install Chrome/Chromium or set CHROME_BIN to the browser executable.");

const profile = mkdtempSync(join(tmpdir(), "feeder-browser-"));
try {
  const result = spawnSync(browser, [
    "--headless", "--disable-background-networking", "--no-first-run", "--allow-file-access-from-files",
    `--user-data-dir=${profile}`, "--virtual-time-budget=2000", "--dump-dom",
    new URL("../test/browser.html", import.meta.url).href,
  ], { encoding: "utf8", timeout: 30000 });
  if (result.error) throw result.error;
  const report = result.stdout?.match(/<pre id="results" data-status="(\w+)">([\s\S]*?)<\/pre>/);
  if (result.status !== 0 || !report || report[1] !== "pass") {
    console.error(report?.[2] ?? result.stdout, result.stderr);
    process.exitCode = 1;
  } else {
    console.log(report[2]);
  }
} finally {
  rmSync(profile, { recursive: true, force: true });
}
