import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ComfyManager, withGpuLock } from "../src/index.ts";
import { fillWorkflow, type ComfyWorkflow } from "@agent-office/shared";

const TINY_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=", "base64");
const BASE_WF: ComfyWorkflow = {
  "5": { class_type: "CLIPTextEncode", inputs: { text: "" } },
  "7": { class_type: "EmptySD3LatentImage", inputs: { width: 1024, height: 1024, batch_size: 1 } },
  "8": { class_type: "KSampler", inputs: { seed: 0, steps: 8 } },
  "10": { class_type: "SaveImage", inputs: { filename_prefix: "myofis" } },
};

describe("Task 041 Step 2: ComfyManager lifecycle, game guard & GPU lock", () => {
  test("on-demand start -> generate -> idle stop calls /free and kills process (nothing left running)", async () => {
    let freed = false;
    let prompts = 0;
    const srv = Bun.serve({
      port: 0,
      fetch(req) {
        const u = new URL(req.url);
        if (u.pathname === "/system_stats") return Response.json({ devices: [{ name: "RTX 3060" }] });
        if (u.pathname === "/prompt" && req.method === "POST") {
          prompts++;
          return Response.json({ prompt_id: `p_${prompts}` });
        }
        if (u.pathname.startsWith("/history/")) {
          const id = u.pathname.slice("/history/".length);
          return Response.json({ [id]: { outputs: { "10": { images: [{ filename: "out.png", subfolder: "", type: "output" }] } } } });
        }
        if (u.pathname === "/view") {
          return new Response(TINY_PNG, { headers: { "content-type": "image/png" } });
        }
        if (u.pathname === "/free" && req.method === "POST") {
          freed = true;
          return Response.json({ ok: true });
        }
        return new Response("not found", { status: 404 });
      },
    });

    try {
      let spawnCount = 0;
      const killedPids: number[] = [];
      let resolveExit!: (code: number) => void;
      const mgr: ComfyManager = new ComfyManager({
        baseUrl: `http://127.0.0.1:${srv.port}`,
        port: srv.port,
        idleMs: 120,
        probeGpu: async () => ({ stats: { memoryUsedMb: 900, utilizationPct: 4 }, apps: [] }),
        spawnProcess: () => {
          spawnCount++;
          const exited = new Promise<number>((r) => {
            resolveExit = r;
          });
          return { pid: 42424, exited };
        },
        killProcess: (pid) => {
          killedPids.push(pid);
          resolveExit(0);
        },
      });

      // Not running before first request
      expect(mgr.isRunning).toBe(false);
      expect(spawnCount).toBe(0);

      const wf = fillWorkflow(BASE_WF, { prompt: "test photo", width: 896, height: 1120, seed: 123 });
      const png = await mgr.generate(wf);
      expect(png.byteLength).toBe(TINY_PNG.byteLength);
      expect(spawnCount).toBe(1);
      expect(mgr.isRunning).toBe(true);

      // Second request reuses running ComfyUI (no second spawn)
      await mgr.generate(wf);
      expect(spawnCount).toBe(1);
      expect(prompts).toBe(2);

      // After idle timeout, /free is called and process is killed
      await Bun.sleep(260);
      expect(freed).toBe(true);
      expect(killedPids).toEqual([42424]);
      expect(mgr.isRunning).toBe(false);
    } finally {
      srv.stop(true);
    }
  });

  test("busy GPU (game) emits BM waiting message and times out with clear error", async () => {
    const waitingMsgs: string[] = [];
    const mgr = new ComfyManager({
      baseUrl: "http://127.0.0.1:1",
      guardPollMs: 30,
      guardMaxWaitMs: 90,
      probeGpu: async () => ({ stats: { memoryUsedMb: 6200, utilizationPct: 88 }, apps: [] }),
      spawnProcess: () => {
        throw new Error("should not spawn while GPU is busy");
      },
    });

    await expect(
      mgr.generate(fillWorkflow(BASE_WF, { prompt: "x", width: 1024, height: 1024, seed: 1 }), {
        onWaiting: (m) => waitingMsgs.push(m),
      }),
    ).rejects.toThrow(/GPU masih digunakan/);
    expect(waitingMsgs).toContain("GPU sedang digunakan (game?), menunggu…");
    expect(mgr.isRunning).toBe(false);
  });

  test("withGpuLock serialises a whisper job and an image_generate job (no overlap)", async () => {
    const events: string[] = [];
    const p1 = withGpuLock("video_transcribe:whisper", async () => {
      events.push("whisper:start");
      await Bun.sleep(40);
      events.push("whisper:end");
    });
    const p2 = withGpuLock("image_generate", async () => {
      events.push("image:start");
      await Bun.sleep(20);
      events.push("image:end");
    });
    await Promise.all([p1, p2]);
    expect(events).toEqual(["whisper:start", "whisper:end", "image:start", "image:end"]);
  });

  test("041 review fix #1: real child process is killed on stop() and stale pid file is cleaned up on startup", async () => {
    const dir = mkdtempSync(join(tmpdir(), "comfy-pid-test-"));
    const pidFile = join(dir, "comfyui.pid");
    const srv = Bun.serve({
      port: 0,
      fetch(req) {
        const u = new URL(req.url);
        if (u.pathname === "/system_stats") return Response.json({ devices: [{ name: "RTX 3060" }] });
        if (u.pathname === "/free" && req.method === "POST") return Response.json({ ok: true });
        return new Response("ok");
      },
    });
    const isAlivePid = (pid: number) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };

    try {
      const mgr: ComfyManager = new ComfyManager({
        baseUrl: `http://127.0.0.1:${srv.port}`,
        port: srv.port,
        pidFile,
        spawnProcess: () => {
          const child = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"], {
            stdout: "ignore",
            stderr: "ignore",
          });
          return { pid: child.pid, exited: child.exited };
        },
      });

      await mgr.ensureRunning();
      const pid1 = mgr.pid!;
      expect(pid1).toBeGreaterThan(0);
      expect(isAlivePid(pid1)).toBe(true);
      expect(existsSync(pidFile)).toBe(true);

      await mgr.stop();
      expect(mgr.isRunning).toBe(false);
      expect(existsSync(pidFile)).toBe(false);
      expect(isAlivePid(pid1)).toBe(false);

      // Stale pid file from a previous crashed runner: only killed when /system_stats answers AND cmdline has ComfyUI main.py
      const orphan = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"], {
        stdout: "ignore",
        stderr: "ignore",
      });
      writeFileSync(pidFile, JSON.stringify({ pid: orphan.pid, port: srv.port }), "utf8");
      expect(isAlivePid(orphan.pid)).toBe(true);

      // 1) Non-ComfyUI cmdline (e.g. recycled game PID) -> NOT killed, pid file deleted
      const safeMgr = new ComfyManager({
        baseUrl: `http://127.0.0.1:${srv.port}`,
        port: srv.port,
        pidFile,
        checkSystemStats: async () => true,
        readCmdline: () => "C:\\Games\\Cyberpunk2077.exe",
      });
      await safeMgr.cleanupStalePid();
      expect(isAlivePid(orphan.pid)).toBe(true);
      expect(existsSync(pidFile)).toBe(false);

      // 2) Matching ComfyUI main.py cmdline + /system_stats answering -> killed, pid file deleted
      writeFileSync(pidFile, JSON.stringify({ pid: orphan.pid, port: srv.port }), "utf8");
      const comfyMgr = new ComfyManager({
        baseUrl: `http://127.0.0.1:${srv.port}`,
        port: srv.port,
        pidFile,
        checkSystemStats: async () => true,
        readCmdline: () => "python.exe -s C:\\ComfyUI\\main.py --port 8188",
      });
      await comfyMgr.cleanupStalePid();
      await Promise.race([orphan.exited, Bun.sleep(2000)]);
      expect(isAlivePid(orphan.pid)).toBe(false);
      expect(existsSync(pidFile)).toBe(false);
    } finally {
      srv.stop(true);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("041 review fix #2 & #4: post-generation /free + baseline catches 45%-util game; hung ComfyUI is killed before respawn", async () => {
    let freeCalls = 0;
    let alive = true;
    const srv = Bun.serve({
      port: 0,
      fetch(req) {
        const u = new URL(req.url);
        if (u.pathname === "/system_stats") return alive ? Response.json({ ok: true }) : new Response("down", { status: 503 });
        if (u.pathname === "/prompt" && req.method === "POST") return Response.json({ prompt_id: "p_1" });
        if (u.pathname.startsWith("/history/")) {
          return Response.json({ p_1: { outputs: { "10": { images: [{ filename: "out.png", subfolder: "", type: "output" }] } } } });
        }
        if (u.pathname === "/view") return new Response(TINY_PNG, { headers: { "content-type": "image/png" } });
        if (u.pathname === "/free" && req.method === "POST") {
          freeCalls++;
          return Response.json({ ok: true });
        }
        return new Response("not found", { status: 404 });
      },
    });

    try {
      let currentVram = 1200;
      let nextPid = 50000;
      const killed: number[] = [];
      const exitResolvers = new Map<number, (code: number) => void>();
      const mgr: ComfyManager = new ComfyManager({
        baseUrl: `http://127.0.0.1:${srv.port}`,
        port: srv.port,
        guardPollMs: 20,
        guardMaxWaitMs: 70,
        probeGpu: async () => ({
          stats: { memoryUsedMb: currentVram, utilizationPct: 45 },
          apps: mgr.pid ? [{ pid: mgr.pid, name: "python.exe", usedMb: 0 }] : [],
        }),
        spawnProcess: () => {
          const pid = ++nextPid;
          const exited = new Promise<number>((resolve) => {
            exitResolvers.set(pid, resolve);
          });
          return { pid, exited };
        },
        killProcess: (pid) => {
          killed.push(pid);
          exitResolvers.get(pid)?.(0);
        },
      });

      const wf = fillWorkflow(BASE_WF, { prompt: "test", width: 1024, height: 1024, seed: 1 });
      await mgr.generate(wf);
      expect(freeCalls).toBe(1);
      expect(mgr.baselineVramMb).toBe(1200);

      // Simulate a 60-fps-capped DirectX game starting while ComfyUI is loaded (WDDM [N/A], 45% util, +4000 MB VRAM)
      currentVram = 5200;
      await expect(mgr.generate(wf)).rejects.toThrow(/GPU masih digunakan/);

      // Fix #4: hung ComfyUI (/system_stats fails) is killed before spawning replacement
      currentVram = 1200;
      alive = false;
      const firstPid = mgr.pid!;
      setTimeout(() => {
        alive = true;
      }, 80);
      await mgr.ensureRunning();
      expect(killed).toContain(firstPid);
      expect(mgr.pid).toBe(firstPid + 1);
      await mgr.stop();
    } finally {
      srv.stop(true);
    }
  });

  test("041 review fix #3: abort sends /interrupt + /queue delete and holds lock until stopped", async () => {
    let interrupted = false;
    let deletedIds: string[] = [];
    let historyStopped = false;
    const srv = Bun.serve({
      port: 0,
      async fetch(req) {
        const u = new URL(req.url);
        if (u.pathname === "/system_stats") return Response.json({ ok: true });
        if (u.pathname === "/prompt" && req.method === "POST") return Response.json({ prompt_id: "p_cancel" });
        if (u.pathname === "/interrupt" && req.method === "POST") {
          interrupted = true;
          setTimeout(() => {
            historyStopped = true;
          }, 120);
          return Response.json({ ok: true });
        }
        if (u.pathname === "/queue" && req.method === "POST") {
          const body = (await req.json()) as { delete?: string[] };
          deletedIds = body.delete ?? [];
          return Response.json({ ok: true });
        }
        if (u.pathname === "/history/p_cancel") {
          return Response.json(historyStopped ? { p_cancel: { status: { status_str: "error", completed: true } } } : {});
        }
        if (u.pathname === "/free" && req.method === "POST") return Response.json({ ok: true });
        return new Response("not found", { status: 404 });
      },
    });

    try {
      const mgr: ComfyManager = new ComfyManager({
        baseUrl: `http://127.0.0.1:${srv.port}`,
        port: srv.port,
        cancelWaitMs: 3000,
        probeGpu: async () => ({ stats: { memoryUsedMb: 900, utilizationPct: 5 }, apps: [] }),
        spawnProcess: () => ({ pid: 61001, exited: Promise.resolve(0) }),
        killProcess: () => {},
      });

      const ac = new AbortController();
      setTimeout(() => ac.abort(), 80);
      const t0 = Date.now();
      await expect(
        mgr.generate(fillWorkflow(BASE_WF, { prompt: "slow", width: 1024, height: 1024, seed: 2 }), { signal: ac.signal }),
      ).rejects.toThrow(/aborted/);
      const elapsed = Date.now() - t0;

      expect(interrupted).toBe(true);
      expect(deletedIds).toEqual(["p_cancel"]);
      expect(historyStopped).toBe(true);
      expect(elapsed).toBeGreaterThanOrEqual(150);
      await mgr.stop();
    } finally {
      srv.stop(true);
    }
  });

  test("042 re-review #3: failed generation still calls /free + records baseline, and caps baseline at preStartVram + 1500 MB", async () => {
    let freeCalls = 0;
    let currentVram = 1000;
    const srv = Bun.serve({
      port: 0,
      fetch(req) {
        const u = new URL(req.url);
        if (u.pathname === "/system_stats") return Response.json({ ok: true });
        if (u.pathname === "/prompt" && req.method === "POST") {
          // Simulate a game starting mid-generation, jumping total VRAM from 1000 MB to 6500 MB
          currentVram = 6500;
          return Response.json({ prompt_id: "p_fail_game" });
        }
        if (u.pathname.startsWith("/history/")) {
          return Response.json({ p_fail_game: { status: { status_str: "error" } } });
        }
        if (u.pathname === "/free" && req.method === "POST") {
          freeCalls++;
          return Response.json({ ok: true });
        }
        return new Response("not found", { status: 404 });
      },
    });
    try {
      const mgr = new ComfyManager({
        baseUrl: `http://127.0.0.1:${srv.port}`,
        port: srv.port,
        probeGpu: async () => ({ stats: { memoryUsedMb: currentVram, utilizationPct: 10 }, apps: [] }),
        spawnProcess: () => ({ pid: 62001, exited: Promise.resolve(0) }),
        killProcess: () => {},
      });
      await expect(
        mgr.generate(fillWorkflow(BASE_WF, { prompt: "fail", width: 512, height: 512, seed: 3 })),
      ).rejects.toThrow(/ComfyUI generation failed/);
      expect(freeCalls).toBe(1);
      // Capped at preStart (1000) + 1500 = 2500 MB, NOT 6500 MB!
      expect(mgr.baselineVramMb).toBe(2500);
      await mgr.stop();
    } finally {
      srv.stop(true);
    }
  });

  test("073 L2: cleanupStalePid does NOT remove pid file if overwritten with a newer ComfyUI pid during async check", async () => {
    const dir = mkdtempSync(join(tmpdir(), "comfy-l2-"));
    const pidFile = join(dir, "comfyui.pid");
    // Spawn a tiny living process so process.kill(stalePid, 0) sees it alive
    const child = Bun.spawn([process.execPath, "-e", "setTimeout(() => {}, 5000)"], { stdout: "ignore", stderr: "ignore" });
    try {
      writeFileSync(pidFile, JSON.stringify({ pid: child.pid, port: 8188 }), "utf8");
      const newPid = child.pid + 99999;
      const mgr = new ComfyManager({
        pidFile,
        port: 8188,
        checkSystemStats: async () => {
          // Simulate a fresh ComfyUI starting during the 1.5 s check window and overwriting the pid file
          writeFileSync(pidFile, JSON.stringify({ pid: newPid, port: 8188 }), "utf8");
          return false;
        },
        killProcess: () => {},
      });
      await mgr.cleanupStalePid();
      // The newer pid file MUST still exist and hold newPid!
      expect(existsSync(pidFile)).toBe(true);
      const kept = JSON.parse(readFileSync(pidFile, "utf8")) as { pid: number };
      expect(kept.pid).toBe(newPid);
    } finally {
      try {
        child.kill();
      } catch {
        /* ignore */
      }
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
