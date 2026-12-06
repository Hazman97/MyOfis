import { escapeHtml, MOTION_PALETTES, type MotionPalette, type MotionPaletteId } from "./motion.ts";
import {
  type BarChartVisual,
  type BigStatVisual,
  type CompareTableVisual,
  type DiagramVisual,
  type ExplainerTheme,
  type ExplainerVisual,
  type FactSheetItem,
  type SpectrumVisual,
  type TimelineVisual,
} from "./explainer.ts";
import { pickIcon, renderLucideIcon } from "./icons.ts";
import {
  buildBeatsLayerHtml,
  buildCardsHtml,
  buildGlowParticlesHtml,
  buildHeaderAndProgressHtml,
  buildPaperBackdropHtml,
  buildPunchHtml,
  buildSectionTitleHtml,
  buildStageHtml,
  resolveThemeSpec,
  type ProgressBarOpts,
  type ThemeSpec,
  type TimedBeatInput,
} from "./motionStory.ts";

/**
 * Task 029 + Task 086: Standalone HTML/CSS/JS compositions for the 6 technical infographic templates
 * + the opening Hook scene (0.0â€“1.5s).
 * 1080Ã—1920 (9:16), TikTok safe areas respected, offline only (no external CDN or fonts),
 * deterministic `renderAt(t)` timeline scrubbing (no rAF, no real clock), subtle camera push-in (1.0 -> 1.06),
 * and every entrance animation settles cleanly by 70% of the scene duration. Pure.
 */

export interface RenderTemplateOptions {
  durationSeconds: number;
  paletteId?: MotionPaletteId;
  /** Optional Brand Kit accent colour override (#RRGGBB). */
  accentColor?: string;
  /** Task 087: Visual theme ("glow" | "paper" | "clean", default "clean"). */
  theme?: ExplainerTheme;
  /** Task 087: Section chapter title (stays across scenes until next section). */
  section?: string | null;
  sectionCarryOver?: boolean;
  /** Task 087: Timed beats revealed in sync with narration. */
  beats?: readonly TimedBeatInput[];
  /** Fact sheet for `pill` beat source labels. */
  factSheet?: readonly FactSheetItem[];
  /** Deterministic seed for glow particles. */
  sceneId?: string;
  /** Header + progress bar (default on in paper theme, optional in others). */
  header?: { projectName?: string; episode?: string };
  progress?: ProgressBarOpts;
  /** Offline embedded @font-face CSS (e.g. DM Serif Display + Bebas Neue). */
  fontFaceCss?: string;
}

/** Pure easing helpers (mirrored in the generated template JS for deterministic seek rendering). */
export function easeOutCubic(p: number): number {
  const c = Math.max(0, Math.min(1, p));
  return 1 - Math.pow(1 - c, 3);
}

export function easeOutBack(p: number): number {
  const c = Math.max(0, Math.min(1, p));
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(c - 1, 3) + c1 * Math.pow(c - 1, 2);
}

/**
 * Pure stagger progress: guarantees every item reaches 1.0 by `settleEnd` (70% of the scene, at most SETTLE_MAX_S).
 */
/** Longest time (s) the staggered reveal of a scene's items may take, however long the scene is. */
export const SETTLE_MAX_S = 6;

export function staggerProgress(sec: number, idx: number, total: number, settleEnd: number): number {
  const count = Math.max(1, total);
  const itemDur = Math.min(0.55, Math.max(0.25, settleEnd / (count * 0.75 + 0.6)));
  const span = Math.max(0, settleEnd - itemDur);
  const startT = count <= 1 ? 0 : (idx / (count - 1)) * span;
  return Math.max(0, Math.min(1, (sec - startT) / itemDur));
}

/**
 * Parse a formatted stat string like "RM 1,250.50", "46 Gbps", "10x", "35%" for animated count-up.
 * Preserves years ("2030") without injecting commas, and skips Malay decimal commas ("1,5 juta") so they render verbatim.
 */
export function parseAnimatedNumber(raw: string): {
  prefix: string;
  target: number;
  decimals: number;
  useCommas: boolean;
  suffix: string;
  raw: string;
} | null {
  const m = raw.match(/^(.*?)(\d[\d,]*(?:\.\d+)?)(.*)$/);
  if (!m) return null;
  const numStr = m[2]!;
  // a bare year ("2026", "Tahun 2026") is shown as it is: counting up showed "1914" on the way (seen 2026-12-06)
  if (/^(19|20)\d\d$/.test(numStr) && !/[\d%]/.test(m[3] ?? "") && !/^\s*[%a-z]/i.test(m[3] ?? "")) return null;
  // Malay decimal comma (e.g. "1,5" or "2,75" without 3-digit thousands group) -> skip count-up to avoid turning 1,5 into 15
  if (/,\d{1,2}(?!\d)/.test(numStr)) return null;
  const hasThousandsCommas = /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(numStr);
  if (numStr.includes(",") && !hasThousandsCommas) return null;
  const target = Number(numStr.replace(/,/g, ""));
  if (!Number.isFinite(target)) return null;
  const dotIdx = numStr.indexOf(".");
  return {
    prefix: m[1] ?? "",
    target,
    decimals: dotIdx >= 0 ? numStr.length - dotIdx - 1 : 0,
    useCommas: hasThousandsCommas,
    suffix: m[3] ?? "",
    raw,
  };
}

