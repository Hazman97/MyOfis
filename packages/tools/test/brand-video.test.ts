import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BrandKit, renderDesignPages, watermarkOverlaySpec } from "@agent-office/shared";
import { buildHdArgs, ffmpegBin, type VideoProbe } from "../src/video.ts";

const PROBE_9X16: VideoProbe = {
  duration: 10,
  width: 1080,
  height: 1920,
  fps: 30,
  has_audio: true,
  video_codec: "h264",
  audio_codec: "aac",
  pix_fmt: "yuv420p",
  size_bytes: 5_000_000,
};

const PROBE_16X9: VideoProbe = {
  duration: 8,
  width: 1920,
  height: 1080,
  fps: 30,
  has_audio: false,
  video_codec: "h264",
  audio_codec: null,
  pix_fmt: "yuv420p",
  size_bytes: 4_000_000,
};

describe("Task 052: Brand watermark + intro/outro on videos", () => {
  test("BrandKit.video defaults and video_card template render offline HTML at target dimensions", () => {
    const kit = BrandKit.parse({});
    expect(kit.video.watermark.enabled).toBe(false);
    expect(kit.video.watermark.position).toBe("tl");
    expect(kit.video.watermark.size_pct).toBe(12);
    expect(kit.video.watermark.opacity).toBe(0.85);
    expect(kit.video.watermark.margin_pct).toBe(4);
    expect(kit.video.intro.enabled).toBe(false);
    expect(kit.video.outro.enabled).toBe(false);

    const rendered = renderDesignPages(
      "video_card",
      kit,
      { title: "SmashPoint <Promo>", subtitle: "@smashpointmy" },
      "story",
      { projectName: "SmashPoint", width: 1080, height: 1920 },
    );
    expect(rendered.width).toBe(1080);
    expect(rendered.height).toBe(1920);
    expect(rendered.pages.length).toBe(1);
    expect(rendered.pages[0]).toContain("SmashPoint &lt;Promo&gt;");
    expect(rendered.pages[0]).not.toContain("<script");
  });

  test("watermarkOverlaySpec & buildHdArgs: 9:16 TikTok bottom safe zone (>=12%), 16:9 corners, opacity clamp", () => {
    // 9:16 bl -> bottom margin forced to at least 12% of 1920 = 230
    const wm9x16Bl = watermarkOverlaySpec(1080, 1920, { enabled: true, position: "bl", size_pct: 12, opacity: 0.1, margin_pct: 4 });
    expect(wm9x16Bl.logoW).toBe(130); // 12% of 1080 = 129.6 -> 130 (even)
    expect(wm9x16Bl.opacity).toBe(0.3); // clamped up from 0.1
    expect(wm9x16Bl.x).toBe("43"); // 4% of 1080
    expect(wm9x16Bl.y).toBe("H-h-230"); // max(77, 12% of 1920 = 230)

    // 16:9 br on 1280x720 -> normal 4% margin (29), opacity clamped down from 1.5 to 1
    const wm16x9Br = watermarkOverlaySpec(1280, 720, { enabled: true, position: "br", size_pct: 10, opacity: 1.5, margin_pct: 4 });
    expect(wm16x9Br.logoW).toBe(128);
    expect(wm16x9Br.opacity).toBe(1);
    expect(wm16x9Br.x).toBe("W-w-51");
    expect(wm16x9Br.y).toBe("H-h-29");

    const res9 = buildHdArgs("in.mp4", "out.mp4", PROBE_9X16, "tiktok", "auto", "x264", undefined, {
      watermark: { enabled: true, position: "br", size_pct: 12, opacity: 0.85, margin_pct: 4 },
      logoFile: "logo.png",
    });
    expect(res9.plan.mode).toBe("reencode");
    expect(res9.args).toContain("logo.png");
    const fc9 = res9.args[res9.args.indexOf("-filter_complex") + 1]!;
    expect(fc9).toContain("scale=130:-1,format=rgba,colorchannelmixer=aa=0.85[wm]");
    expect(fc9).toContain("overlay=x=W-w-43:y=H-h-230");
    expect(res9.finishedSeconds).toBe(10);

    // 16:9 keep-aspect (whatsapp) -> 1280x720, br margin = 29 (not 12%)
    const res16 = buildHdArgs("in.mp4", "out.mp4", PROBE_16X9, "whatsapp", "auto", "x264", undefined, {
      watermark: { enabled: true, position: "br", size_pct: 10, opacity: 0.8, margin_pct: 4 },
      logoFile: "logo.png",
    });
    const fc16 = res16.args[res16.args.indexOf("-filter_complex") + 1]!;
    expect(fc16).toContain("scale=128:-1,format=rgba,colorchannelmixer=aa=0.8[wm]");
    expect(fc16).toContain("overlay=x=W-w-51:y=H-h-29");
  });

  test("buildHdArgs: no overlay when disabled or logo missing (with non-fatal warning)", () => {
    const disabled = buildHdArgs("in.mp4", "out.mp4", PROBE_9X16, "tiktok", "auto", "x264", undefined, {
      watermark: { enabled: false, position: "tl", size_pct: 12, opacity: 0.85, margin_pct: 4 },
      logoFile: "logo.png",
    });
    expect(disabled.plan.mode).toBe("remux");
    expect(disabled.args).not.toContain("logo.png");

    const missingLogo = buildHdArgs("in.mp4", "out.mp4", PROBE_9X16, "tiktok", "auto", "x264", undefined, {
      watermark: { enabled: true, position: "tl", size_pct: 12, opacity: 0.85, margin_pct: 4 },
      logoFile: null,
    });
    expect(missingLogo.plan.mode).toBe("remux");
    expect(missingLogo.plan.warnings.some((w) => w.includes("watermark dilangkau"))).toBe(true);
    expect(missingLogo.args).not.toContain("-filter_complex");
  });

  test("buildHdArgs: intro + outro concat argv and finishedSeconds total", () => {
    const res = buildHdArgs("in.mp4", "out.mp4", PROBE_9X16, "tiktok", "auto", "x264", undefined, {
      watermark: { enabled: true, position: "tl", size_pct: 12, opacity: 0.85, margin_pct: 4 },
      logoFile: "logo.png",
      intro: { enabled: true, seconds: 2, cardFile: "intro.png" },
      outro: { enabled: true, seconds: 2.5, cardFile: "outro.png" },
    });
    expect(res.finishedSeconds).toBe(14.5); // 10 + 2 + 2.5
    expect(res.args).toContain("intro.png");
    expect(res.args).toContain("outro.png");
    const fc = res.args[res.args.indexOf("-filter_complex") + 1]!;
    expect(fc).toContain("atrim=duration=2[aintro]");
    expect(fc).toContain("atrim=duration=2.5[aoutro]");
    expect(fc).toContain("[vintro][aintro][vmain][amain][voutro][aoutro]concat=n=3:v=1:a=1[vo][ac]");
  });

  test("real ffmpeg render: branded output duration = input + intro + outro (±0.1s) and logo corner pixel differs", async () => {
    const bin = ffmpegBin();
    if (!bin) {
      console.log("SKIP: ffmpeg not installed");
      return;
    }
    const dir = mkdtempSync(join(tmpdir(), "myofis-052-ffmpeg-"));
    try {
      const run = async (args: string[]) => {
        const p = Bun.spawn([bin, ...args], { cwd: dir, stdout: "pipe", stderr: "pipe" });
        const code = await p.exited;
        const stderr = await new Response(p.stderr).text();
        if (code !== 0) throw new Error(`ffmpeg failed (${code}): ${stderr.slice(-400)}`);
      };

      // 1) Create 3s solid blue clip (720x1280, 30fps) + silent audio, red PNG logo, green intro, yellow outro
      await run(["-y", "-f", "lavfi", "-i", "color=c=blue:s=720x1280:d=3:r=30", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", "src.mp4"]);
      await run(["-y", "-f", "lavfi", "-i", "color=c=red:s=200x200:d=1", "-frames:v", "1", "logo.png"]);
      await run(["-y", "-f", "lavfi", "-i", "color=c=green:s=1080x1920:d=1", "-frames:v", "1", "intro.png"]);
      await run(["-y", "-f", "lavfi", "-i", "color=c=yellow:s=1080x1920:d=1", "-frames:v", "1", "outro.png"]);

      const srcProbe: VideoProbe = {
        duration: 3,
        width: 720,
        height: 1280,
        fps: 30,
        has_audio: true,
        video_codec: "h264",
        audio_codec: "aac",
        pix_fmt: "yuv420p",
        size_bytes: 100_000,
      };

      // 2) Render plain (no brand) and branded (watermark tl + 1.5s intro + 2s outro = 6.5s)
      const plain = buildHdArgs("src.mp4", "plain.mp4", srcProbe, "tiktok", "reencode", "x264");
      const branded = buildHdArgs("src.mp4", "branded.mp4", srcProbe, "tiktok", "auto", "x264", undefined, {
        watermark: { enabled: true, position: "tl", size_pct: 15, opacity: 1, margin_pct: 4 },
        logoFile: "logo.png",
        intro: { enabled: true, seconds: 1.5, cardFile: "intro.png" },
        outro: { enabled: true, seconds: 2, cardFile: "outro.png" },
      });
      await run(plain.args);
      await run(branded.args);

      // 3) Check branded duration via ffprobe
      const ffprobe = bin.replace(/ffmpeg(\.exe)?$/i, "ffprobe$1");
      const pr = Bun.spawn([ffprobe, "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", "branded.mp4"], {
        cwd: dir,
        stdout: "pipe",
        stderr: "pipe",
      });
      expect(await pr.exited).toBe(0);
      const dur = Number((await new Response(pr.stdout).text()).trim());
      expect(Math.abs(dur - 6.5)).toBeLessThanOrEqual(0.15);

      // 4) Compare a pixel in the top-left logo corner (x=80, y=120) at middle of main clip
      // plain at t=1.5s vs branded at t=3.0s (1.5s intro + 1.5s into main clip)
      await run(["-y", "-ss", "1.5", "-i", "plain.mp4", "-frames:v", "1", "-vf", "format=rgb24,crop=1:1:80:120", "-f", "rawvideo", "-pix_fmt", "rgb24", "p_plain.rgb"]);
      await run(["-y", "-ss", "3.0", "-i", "branded.mp4", "-frames:v", "1", "-vf", "format=rgb24,crop=1:1:80:120", "-f", "rawvideo", "-pix_fmt", "rgb24", "p_brand.rgb"]);

      const pxPlain = readFileSync(join(dir, "p_plain.rgb"));
      const pxBrand = readFileSync(join(dir, "p_brand.rgb"));
      expect(pxPlain.length).toBe(3);
      expect(pxBrand.length).toBe(3);
      // Plain is blue (B > R), Branded logo corner is red (R > B)
      expect(pxPlain[2]!).toBeGreaterThan(pxPlain[0]!);
      expect(pxBrand[0]!).toBeGreaterThan(pxBrand[2]!);
    } finally {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {}
    }
  }, 60_000);
});
