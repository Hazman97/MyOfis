// Browser worker. Runs under NODE (not Bun): Playwright hangs on launch under Bun on Windows.
// Usage: node worker.mjs '<json request>'  ->  prints one JSON line with the result.
//
// Request: { url, screenshot_path, baseline_path?, timeout_ms?, expect_text?, viewport?: {width,height}, full_page? }
// Result:  { ok, status, final_url, title, load_ms, console_errors, failed_requests, text_found, screenshot_path,
//            diff: { ratio, changed, baseline_existed } | null, error? }
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawn as spawnChild } from "node:child_process";
import { constants as osConstants, setPriority } from "node:os";
import { dirname, join } from "node:path";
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

function lowerPidPriority(pid) {
  if (!pid) return;
  try {
    setPriority(pid, osConstants.priority.PRIORITY_LOW);
  } catch {
    // ignore if OS/container disallows priority change
  }
}

async function captureFramesMode(req) {
  const started = Date.now();
  lowerPidPriority(process.pid);
  const width = Number(req.width) || 1080;
  const height = Number(req.height) || 1920;
  const fps = Math.max(1, Math.min(60, Number(req.fps) || 30));
  const isBatch = Array.isArray(req.scenes) && req.scenes.length > 0;
  const scenes = isBatch
    ? req.scenes
    : [{ html_path: req.html_path, out_mp4: req.out_mp4, duration: req.duration }];

  const browser = await chromium.launch({
    headless: true,
    args: ["--disable-background-networking", "--disable-extensions", "--disable-sync"],
  });

  let ff = null;
  const killFf = () => {
    if (!ff || ff.killed) return;
    try {
      if (process.platform === "win32" && ff.pid) {
        spawnChild("taskkill", ["/pid", String(ff.pid), "/t", "/f"], { stdio: "ignore" });
      } else {
        ff.kill("SIGKILL");
      }
    } catch {}
  };
  process.once("SIGTERM", killFf);
  process.once("SIGINT", killFf);

  try {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await page.route("**/*", (route) => {
      const u = route.request().url();
      if (u.startsWith("data:") || u.startsWith("file:")) return route.continue();
      return route.abort();
    });

    const ffmpegBin = req.ffmpeg || "ffmpeg";
    const results = [];

    for (const sc of scenes) {
      const duration = Math.max(0.2, Math.min(180, Number(sc.duration) || 5));
      const targetUrl = pathToFileURL(sc.html_path).href;
      await page.goto(targetUrl, { waitUntil: "load", timeout: Math.min(30_000, Number(req.timeout_ms) || 30_000) });
      await page.evaluate(() => (document.fonts ? document.fonts.ready : Promise.resolve())).catch(() => {});

      // Optional sample-only mode (for unit tests checking that different seek times produce different frame bytes)
      if (!isBatch && Array.isArray(req.sample_times) && req.sample_times.length > 0 && req.sample_dir) {
        mkdirSync(req.sample_dir, { recursive: true });
        const paths = [];
        for (let i = 0; i < req.sample_times.length; i++) {
          const sec = Number(req.sample_times[i]) || 0;
          await page.evaluate((s) => {
            if (window.__timelines && window.__timelines.main) window.__timelines.main.seek(s);
            else if (typeof window.renderAt === "function") window.renderAt(s);
          }, sec);
          const outP = join(req.sample_dir, `frame-${i}.jpg`);
          const { data } = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 88 });
          writeFileSync(outP, Buffer.from(data, "base64"));
          paths.push(outP);
        }
        return { ok: true, mode: "frames", sample_paths: paths, elapsed_ms: Date.now() - started };
      }

      mkdirSync(dirname(sc.out_mp4), { recursive: true });
      const totalFrames = Math.max(1, Math.round(duration * fps));
      const ffArgs = [
        "-hide_banner",
        "-nostdin",
        "-y",
        "-f",
        "image2pipe",
        "-vcodec",
        "mjpeg",
        "-r",
        String(fps),
        "-i",
        "-",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "21",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        sc.out_mp4,
      ];
      ff = spawnChild(ffmpegBin, ffArgs, { stdio: ["pipe", "ignore", "pipe"] });
      lowerPidPriority(ff.pid);
      let ffErr = "";
      let ffClosed = false;
      ff.stderr.on("data", (chunk) => {
        ffErr = (ffErr + chunk.toString()).slice(-2000);
      });
      ff.stdin.on("error", () => {
        ffClosed = true;
      });
      const ffDone = new Promise((resolve) => {
        ff.on("close", (code) => {
          ffClosed = true;
          resolve(code);
        });
        ff.on("error", (err) => {
          ffClosed = true;
          ffErr += String(err?.message ?? err);
          resolve(1);
        });
      });

      const staticAfter = typeof sc.static_after === "number" && sc.static_after > 0 ? sc.static_after : null;
      let lastBuf = null;
      for (let i = 0; i < totalFrames; i++) {
        if (ffClosed) break;
        const sec = i / fps;
        let buf;
        if (staticAfter !== null && sec > staticAfter && lastBuf) {
          buf = lastBuf;
        } else {
          await page.evaluate((s) => {
            if (window.__timelines && window.__timelines.main) window.__timelines.main.seek(s);
            else if (typeof window.renderAt === "function") window.renderAt(s);
          }, sec);
          const { data } = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 82 });
          buf = Buffer.from(data, "base64");
          lastBuf = buf;
        }
        if (ffClosed) break;
        const okWrite = ff.stdin.write(buf);
        if (!okWrite) {
          await Promise.race([
            new Promise((r) => ff.stdin.once("drain", r)),
            ffDone,
          ]);
        }
      }
      try {
        ff.stdin.end();
      } catch {}
      const code = await ffDone;
      ff = null;
      if (code !== 0 || !existsSync(sc.out_mp4)) {
        return { ok: false, mode: "frames", error: `ffmpeg exit ${code}: ${ffErr.slice(-400)}` };
      }
      results.push({ out_mp4: sc.out_mp4, frames: totalFrames, fps });
    }

    if (isBatch) {
      return { ok: true, mode: "frames", scenes: results, elapsed_ms: Date.now() - started };
    }
    return { ok: true, mode: "frames", out_mp4: results[0].out_mp4, frames: results[0].frames, fps, elapsed_ms: Date.now() - started };
  } finally {
    process.off("SIGTERM", killFf);
    process.off("SIGINT", killFf);
    killFf();
    await browser.close();
  }
}

async function main() {
  const req = JSON.parse(process.argv[2] ?? "{}");
  if (req.mode === "faces") {
    return await detectFacesMode(req);
  }
  if (req.mode === "frames") {
    return await captureFramesMode(req);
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