/** Inline JS runtime helpers shared by all 6 templates + Hook scene. */
const SHARED_JS_HELPERS = `
  function clamp01(p) { return p < 0 ? 0 : (p > 1 ? 1 : p); }
  function easeOutCubic(p) { var c = clamp01(p); return 1 - Math.pow(1 - c, 3); }
  function easeOutBack(p) {
    var c = clamp01(p);
    var c1 = 1.70158, c3 = c1 + 1;
    return 1 + c3 * Math.pow(c - 1, 3) + c1 * Math.pow(c - 1, 2);
  }
  function stagger(sec, idx, total, settleEnd) {
    var count = Math.max(1, total);
    var itemDur = Math.min(0.55, Math.max(0.25, settleEnd / (count * 0.75 + 0.6)));
    var span = Math.max(0, settleEnd - itemDur);
    var startT = count <= 1 ? 0 : (idx / (count - 1)) * span;
    return clamp01((sec - startT) / itemDur);
  }
  function fmtMalayNumber(val, decimals, useCommas) {
    var fixed = decimals > 0 ? val.toFixed(decimals) : String(Math.round(val));
    if (!useCommas) return fixed;
    var parts = fixed.split(".");
    parts[0] = parts[0].replace(/\\B(?=(\\d{3})+(?!\\d))/g, ",");
    return parts.join(".");
  }
  function applyCameraPush(sec, dur, origin) {
    var rig = document.getElementById("camera-rig");
    if (!rig) return;
    var camScale = 1 + 0.06 * easeOutCubic(clamp01(sec / Math.max(0.1, dur * 0.75)));
    rig.style.transformOrigin = origin || "50% 50%";
    rig.style.transform = "scale(" + camScale.toFixed(4) + ")";
  }
`;

function resolvePalette(opts: RenderTemplateOptions): MotionPalette {
  const base = MOTION_PALETTES[opts.paletteId ?? "cyber_yellow"] ?? MOTION_PALETTES.cyber_yellow;
  if (opts.accentColor && /^#[0-9a-fA-F]{6}$/.test(opts.accentColor)) {
    return { ...base, accent: opts.accentColor };
  }
  return base;
}

function wrapHtmlShell(opts: {
  duration: number;
  pal: MotionPalette;
  spec: ThemeSpec;
  bodyContent: string;
  scriptContent: string;
  cameraOrigin?: string;
  renderOpts?: Partial<RenderTemplateOptions>;
}): string {
  const { duration, spec, bodyContent, scriptContent, cameraOrigin = "50% 50%", renderOpts = {} } = opts;
  const particles =
    spec.theme === "glow"
      ? buildGlowParticlesHtml(renderOpts.sceneId ?? "scene", spec.accent)
      : { html: "", js: "function renderParticles() {}" };
  const paperBackdrop = spec.theme === "paper" ? buildPaperBackdropHtml() : "";
  const headerProg = buildHeaderAndProgressHtml({
    spec,
    projectName: renderOpts.header?.projectName,
    episode: renderOpts.header?.episode,
    progress: renderOpts.progress,
  });
  const secTitle = buildSectionTitleHtml({
    spec,
    section: renderOpts.section,
    carryOver: renderOpts.sectionCarryOver,
  });
  const beatsLayer = buildBeatsLayerHtml({
    beats: renderOpts.beats,
    factSheet: renderOpts.factSheet,
    spec,
  });

  const padTop = renderOpts.section ? 185 : 160;
  return `<!DOCTYPE html>
<html lang="ms">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=1080, height=1920, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:;" />
  <style>
    ${renderOpts.fontFaceCss ?? ""}
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 1080px;
      height: 1920px;
      overflow: hidden;
      background: ${spec.bgCss};
      color: ${spec.fg};
      font-family: ${spec.fontBody};
      -webkit-font-smoothing: antialiased;
    }
    #main-container {
      position: relative;
      width: 1080px;
      height: 1920px;
      overflow: hidden;
      background: ${spec.bgCss};
    }
    #camera-rig {
      position: relative;
      z-index: 5;
      width: 1080px;
      height: 1920px;
      padding: ${padTop}px 72px 280px 72px; /* TikTok safe area */
      display: flex;
      flex-direction: column;
      justify-content: flex-start;
      align-items: center;
      will-change: transform;
    }
    .main-title {
      font-family: ${spec.fontDisplay};
      font-size: 56px;
      font-weight: 900;
      line-height: 1.15;
      text-align: center;
      margin: 0 0 44px 0;
      color: ${spec.accent};
      ${spec.isLight ? "" : "text-shadow: 0 4px 16px rgba(0,0,0,0.4);"}
      letter-spacing: -0.5px;
      max-width: 936px;
    }
    .badge {
      display: inline-block;
      padding: 6px 18px;
      border-radius: 9999px;
      font-family: ${spec.fontDisplay};
      font-size: 24px;
      font-weight: 700;
      background: ${spec.cardBg};
      border: 1px solid ${spec.secondary};
      color: ${spec.secondary};
      margin-bottom: 24px;
    }
  </style>
</head>
<body>
  <div id="main-container" data-composition-id="main" data-theme="${spec.theme}" data-duration="${duration}">
    ${paperBackdrop}
    ${particles.html}
    ${headerProg.html}
    ${secTitle.html}
    <div id="camera-rig">
      ${bodyContent}
    </div>
    ${beatsLayer.html}
  </div>
  <script>
    (function() {
      var duration = ${duration};
      // Items (bars, cards, points) finish appearing within 6 s: in a 23 s scene, 70% left the 2nd bar empty until 15 s.
      var settleEnd = Math.min(duration * 0.7, ${SETTLE_MAX_S});
      var t = 0;
      ${SHARED_JS_HELPERS}
      ${particles.js}
      ${headerProg.js}
      ${secTitle.js}
      ${beatsLayer.js}
      ${scriptContent}
      function renderAt(sec) {
        t = Math.max(0, Math.min(duration, Number(sec) || 0));
        applyCameraPush(t, duration, ${JSON.stringify(cameraOrigin)});
        renderParticles(t);
        renderProgress(t);
        renderSection(t);
        renderFrame(t);
        renderBeats(t);
      }
      window.renderAt = renderAt;
      window.__timelines = {
        main: {
          duration: function() { return duration; },
          totalDuration: function() { return duration; },
          seek: function(sec) { renderAt(sec); return this; },
          time: function(sec) { if (typeof sec === "number") { return this.seek(sec); } return t; },
          progress: function(p) { if (typeof p === "number") { return this.seek(p * duration); } return t / duration; },
          pause: function() { return this; },
          play: function() { return this; }
        }
      };
      var initT = 0;
      try {
        var sp = new URLSearchParams(location.search);
        if (sp.has("t")) initT = Math.max(0, Math.min(duration, Number(sp.get("t")) || duration));
      } catch {}
      renderAt(initT);
    })();
  </script>
</body>
</html>`;
}

