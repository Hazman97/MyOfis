// Browser worker. Runs under NODE (not Bun): Playwright hangs on launch under Bun on Windows.
// Usage: node worker.mjs '<json request>'  ->  prints one JSON line with the result.
//
// Request: { url, screenshot_path, baseline_path?, timeout_ms?, expect_text?, viewport?: {width,height}, full_page? }
// Result:  { ok, status, final_url, title, load_ms, console_errors, failed_requests, text_found, screenshot_path,
//            diff: { ratio, changed, baseline_existed } | null, error? }
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";

const MAX_ITEMS = 20;
const DIFF_THRESHOLD = 0.01; // >1% of pixels changed = "changed"

function compare(currentPath, baselinePath) {
  if (!baselinePath) return null;
  const existed = existsSync(baselinePath);
  let diff = { ratio: 0, changed: false, baseline_existed: existed };
  if (existed) {
    const a = PNG.sync.read(readFileSync(baselinePath));
    const b = PNG.sync.read(readFileSync(currentPath));
    if (a.width !== b.width || a.height !== b.height) {
      diff = { ratio: 1, changed: true, baseline_existed: true, note: `size changed ${a.width}x${a.height} -> ${b.width}x${b.height}` };
    } else {
      const pixels = pixelmatch(a.data, b.data, null, a.width, a.height, { threshold: 0.1 });
      const ratio = pixels / (a.width * a.height);
      diff = { ratio: Math.round(ratio * 10000) / 10000, changed: ratio > DIFF_THRESHOLD, baseline_existed: true };
    }
  }
  // "Previous run" baseline: the current screenshot becomes the baseline for next time.
  mkdirSync(dirname(baselinePath), { recursive: true });
  copyFileSync(currentPath, baselinePath);
  return diff;
}

async function detectFacesMode(req) {
  const fps = Math.max(0.5, Math.min(5, Number(req.fps) || 2));
  // Check optional onnxruntime-node + pinned YuNet ONNX model (MIT license; see assets/models/LICENSES)
  let ort;
  try {
    ort = await import("onnxruntime-node");
  } catch {
    return {
      ok: true,
      mode: "faces",
      fps,
      fallback: "center",
      reason: "onnxruntime-node is not installed on this runner; falling back to centre crop.",
      frames: [],
    };
  }
  const { join } = await import("node:path");
  const { createHash } = await import("node:crypto");
  const baseDir = process.env.LOCALAPPDATA
    ? join(process.env.LOCALAPPDATA, "MyOfis", "models")
    : join(process.env.HOME || ".", ".cache", "myofis", "models");
  const modelPath = join(baseDir, "face_detection_yunet_2023mar.onnx");
  const PINNED_SHA256 = "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4";
  if (!existsSync(modelPath)) {
    return {
      ok: true,
      mode: "faces",
      fps,
      fallback: "center",
      reason: `YuNet ONNX model not present at ${modelPath}; falling back to centre crop.`,
      frames: [],
    };
  }
  const actualSha = createHash("sha256").update(readFileSync(modelPath)).digest("hex");
  if (actualSha !== PINNED_SHA256) {
    return {
      ok: true,
      mode: "faces",
      fps,
      fallback: "center",
      reason: "YuNet model SHA-256 mismatch; refusing to load and falling back to centre crop.",
      frames: [],
    };
  }
  try {
    await ort.InferenceSession.create(modelPath);
    return { ok: true, mode: "faces", fps, fallback: null, frames: [] };
  } catch (err) {
    return {
      ok: true,
      mode: "faces",
      fps,
      fallback: "center",
      reason: `YuNet session failed (${String(err?.message ?? err)}); falling back to centre crop.`,
      frames: [],
    };
  }
}

async function main() {
  const req = JSON.parse(process.argv[2] ?? "{}");
  if (req.mode === "faces") {
    return await detectFacesMode(req);
  }
  const consoleErrors = [];
  const failed = [];
  const started = Date.now();
  const browser = await chromium.launch();
  try {
    // Offline HTML-to-PNG render mode (Task 040 design_render + 040 review #4 defence in depth)
    if (req.html_path) {
      const width = Number(req.width) || 1080;
      const height = Number(req.height) || 1350;
      const targetUrl = pathToFileURL(req.html_path).href;
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, javaScriptEnabled: false });
      const page = await context.newPage();
      await page.route("**/*", (route) => {
        const u = route.request().url();
        if (u === targetUrl || u.startsWith("data:")) return route.continue();
        return route.abort();
      });
      await page.goto(targetUrl, { waitUntil: "load", timeout: req.timeout_ms ?? 30000 });
      await page.evaluate(() => (document.fonts ? document.fonts.ready : Promise.resolve())).catch(() => {});
      mkdirSync(dirname(req.out), { recursive: true });
      await page.screenshot({ path: req.out, type: "png", fullPage: false });
      return { ok: true, out: req.out, width, height, load_ms: Date.now() - started };
    }

    const context = await browser.newContext({ viewport: req.viewport ?? { width: 1280, height: 800 } });
    const page = await context.newPage();
    page.on("console", (m) => m.type() === "error" && consoleErrors.length < MAX_ITEMS && consoleErrors.push(m.text().slice(0, 300)));
    page.on("pageerror", (e) => consoleErrors.length < MAX_ITEMS && consoleErrors.push(`uncaught: ${String(e.message).slice(0, 300)}`));
    page.on("requestfailed", (r) => failed.length < MAX_ITEMS && failed.push(`${r.method()} ${r.url().slice(0, 200)}: ${r.failure()?.errorText ?? "failed"}`));
    page.on("response", (r) => r.status() >= 400 && failed.length < MAX_ITEMS && failed.push(`${r.status()} ${r.url().slice(0, 200)}`));

    let response = null;
    let navError = null;
    try {
      response = await page.goto(req.url, { waitUntil: "load", timeout: req.timeout_ms ?? 30000 });
      await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
    } catch (e) {
      navError = String(e.message ?? e).split("\n")[0];
    }
    const status = response?.status() ?? null;
    let textFound = null;
    if (req.expect_text && !navError) {
      textFound = (await page.locator("body").innerText().catch(() => "")).includes(req.expect_text);
    }
    mkdirSync(dirname(req.screenshot_path), { recursive: true });
    writeFileSync(req.screenshot_path, await page.screenshot({ fullPage: !!req.full_page }));
    const diff = compare(req.screenshot_path, req.baseline_path);
    const ok = !navError && status !== null && status < 400 && textFound !== false;
    return {
      ok,
      status,
      final_url: page.url(),
      title: await page.title().catch(() => ""),
      load_ms: Date.now() - started,
      console_errors: consoleErrors,
      failed_requests: failed,
      text_found: textFound,
      screenshot_path: req.screenshot_path,
      diff,
      ...(navError ? { error: navError } : {}),
    };
  } finally {
    await browser.close();
  }
}

main().then(
  (r) => process.stdout.write(JSON.stringify(r) + "\n"),
  (e) => {
    process.stdout.write(JSON.stringify({ ok: false, error: String(e?.message ?? e).split("\n")[0] }) + "\n");
    process.exitCode = 1;
  },
);