// ---------------------------------------------------------------- Part D: Hook Opening Scene (0.0â€“1.5 s)

/**
 * Build the punchy 0.0â€“1.5 s opening Hook scene from `script.hook`.
 * Returns `null` when `hook` is empty/whitespace (skipped cleanly). Pure.
 */
export function buildHookSceneHtml(
  hook: string | null | undefined,
  opts: Partial<RenderTemplateOptions> = {},
): { html: string; durationSeconds: number } | null {
  const clean = (hook ?? "").trim();
  if (!clean) return null;
  const pal = resolvePalette({ durationSeconds: 1.4, ...opts });
  const spec = resolveThemeSpec(opts.theme ?? "clean", pal, opts.accentColor);
  const duration = Math.max(0.6, Math.min(1.5, opts.durationSeconds ?? 1.4));

  const bodyContent = `
    <div class="hook-wrap">
      <div id="hook-text" class="hook-headline">${escapeHtml(clean)}</div>
      <div class="hook-bar-track">
        <div id="hook-underline" class="hook-underline"></div>
      </div>
    </div>
    <style>
      #camera-rig {
        justify-content: center;
        padding: 180px 76px 260px 76px;
      }
      .hook-wrap {
        width: 928px;
        display: flex;
        flex-direction: column;
        align-items: center;
        text-align: center;
        gap: 32px;
      }
      .hook-headline {
        font-family: ${spec.fontDisplay};
        font-size: 92px;
        font-weight: 900;
        line-height: 1.1;
        letter-spacing: -1.5px;
        color: ${spec.fg};
        ${spec.isLight ? "" : "text-shadow: 0 10px 30px rgba(0, 0, 0, 0.55);"}
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
        max-width: 928px;
      }
      .hook-bar-track {
        width: 480px;
        height: 14px;
        border-radius: 9999px;
        background: ${spec.isLight ? "rgba(24, 24, 27, 0.14)" : "rgba(255, 255, 255, 0.12)"};
        overflow: hidden;
      }
      .hook-underline {
        width: 100%;
        height: 100%;
        border-radius: 9999px;
        background: ${spec.accent};
        transform-origin: left center;
        transform: scaleX(0);
        ${spec.isLight ? "" : `box-shadow: 0 0 24px ${spec.accent};`}
      }
    </style>`;

  const scriptContent = `
    function renderFrame(sec) {
      var head = document.getElementById("hook-text");
      var bar = document.getElementById("hook-underline");
      var pHead = clamp01(sec / 0.35);
      var punchScale = 1.15 - 0.15 * easeOutBack(pHead);
      if (head) {
        head.style.opacity = clamp01(sec / 0.18).toFixed(3);
        head.style.transform = "scale(" + punchScale.toFixed(4) + ")";
      }
      var pBar = easeOutCubic(clamp01((sec - 0.15) / 0.45));
      if (bar) {
        bar.style.transform = "scaleX(" + pBar.toFixed(4) + ")";
      }
    }`;

  return {
    html: wrapHtmlShell({ duration, pal, spec, bodyContent, scriptContent, cameraOrigin: "50% 50%", renderOpts: opts }),
    durationSeconds: duration,
  };
}

// ---------------------------------------------------------------- Main Entrypoint (6 Infographic Templates)

export function renderInfographicHtml(visual: ExplainerVisual, opts: RenderTemplateOptions): string {
  const pal = resolvePalette(opts);
  const spec = resolveThemeSpec(opts.theme ?? "clean", pal, opts.accentColor);
  const themePal: MotionPalette = {
    bg: spec.bgCss,
    fg: spec.fg,
    accent: spec.accent,
    secondary: spec.secondary,
    cardBg: spec.cardBg,
    muted: spec.muted,
  };
  const duration = Math.max(1, Math.min(30, opts.durationSeconds || 5));

  let bodyContent = "";
  let scriptContent = "";
  let cameraOrigin = "50% 50%";

  switch (visual.template) {
    case "spectrum":
      ({ bodyContent, scriptContent, cameraOrigin } = buildSpectrumHtml(visual, themePal, duration));
      break;
    case "compare_table":
      ({ bodyContent, scriptContent, cameraOrigin } = buildCompareTableHtml(visual, themePal, duration));
      break;
    case "bar_chart":
      ({ bodyContent, scriptContent, cameraOrigin } = buildBarChartHtml(visual, themePal, duration));
      break;
    case "big_stat":
      ({ bodyContent, scriptContent, cameraOrigin } = buildBigStatHtml(visual, themePal, duration));
      break;
    case "timeline":
      ({ bodyContent, scriptContent, cameraOrigin } = buildTimelineHtml(visual, themePal, duration));
      break;
    case "diagram":
      ({ bodyContent, scriptContent, cameraOrigin } = buildDiagramHtml(visual, themePal, duration));
      break;
    case "punch":
      ({ bodyContent, scriptContent, cameraOrigin } = buildPunchHtml(visual, spec));
      break;
    case "cards":
      ({ bodyContent, scriptContent, cameraOrigin } = buildCardsHtml(visual, spec));
      break;
    case "stage":
      ({ bodyContent, scriptContent, cameraOrigin } = buildStageHtml(visual, spec));
      break;
  }

  return wrapHtmlShell({ duration, pal: themePal, spec, bodyContent, scriptContent, cameraOrigin, renderOpts: opts });
}

// ---------------------------------------------------------------- Template 1: Spectrum (sweep left -> right)

function buildSpectrumHtml(v: SpectrumVisual, pal: MotionPalette, _duration: number) {
  const bandsHtml = v.bands
    .map((band, idx) => {
      const isHigh = band.highlight;
      const channelsHtml = band.channels
        .map(
          (c) => `
        <div class="channel-pill ${c.highlight ? "chan-high" : ""}">
          <span class="chan-label">${escapeHtml(c.label)}</span>
          <span class="chan-width">${escapeHtml(c.width)}</span>
        </div>`,
        )
        .join("");

      return `
      <div id="band-${idx}" class="band-card ${isHigh ? "band-high" : ""}">
        <div class="band-header">
          <span class="band-name">${escapeHtml(band.name)}</span>
          <span class="band-freq">${escapeHtml(band.freq)}</span>
        </div>
        <div class="channels-row">${channelsHtml}</div>
      </div>`;
    })
    .join("");

  const bodyContent = `
    <span class="badge">SPEKTRUM FREKUENSI</span>
    <h1 class="main-title">${escapeHtml(v.title)}</h1>
    <div class="spectrum-container">${bandsHtml}</div>
    <style>
      .spectrum-container { width: 936px; display: flex; flex-direction: column; gap: 32px; margin-top: 20px; }
      .band-card {
        background: ${pal.cardBg};
        border: 2px solid rgba(255,255,255,0.08);
        border-radius: 24px;
        padding: 32px;
        display: flex;
        flex-direction: column;
        gap: 20px;
      }
      .band-high {
        border-color: ${pal.accent};
        background: rgba(255, 230, 0, 0.08);
        box-shadow: 0 0 32px rgba(255, 230, 0, 0.2);
      }
      .band-header { display: flex; justify-content: space-between; align-items: baseline; }
      .band-name { font-size: 38px; font-weight: 800; color: ${pal.fg}; }
      .band-freq { font-size: 32px; font-weight: 700; color: ${pal.accent}; }
      .channels-row { display: flex; flex-wrap: wrap; gap: 16px; }
      .channel-pill {
        background: rgba(255,255,255,0.06);
        border: 1px solid rgba(255,255,255,0.12);
        border-radius: 14px;
        padding: 12px 20px;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 4px;
      }
      .chan-high {
        background: ${pal.secondary};
        color: #000;
        font-weight: 800;
        border-color: ${pal.secondary};
      }
      .chan-label { font-size: 22px; font-weight: 600; }
      .chan-width { font-size: 26px; font-weight: 800; }
    </style>`;

  const scriptContent = `
    function renderFrame(sec) {
      var count = ${v.bands.length};
      for (var i = 0; i < count; i++) {
        var el = document.getElementById("band-" + i);
        if (!el) continue;
        var raw = stagger(sec, i, count, settleEnd);
        var p = easeOutCubic(raw);
        var rightInset = ((1 - p) * 100).toFixed(1);
        el.style.opacity = clamp01(raw * 1.4).toFixed(3);
        el.style.clipPath = "inset(0 " + rightInset + "% 0 0)";
        el.style.transform = "translateX(" + ((-110 * (1 - p)).toFixed(1)) + "px)";
      }
    }`;

  return { bodyContent, scriptContent, cameraOrigin: "50% 45%" };
}

// ---------------------------------------------------------------- Template 2: Compare Table (icons in headers, slide rows, winner highlight)

/**
 * Make every row carry one value per header. Rows with fewer values than headers (seen 2026-12-06, 03-datacentre:
 * headers "Caj, Kadar Lama, Kadar Baharu" over rows of old/new values) keep the last headers, since the extra first
 * one is a heading for the feature column; short rows are padded with "—" and long rows are cut. Pure.
 */
export function fitCompareTable(v: CompareTableVisual): CompareTableVisual {
  // the row length most rows use (ties: the longer one) decides how many value columns there are
  const counts = new Map<number, number>();
  for (const r of v.rows) counts.set(r.values.length, (counts.get(r.values.length) ?? 0) + 1);
  const usual = [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? v.headers.length;
  const headers = usual > 0 && usual < v.headers.length ? v.headers.slice(-usual) : v.headers;
  const n = headers.length;
  return {
    ...v,
    headers,
    rows: v.rows.map((r) => {
      const values = r.values.slice(0, n);
      while (values.length < n) values.push("—");
      return { ...r, values, winner_index: r.winner_index !== undefined && r.winner_index < n ? r.winner_index : undefined };
    }),
  };
}

function buildCompareTableHtml(raw: CompareTableVisual, pal: MotionPalette, _duration: number) {
  const v = fitCompareTable(raw);
  const headerHtml = v.headers
    .map((h, i) => {
      const iconName = pickIcon(h, "sparkles");
      const isLast = i === v.headers.length - 1;
      const svg = renderLucideIcon(iconName, 24, isLast ? pal.accent : pal.muted, 2.2);
      return `<th class="${isLast ? "head-winner" : ""}"><span class="th-inner">${svg}<span>${escapeHtml(h)}</span></span></th>`;
    })
    .join("");

  const rowsHtml = v.rows
    .map((r, rIdx) => {
      const cellsHtml = r.values
        .map((val, cIdx) => {
          const isWinner = r.winner_index !== undefined && cIdx === r.winner_index;
          return `<td class="${isWinner ? "cell-winner" : ""}" ${isWinner ? `id="win-${rIdx}"` : ""}>${escapeHtml(val)}</td>`;
        })
        .join("");

      return `
      <tr id="row-${rIdx}" class="compare-row">
        <td class="cell-feature">${escapeHtml(r.feature)}</td>
        ${cellsHtml}
      </tr>`;
    })
    .join("");

  const bodyContent = `
    <span class="badge">PERBANDINGAN TERPERINCI</span>
    <h1 class="main-title">${escapeHtml(v.title)}</h1>
    <div class="table-wrap">
      <table class="compare-table">
        <thead>
          <tr>
            <th class="head-feature">Spesifikasi</th>
            ${headerHtml}
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>
    </div>
    <style>
      .table-wrap { width: 936px; margin-top: 10px; }
      .compare-table {
        width: 100%;
        border-collapse: separate;
        border-spacing: 0 16px;
      }
      th {
        padding: 16px 18px;
        font-size: 26px;
        font-weight: 800;
        text-align: left;
        color: ${pal.muted};
      }
      .th-inner { display: inline-flex; align-items: center; gap: 10px; }
      .head-winner { color: ${pal.accent}; }
      .compare-row { background: ${pal.cardBg}; border-radius: 18px; }
      td {
        padding: 24px 18px;
        font-size: 28px;
        font-weight: 600;
        border-top: 1px solid rgba(255,255,255,0.06);
        border-bottom: 1px solid rgba(255,255,255,0.06);
      }
      td:first-child {
        border-left: 1px solid rgba(255,255,255,0.06);
        border-top-left-radius: 18px;
        border-bottom-left-radius: 18px;
      }
      td:last-child {
        border-right: 1px solid rgba(255,255,255,0.06);
        border-top-right-radius: 18px;
        border-bottom-right-radius: 18px;
      }
      .cell-feature { font-weight: 700; color: ${pal.fg}; }
      .cell-winner {
        color: ${pal.accent};
        font-weight: 800;
        background: rgba(255, 230, 0, 0.04);
      }
    </style>`;

  const scriptContent = `
    function renderFrame(sec) {
      var count = ${v.rows.length};
      var rowsEnd = settleEnd * 0.78;
      for (var i = 0; i < count; i++) {
        var el = document.getElementById("row-" + i);
        if (!el) continue;
        var raw = stagger(sec, i, count, rowsEnd);
        var p = easeOutCubic(raw);
        el.style.opacity = p.toFixed(3);
        el.style.transform = "translateX(" + ((1 - p) * 70).toFixed(1) + "px)";
        var win = document.getElementById("win-" + i);
        if (win) {
          var wp = easeOutBack(clamp01((sec - rowsEnd) / Math.max(0.25, settleEnd - rowsEnd)));
          var alpha = (0.04 + 0.18 * clamp01(wp)).toFixed(3);
          win.style.background = "rgba(255, 230, 0, " + alpha + ")";
          win.style.transform = "scale(" + (1 + 0.04 * Math.sin(clamp01(wp) * Math.PI)).toFixed(4) + ")";
        }
      }
    }`;

  return { bodyContent, scriptContent, cameraOrigin: "65% 50%" };
}

// ---------------------------------------------------------------- Template 3: Bar Chart (grow bars + count up values)

function buildBarChartHtml(v: BarChartVisual, pal: MotionPalette, _duration: number) {
  const maxVal = Math.max(...v.bars.map((b) => b.value)) || 1;
  const winIdx = v.bars.findIndex((b) => b.highlight);
  const originX = winIdx >= 0 ? Math.round(((winIdx + 0.5) / v.bars.length) * 100) : 50;

  const barsMeta = v.bars.map((b) => {
    const labelStr = b.value_text ?? `${b.value} ${v.unit}`;
    const parsed = parseAnimatedNumber(labelStr);
    return {
      pct: Math.round((b.value / maxVal) * 100),
      fullText: labelStr,
      parsed,
    };
  });

  const barsHtml = v.bars
    .map((b, idx) => {
      const m = barsMeta[idx]!;
      return `
      <div id="bar-col-${idx}" class="bar-col">
        <div id="val-text-${idx}" class="val-text">${escapeHtml(m.fullText)}</div>
        <div class="bar-track">
          <div id="bar-fill-${idx}" class="bar-fill ${b.highlight ? "fill-high" : ""}" data-pct="${m.pct}"></div>
        </div>
        <div class="bar-label">${escapeHtml(b.label)}</div>
      </div>`;
    })
    .join("");

  const bodyContent = `
    <span class="badge">CARTA PRESTASI (${escapeHtml(v.unit)})</span>
    <h1 class="main-title">${escapeHtml(v.title)}</h1>
    <div class="chart-container">${barsHtml}</div>
    <style>
      .chart-container {
        width: 936px;
        height: 800px;
        margin-top: 60px;
        display: flex;
        justify-content: space-around;
        align-items: flex-end;
        padding-bottom: 60px;
        border-bottom: 2px solid rgba(255,255,255,0.12);
      }
      .bar-col {
        display: flex;
        flex-direction: column;
        align-items: center;
        width: ${Math.floor(800 / v.bars.length)}px;
        gap: 16px;
      }
      .bar-track {
        width: 110px;
        height: 600px;
        background: rgba(255,255,255,0.04);
        border-radius: 20px;
        display: flex;
        align-items: flex-end;
        overflow: hidden;
      }
      .bar-fill {
        width: 100%;
        height: 0%;
        background: ${pal.secondary};
        border-radius: 20px 20px 0 0;
      }
      .fill-high {
        background: ${pal.accent};
        box-shadow: 0 0 30px rgba(255, 230, 0, 0.4);
      }
      .val-text { font-size: 30px; font-weight: 800; color: ${pal.fg}; text-align: center; }
      .bar-label { font-size: 26px; font-weight: 700; color: ${pal.muted}; text-align: center; margin-top: 12px; }
    </style>`;

  const scriptContent = `
    var barsMeta = ${JSON.stringify(barsMeta)};
    function renderFrame(sec) {
      var count = barsMeta.length;
      for (var i = 0; i < count; i++) {
        var fill = document.getElementById("bar-fill-" + i);
        var txt = document.getElementById("val-text-" + i);
        if (!fill) continue;
        var meta = barsMeta[i];
        var raw = stagger(sec, i, count, settleEnd);
        var ease = easeOutCubic(raw);
        fill.style.height = (meta.pct * ease).toFixed(2) + "%";
        if (txt) {
          txt.style.opacity = clamp01(raw * 1.5).toFixed(3);
          txt.style.transform = "translateY(" + ((1 - ease) * 24).toFixed(1) + "px)";
          if (meta.parsed) {
            if (raw >= 1) {
              txt.textContent = meta.parsed.raw;
            } else {
              var cur = meta.parsed.target * ease;
              txt.textContent = meta.parsed.prefix + fmtMalayNumber(cur, meta.parsed.decimals, meta.parsed.useCommas) + meta.parsed.suffix;
            }
          }
        }
      }
    }`;

  return { bodyContent, scriptContent, cameraOrigin: `${originX}% 55%` };
}

// ---------------------------------------------------------------- Template 4: Big Stat (icon + count-up + landing pop)

function buildBigStatHtml(v: BigStatVisual, pal: MotionPalette, _duration: number) {
  const iconName = pickIcon(`${v.label} ${v.number} ${v.subtitle ?? ""}`, "sparkles");
  const iconSvg = renderLucideIcon(iconName, 64, pal.accent, 2.2);
  const parsed = parseAnimatedNumber(v.number);

  const bodyContent = `
    <span class="badge">ANGKA UTAMA</span>
    <div id="stat-card" class="bigstat-box">
      <div id="stat-icon" class="stat-icon">${iconSvg}</div>
      <div id="stat-num" class="stat-number">${escapeHtml(v.number)}</div>
      ${v.unit ? `<div id="stat-unit" class="stat-unit">${escapeHtml(v.unit)}</div>` : ""}
      <div id="stat-label" class="stat-label">${escapeHtml(v.label)}</div>
      ${v.subtitle ? `<div id="stat-sub" class="stat-sub">${escapeHtml(v.subtitle)}</div>` : ""}
    </div>
    <style>
      .bigstat-box {
        width: 936px;
        margin-top: 110px;
        background: ${pal.cardBg};
        border: 2px solid ${pal.accent};
        border-radius: 36px;
        padding: 72px 48px;
        display: flex;
        flex-direction: column;
        align-items: center;
        text-align: center;
        box-shadow: 0 0 60px rgba(255, 230, 0, 0.15);
      }
      .stat-icon {
        width: 116px;
        height: 116px;
        border-radius: 50%;
        background: rgba(255, 230, 0, 0.12);
        border: 2px solid rgba(255, 230, 0, 0.35);
        display: flex;
        align-items: center;
        justify-content: center;
        margin-bottom: 32px;
      }
      .stat-number {
        font-size: 136px;
        font-weight: 900;
        line-height: 1;
        color: ${pal.accent};
        letter-spacing: -2px;
      }
      .stat-unit { font-size: 46px; font-weight: 800; color: ${pal.secondary}; margin-top: 12px; }
      .stat-label { font-size: 44px; font-weight: 800; color: ${pal.fg}; margin-top: 32px; max-width: 800px; }
      .stat-sub { font-size: 30px; font-weight: 500; color: ${pal.muted}; margin-top: 18px; max-width: 760px; line-height: 1.4; }
    </style>`;

  const scriptContent = `
    var parsedStat = ${JSON.stringify(parsed)};
    var rawStat = ${JSON.stringify(v.number)};
    function renderFrame(sec) {
      var ico = document.getElementById("stat-icon");
      var el = document.getElementById("stat-num");
      var unit = document.getElementById("stat-unit");
      var lbl = document.getElementById("stat-label");
      var sub = document.getElementById("stat-sub");

      var pIco = clamp01(sec / Math.min(0.45, settleEnd * 0.25));
      if (ico) {
        ico.style.opacity = pIco.toFixed(3);
        ico.style.transform = "scale(" + (0.5 + 0.5 * easeOutBack(pIco)).toFixed(4) + ")";
      }

      var countDur = Math.min(1.4, settleEnd * 0.65);
      var pCount = clamp01(sec / Math.max(0.2, countDur));
      var easeCount = easeOutCubic(pCount);
      var popP = clamp01((sec - countDur) / 0.28);
      var popScale = pCount < 1 ? (0.85 + 0.15 * easeCount) : (1 + 0.08 * Math.sin(popP * Math.PI));

      if (el) {
        el.style.opacity = clamp01(sec / 0.25).toFixed(3);
        el.style.transform = "scale(" + popScale.toFixed(4) + ")";
        if (parsedStat && pCount < 1) {
          var cur = parsedStat.target * easeCount;
          el.textContent = parsedStat.prefix + fmtMalayNumber(cur, parsedStat.decimals, parsedStat.useCommas) + parsedStat.suffix;
        } else {
          el.textContent = rawStat;
        }
      }
      var pLbl = clamp01((sec - countDur * 0.45) / 0.4);
      if (unit) unit.style.opacity = pLbl.toFixed(3);
      if (lbl) {
        lbl.style.opacity = pLbl.toFixed(3);
        lbl.style.transform = "translateY(" + ((1 - easeOutCubic(pLbl)) * 22).toFixed(1) + "px)";
      }
      var pSub = clamp01((sec - countDur * 0.7) / 0.4);
      if (sub) {
        sub.style.opacity = pSub.toFixed(3);
        sub.style.transform = "translateY(" + ((1 - easeOutCubic(pSub)) * 18).toFixed(1) + "px)";
      }
    }`;

  return { bodyContent, scriptContent, cameraOrigin: "50% 44%" };
}

// ---------------------------------------------------------------- Template 5: Timeline (points appear + center line draws)

function buildTimelineHtml(v: TimelineVisual, pal: MotionPalette, _duration: number) {
  const pointsHtml = v.points
    .map((p, idx) => {
      const isLeft = idx % 2 === 0;
      return `
      <div id="point-${idx}" class="timeline-item ${isLeft ? "item-left" : "item-right"}">
        <div class="point-dot ${p.highlight ? "dot-high" : ""}"></div>
        <div class="point-card ${p.highlight ? "card-high" : ""}">
          <span class="point-year">${escapeHtml(p.year)}</span>
          <span class="point-title">${escapeHtml(p.title)}</span>
          ${p.desc ? `<p class="point-desc">${escapeHtml(p.desc)}</p>` : ""}
        </div>
      </div>`;
    })
    .join("");

  const bodyContent = `
    <span class="badge">GARIS MASA PERKEMBANGAN</span>
    <h1 class="main-title">${escapeHtml(v.title)}</h1>
    <div class="timeline-container">
      <div class="center-line-track">
        <div id="center-line-fill" class="center-line-fill"></div>
      </div>
      ${pointsHtml}
    </div>
    <style>
      .timeline-container {
        position: relative;
        width: 936px;
        margin-top: 40px;
        display: flex;
        flex-direction: column;
        gap: 40px;
      }
      .center-line-track {
        position: absolute;
        top: 20px;
        bottom: 20px;
        left: 50%;
        width: 6px;
        background: rgba(255,255,255,0.1);
        transform: translateX(-50%);
        border-radius: 3px;
        overflow: hidden;
      }
      .center-line-fill {
        width: 100%;
        height: 0%;
        background: ${pal.accent};
        box-shadow: 0 0 16px ${pal.accent};
      }
      .timeline-item {
        position: relative;
        display: flex;
        width: 100%;
        align-items: center;
      }
      .item-left { justify-content: flex-start; padding-right: 52%; }
      .item-right { justify-content: flex-end; padding-left: 52%; }
      .point-dot {
        position: absolute;
        left: 50%;
        width: 24px;
        height: 24px;
        border-radius: 50%;
        background: ${pal.secondary};
        transform: translate(-50%, 0);
        z-index: 2;
      }
      .dot-high { background: ${pal.accent}; box-shadow: 0 0 20px ${pal.accent}; }
      .point-card {
        background: ${pal.cardBg};
        border: 1px solid rgba(255,255,255,0.08);
        border-radius: 20px;
        padding: 24px 28px;
        display: flex;
        flex-direction: column;
        gap: 8px;
        width: 100%;
      }
      .card-high { border-color: ${pal.accent}; background: rgba(255, 230, 0, 0.08); }
      .point-year { font-size: 24px; font-weight: 800; color: ${pal.accent}; }
      .point-title { font-size: 32px; font-weight: 800; color: ${pal.fg}; }
      .point-desc { font-size: 22px; font-weight: 500; color: ${pal.muted}; margin: 0; line-height: 1.3; }
    </style>`;

  const scriptContent = `
    function renderFrame(sec) {
      var count = ${v.points.length};
      var line = document.getElementById("center-line-fill");
      if (line) {
        var lp = easeOutCubic(clamp01(sec / Math.max(0.2, settleEnd)));
        line.style.height = (lp * 100).toFixed(2) + "%";
      }
      for (var i = 0; i < count; i++) {
        var el = document.getElementById("point-" + i);
        if (!el) continue;
        var raw = stagger(sec, i, count, settleEnd);
        var p = easeOutBack(raw);
        el.style.opacity = clamp01(raw * 1.5).toFixed(3);
        el.style.transform = "translateY(" + ((1 - p) * 28).toFixed(1) + "px) scale(" + (0.92 + 0.08 * clamp01(p)).toFixed(4) + ")";
      }
    }`;

  return { bodyContent, scriptContent, cameraOrigin: "50% 50%" };
}

// ---------------------------------------------------------------- Template 6: Diagram (nodes pop in + SVG arrows draw via stroke-dashoffset)

function buildDiagramHtml(v: DiagramVisual, pal: MotionPalette, _duration: number) {
  const nodesHtml = v.nodes
    .map((n, idx) => {
      const iconName = n.icon ? pickIcon(n.icon, pickIcon(n.label, "wifi")) : pickIcon(n.label, "wifi");
      const svg = renderLucideIcon(iconName, 52, pal.accent, 2.2);
      return `
      <div id="node-${idx}" class="diagram-node">
        <div class="node-icon">${svg}</div>
        <div class="node-label">${escapeHtml(n.label)}</div>
      </div>`;
    })
    .join("");

  const arrowsHtml = v.arrows
    .map(
      (a, idx) => `
      <div id="arrow-${idx}" class="arrow-item">
        <svg class="arrow-svg" width="120" height="32" viewBox="0 0 120 32" fill="none">
          <path id="arrow-path-${idx}" d="M6 16 H106 M94 6 L108 16 L94 26" stroke="${pal.secondary}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="160" stroke-dashoffset="160" />
        </svg>
        ${a.label ? `<span class="arrow-label">${escapeHtml(a.label)}</span>` : ""}
      </div>`,
    )
    .join("");

  const bodyContent = `
    <span class="badge">ALIRAN SISTEM</span>
    <h1 class="main-title">${escapeHtml(v.title)}</h1>
    <div class="diagram-container">
      <div class="nodes-grid">${nodesHtml}</div>
      <div class="arrows-row">${arrowsHtml}</div>
    </div>
    <style>
      .diagram-container {
        width: 936px;
        margin-top: 50px;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 44px;
      }
      .nodes-grid {
        display: flex;
        flex-wrap: wrap;
        justify-content: center;
        gap: 36px;
        width: 100%;
      }
      .diagram-node {
        background: ${pal.cardBg};
        border: 2px solid rgba(255,255,255,0.1);
        border-radius: 28px;
        padding: 36px 28px;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 16px;
        width: 260px;
        text-align: center;
        box-shadow: 0 10px 30px rgba(0,0,0,0.3);
      }
      .node-icon {
        width: 92px;
        height: 92px;
        border-radius: 50%;
        background: rgba(255, 230, 0, 0.1);
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .node-label { font-size: 28px; font-weight: 800; color: ${pal.fg}; }
      .arrows-row { display: flex; flex-wrap: wrap; justify-content: center; gap: 24px; align-items: center; }
      .arrow-item { display: flex; flex-direction: column; align-items: center; gap: 6px; color: ${pal.secondary}; }
      .arrow-label { font-size: 24px; font-weight: 700; color: ${pal.muted}; }
    </style>`;

  const scriptContent = `
    function renderFrame(sec) {
      var nCount = ${v.nodes.length};
      var aCount = ${v.arrows.length};
      var nodesEnd = settleEnd * 0.65;
      for (var i = 0; i < nCount; i++) {
        var el = document.getElementById("node-" + i);
        if (!el) continue;
        var raw = stagger(sec, i, nCount, nodesEnd);
        var p = easeOutBack(raw);
        el.style.opacity = clamp01(raw * 1.5).toFixed(3);
        el.style.transform = "scale(" + (0.65 + 0.35 * p).toFixed(4) + ")";
      }
      for (var j = 0; j < aCount; j++) {
        var wrap = document.getElementById("arrow-" + j);
        var path = document.getElementById("arrow-path-" + j);
        var aRaw = stagger(sec - nodesEnd * 0.5, j, aCount, settleEnd - nodesEnd * 0.5);
        var ap = easeOutCubic(aRaw);
        if (wrap) wrap.style.opacity = clamp01(aRaw * 2).toFixed(3);
        if (path) path.setAttribute("stroke-dashoffset", String((160 * (1 - ap)).toFixed(1)));
      }
    }`;

  return { bodyContent, scriptContent, cameraOrigin: "50% 48%" };
}
