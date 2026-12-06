import { escapeHtml, type MotionPalette } from "./motion.ts";
import type {
  BeatAction,
  CardsVisual,
  ExplainerTheme,
  FactSheetItem,
  PunchVisual,
  StageVisual,
} from "./explainer.ts";
import { renderLucideIcon } from "./icons.ts";
import { computeStageLayout, renderStagePartSvg } from "./stageParts.ts";

/**
 * Task 087: Theme styling (`glow`, `paper`, `clean`), header + progress bar,
 * section title carry-over, timed beats overlay, and the 3 new story templates
 * (`punch`, `cards`, `stage`). Pure, offline, deterministic `renderAt(t)`.
 */

export interface TimedBeatInput {
  time: number;
  action: BeatAction;
  section?: string;
}

export interface ProgressBarOpts {
  sceneStartSec: number;
  totalVideoSec: number;
  sectionStartFractions?: number[];
}

export interface ThemeSpec {
  theme: ExplainerTheme;
  bgCss: string;
  fg: string;
  accent: string;
  secondary: string;
  cardBg: string;
  muted: string;
  border: string;
  fontBody: string;
  fontDisplay: string;
  isLight: boolean;
}

export function resolveThemeSpec(theme: ExplainerTheme, pal: MotionPalette, accentOverride?: string): ThemeSpec {
  const accent = accentOverride && /^#[0-9a-fA-F]{6}$/.test(accentOverride) ? accentOverride : undefined;
  if (theme === "paper") {
    return {
      theme: "paper",
      bgCss: "#F2EAD7",
      fg: "#18181B",
      accent: accent ?? "#B91C1C",
      secondary: "#57534E",
      cardBg: "#FAF5E8",
      muted: "#57534E",
      border: "rgba(24, 24, 27, 0.22)",
      fontBody: '"DM Serif Display", Georgia, "Times New Roman", serif',
      fontDisplay: '"Bebas Neue", "Arial Narrow", "Noto Sans", sans-serif',
      isLight: true,
    };
  }
  if (theme === "glow") {
    return {
      theme: "glow",
      bgCss: "radial-gradient(circle at 50% 28%, #15233D 0%, #090E1A 64%, #04060B 100%)",
      fg: "#F8FAFC",
      accent: accent ?? pal.accent,
      secondary: pal.secondary,
      cardBg: "rgba(18, 28, 48, 0.84)",
      muted: "#94A3B8",
      border: "rgba(148, 163, 184, 0.22)",
      fontBody: '"Noto Sans", "Segoe UI", Roboto, system-ui, sans-serif',
      fontDisplay: '"Noto Sans", "Segoe UI", Roboto, system-ui, sans-serif',
      isLight: false,
    };
  }
  return {
    theme: "clean",
    bgCss: pal.bg,
    fg: pal.fg,
    accent: accent ?? pal.accent,
    secondary: pal.secondary,
    cardBg: pal.cardBg,
    muted: pal.muted,
    border: "rgba(255, 255, 255, 0.12)",
    fontBody: '"Noto Sans", "Segoe UI", Roboto, system-ui, sans-serif',
    fontDisplay: '"Noto Sans", "Segoe UI", Roboto, system-ui, sans-serif',
    isLight: false,
  };
}

/** Deterministic seeded pseudo-random particles for `glow` theme. */
export function buildGlowParticlesHtml(seedStr: string, accent: string): { html: string; js: string } {
  let seed = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    seed ^= seedStr.charCodeAt(i);
    seed = Math.imul(seed, 16777619) >>> 0;
  }
  const next = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const items = Array.from({ length: 10 }, (_, i) => ({
    id: `pt-${i}`,
    x: Math.round(80 + next() * 920),
    y: Math.round(180 + next() * 1450),
    r: Math.round(4 + next() * 9),
    vy: Math.round(12 + next() * 24),
    alpha: (0.12 + next() * 0.22).toFixed(2),
  }));
  const html = `<div class="glow-particles">${items
    .map(
      (p) =>
        `<div id="${p.id}" style="position:absolute;left:${p.x}px;top:${p.y}px;width:${p.r * 2}px;height:${p.r * 2}px;border-radius:50%;background:${accent};opacity:${p.alpha};filter:blur(2px);pointer-events:none"></div>`,
    )
    .join("")}</div>`;
  const js = `
    var glowPts = ${JSON.stringify(items)};
    function renderParticles(sec) {
      for (var i = 0; i < glowPts.length; i++) {
        var el = document.getElementById(glowPts[i].id);
        if (el) el.style.transform = "translateY(" + (-glowPts[i].vy * sec).toFixed(1) + "px)";
      }
    }
  `;
  return { html, js };
}

/** Procedural offline paper grain + soft edge vignette for `paper` theme (zero external assets). */
export function buildPaperBackdropHtml(): string {
  return `
    <svg class="paper-grain" width="1080" height="1920" style="position:absolute;inset:0;width:1080px;height:1920px;opacity:0.08;pointer-events:none;z-index:1">
      <filter id="pgrain"><feTurbulence type="fractalNoise" baseFrequency="0.78" numOctaves="3" stitchTiles="stitch"/></filter>
      <rect width="1080" height="1920" filter="url(#pgrain)"/>
    </svg>
    <div style="position:absolute;inset:0;pointer-events:none;z-index:1;box-shadow:inset 0 0 180px rgba(87,64,36,0.38)"></div>
  `;
}

/** Top header + video progress bar with section ticks. */
export function buildHeaderAndProgressHtml(opts: {
  spec: ThemeSpec;
  projectName?: string;
  episode?: string;
  progress?: ProgressBarOpts;
}): { html: string; js: string } {
  const { spec, projectName, episode, progress } = opts;
  const showHeader = spec.theme === "paper" || Boolean(projectName || episode);
  const showBar = Boolean(progress && progress.totalVideoSec > 0);
  if (!showHeader && !showBar) return { html: "", js: "function renderProgress() {}" };

  const ticks = (progress?.sectionStartFractions ?? [])
    .filter((f) => f > 0.01 && f < 0.99)
    .map(
      (f) =>
        `<span style="position:absolute;top:-2px;left:${(f * 100).toFixed(2)}%;width:3px;height:10px;background:${spec.fg};opacity:0.55"></span>`,
    )
    .join("");

  const html = `
    <div style="position:absolute;top:0;left:0;right:0;z-index:20;pointer-events:none">
      ${
        showBar
          ? `<div style="position:relative;width:1080px;height:6px;background:${spec.isLight ? "rgba(24,24,27,0.12)" : "rgba(255,255,255,0.12)"}">
               <div id="video-progress-fill" style="height:100%;width:0%;background:${spec.accent}"></div>
               ${ticks}
             </div>`
          : ""
      }
      ${
        showHeader
          ? `<div style="display:flex;justify-content:space-between;align-items:center;padding:28px 64px 0 64px;font-family:${spec.fontDisplay};font-size:32px;letter-spacing:2px;text-transform:uppercase;color:${spec.muted}">
               <span>${escapeHtml(projectName || "")}</span>
               <span>${escapeHtml(episode || "")}</span>
             </div>`
          : ""
      }
    </div>
  `;

  const js = showBar
    ? `
    function renderProgress(sec) {
      var bar = document.getElementById("video-progress-fill");
      if (!bar) return;
      var frac = clamp01((${progress!.sceneStartSec} + sec) / ${Math.max(0.1, progress!.totalVideoSec)});
      bar.style.width = (frac * 100).toFixed(2) + "%";
    }`
    : "function renderProgress() {}";

  return { html, js };
}

/** Section chapter title at top of screen (carries over cleanly without re-animating). */
export function buildSectionTitleHtml(opts: {
  spec: ThemeSpec;
  section?: string | null;
  carryOver?: boolean;
}): { html: string; js: string } {
  const { spec, section, carryOver } = opts;
  const clean = (section ?? "").trim();
  if (!clean) return { html: "", js: "function renderSection() {}" };

  const isPaper = spec.theme === "paper";
  const html = isPaper
    ? `<div id="section-title-wrap" style="position:absolute;top:92px;left:72px;right:72px;z-index:15;display:flex;align-items:center;justify-content:center;gap:20px">
         <span style="flex:1;height:2px;background:${spec.accent};opacity:0.65"></span>
         <span id="section-title-text" style="font-family:${spec.fontDisplay};font-size:46px;font-weight:700;letter-spacing:3px;text-transform:uppercase;color:${spec.accent}">${escapeHtml(clean)}</span>
         <span style="flex:1;height:2px;background:${spec.accent};opacity:0.65"></span>
       </div>`
    : `<div id="section-title-wrap" style="position:absolute;top:86px;left:72px;right:72px;z-index:15;display:flex;flex-direction:column;align-items:center;gap:10px">
         <div id="section-title-text" style="font-family:${spec.fontDisplay};font-size:46px;font-weight:900;letter-spacing:1.5px;text-transform:uppercase;color:${spec.accent};text-align:center">${escapeHtml(clean)}</div>
         <div id="section-title-line" style="width:240px;height:5px;border-radius:9999px;background:${spec.accent};transform-origin:left center;box-shadow:0 0 14px ${spec.accent}"></div>
       </div>`;

  const js = carryOver
    ? `function renderSection() {
         var w = document.getElementById("section-title-wrap");
         var l = document.getElementById("section-title-line");
         if (w) w.style.opacity = "1";
         if (l) l.style.transform = "scaleX(1)";
       }`
    : `function renderSection(sec) {
         var w = document.getElementById("section-title-wrap");
         var l = document.getElementById("section-title-line");
         var p = easeOutCubic(clamp01(sec / 0.35));
         if (w) { w.style.opacity = p.toFixed(3); w.style.transform = "translateY(" + ((1 - p) * -14).toFixed(1) + "px)"; }
         if (l) l.style.transform = "scaleX(" + easeOutCubic(clamp01((sec - 0.1) / 0.4)).toFixed(3) + ")";
       }`;

  return { html, js };
}

// ---------------------------------------------------------------- Template 7: Punch (glow or stamp)

export function buildPunchHtml(v: PunchVisual, spec: ThemeSpec) {
  const toneColors: Record<PunchVisual["tone"], string> = {
    wrong: spec.isLight ? "#B91C1C" : "#EF4444",
    right: spec.isLight ? "#047857" : "#10B981",
    warn: spec.isLight ? "#B45309" : "#F59E0B",
    info: spec.isLight ? "#1D4ED8" : "#38BDF8",
  };
  const color = toneColors[v.tone] ?? spec.accent;
  const style = v.style ?? (spec.theme === "paper" ? "stamp" : "glow");
  const isStamp = style === "stamp";
  const crossed = Boolean(v.crossed);

  const bodyContent = isStamp
    ? `
      <div class="punch-center">
        <div id="punch-word" class="stamp-box">
          <span class="stamp-text">${escapeHtml(v.word)}</span>
          ${
            crossed
              ? `<svg id="punch-cross" class="stamp-cross" viewBox="0 0 400 160" preserveAspectRatio="none">
                   <line x1="20" y1="20" x2="380" y2="140" stroke="${color}" stroke-width="14" stroke-linecap="round"/>
                   <line x1="380" y1="20" x2="20" y2="140" stroke="${color}" stroke-width="14" stroke-linecap="round"/>
                 </svg>`
              : ""
          }
        </div>
        ${v.sub ? `<div id="punch-sub" class="punch-sub">${escapeHtml(v.sub)}</div>` : ""}
      </div>
      <style>
        #camera-rig { justify-content: center; }
        .punch-center { display:flex; flex-direction:column; align-items:center; gap:36px; text-align:center; }
        .stamp-box {
          position: relative;
          display: inline-block;
          padding: 36px 76px;
          border: 10px double ${color};
          border-radius: 14px;
          box-shadow: 0 0 0 4px ${spec.isLight ? "#F2EAD7" : "#090E1A"}, 0 0 0 8px ${color};
          transform: rotate(-5deg);
        }
        .stamp-text {
          font-family: ${spec.fontDisplay};
          font-size: 132px;
          font-weight: 900;
          letter-spacing: 6px;
          text-transform: uppercase;
          color: ${color};
          line-height: 1;
        }
        .stamp-cross { position:absolute; inset:0; width:100%; height:100%; opacity:0; }
        .punch-sub { font-size: 40px; font-weight: 700; color: ${spec.fg}; max-width: 820px; }
      </style>`
    : `
      <div class="punch-center">
        <div id="punch-word" class="glow-word">${escapeHtml(v.word)}</div>
        ${v.sub ? `<div id="punch-sub" class="punch-sub">${escapeHtml(v.sub)}</div>` : ""}
      </div>
      <style>
        #camera-rig { justify-content: center; }
        .punch-center { display:flex; flex-direction:column; align-items:center; gap:32px; text-align:center; }
        .glow-word {
          font-family: ${spec.fontDisplay};
          font-size: 164px;
          font-weight: 900;
          letter-spacing: 4px;
          text-transform: uppercase;
          color: ${color};
          text-shadow: 0 0 48px ${color}, 0 0 96px ${color};
          line-height: 1;
        }
        .punch-sub { font-size: 40px; font-weight: 700; color: ${spec.fg}; max-width: 820px; }
      </style>`;

  const scriptContent = isStamp
    ? `
    function renderFrame(sec) {
      var el = document.getElementById("punch-word");
      var sub = document.getElementById("punch-sub");
      var cross = document.getElementById("punch-cross");
      var p = clamp01(sec / 0.22);
      var sc = 1.4 - 0.4 * easeOutCubic(p);
      // 2-frame shake right on impact (0.22s .. 0.30s)
      var shakeX = (sec >= 0.22 && sec <= 0.30) ? (Math.round(sec * 60) % 2 === 0 ? 10 : -10) : 0;
      var fadeTail = sec > duration - 0.35 ? Math.max(0.2, 1 - ((sec - (duration - 0.35)) / 0.35) * 0.8) : 1;
      if (el) {
        el.style.opacity = (clamp01(sec / 0.1) * fadeTail).toFixed(3);
        el.style.transform = "translateX(" + shakeX + "px) rotate(-5deg) scale(" + sc.toFixed(4) + ")";
      }
      if (cross) cross.style.opacity = clamp01((sec - 0.45) / 0.2).toFixed(3);
      if (sub) sub.style.opacity = (clamp01((sec - 0.28) / 0.3) * fadeTail).toFixed(3);
    }`
    : `
    function renderFrame(sec) {
      var el = document.getElementById("punch-word");
      var sub = document.getElementById("punch-sub");
      var p = clamp01(sec / 0.35);
      var sc = 1.3 - 0.3 * easeOutBack(p);
      var fadeTail = sec > duration - 0.35 ? Math.max(0.2, 1 - ((sec - (duration - 0.35)) / 0.35) * 0.8) : 1;
      if (el) {
        el.style.opacity = (clamp01(sec / 0.14) * fadeTail).toFixed(3);
        el.style.transform = "scale(" + sc.toFixed(4) + ")";
      }
      if (sub) sub.style.opacity = (clamp01((sec - 0.3) / 0.35) * fadeTail).toFixed(3);
    }`;

  return { bodyContent, scriptContent, cameraOrigin: "50% 50%" };
}

// ---------------------------------------------------------------- Template 8: Cards (2-4 offset-shadow cards + ticks + count badge)

export function buildCardsHtml(v: CardsVisual, spec: ThemeSpec) {
  const shadowColor = spec.isLight ? "#18181B" : spec.accent;
  const cardsHtml = v.items
    .map(
      (item, idx) => `
      <div id="card-item-${idx}" class="story-card">
        <span class="story-card-label">${escapeHtml(item.label)}</span>
        ${
          item.checked
            ? `<span id="card-tick-${idx}" class="story-card-tick">${renderLucideIcon("check-circle", 38, spec.accent, 2.5)}</span>`
            : ""
        }
      </div>`,
    )
    .join("");

  const bodyContent = `
    <div class="cards-head">
      ${v.title ? `<h1 class="main-title">${escapeHtml(v.title)}</h1>` : ""}
      ${v.count_badge ? `<div id="cards-count" class="cards-count-badge">${escapeHtml(v.count_badge)}</div>` : ""}
    </div>
    <div class="cards-grid">${cardsHtml}</div>
    <style>
      /* The badge sits beside the title in the flow (it used to be absolute and covered long titles, seen 2026-12-06). */
      .cards-head { width:936px; display:flex; justify-content:center; align-items:center; gap:24px; margin:40px 0 44px 0; }
      .cards-head .main-title { flex:0 1 auto; min-width:0; margin:0; }
      .cards-count-badge {
        flex:none; min-width:86px; height:86px; padding:0 22px; box-sizing:border-box; border-radius:43px;
        white-space:nowrap;
        background:${spec.accent}; color:${spec.isLight ? "#FAF5E8" : "#0B0D13"};
        display:flex; align-items:center; justify-content:center;
        font-family:${spec.fontDisplay}; font-size:${(v.count_badge ?? "").length > 3 ? 34 : 44}px; font-weight:900;
        box-shadow: 6px 6px 0 ${shadowColor};
      }
      .cards-grid {
        width:900px; margin-top:52px;
        display:grid; grid-template-columns:repeat(2, minmax(0, 1fr)); gap:36px;
      }
      .story-card {
        background:${spec.cardBg};
        border:3px solid ${spec.isLight ? "#18181B" : spec.accent};
        border-radius:20px;
        padding:48px 28px;
        display:flex; flex-direction:column; align-items:center; justify-content:center; gap:20px;
        text-align:center;
        box-shadow: 10px 10px 0 ${shadowColor};
        min-height: 240px;
      }
      .story-card-label {
        font-family:${spec.fontDisplay};
        font-size:46px; font-weight:900; letter-spacing:1px; color:${spec.fg};
      }
      .story-card-tick { display:inline-flex; opacity:0; }
    </style>`;

  const scriptContent = `
    function renderFrame(sec) {
      var count = ${v.items.length};
      var badge = document.getElementById("cards-count");
      if (badge) {
        var bp = easeOutBack(clamp01(sec / 0.35));
        badge.style.transform = "scale(" + bp.toFixed(4) + ")";
      }
      for (var i = 0; i < count; i++) {
        var el = document.getElementById("card-item-" + i);
        var tick = document.getElementById("card-tick-" + i);
        if (!el) continue;
        var raw = stagger(sec, i, count, settleEnd * 0.8);
        var p = easeOutBack(raw);
        el.style.opacity = clamp01(raw * 1.5).toFixed(3);
        el.style.transform = "translateY(" + ((1 - p) * 44).toFixed(1) + "px) scale(" + (0.9 + 0.1 * clamp01(p)).toFixed(4) + ")";
        if (tick) {
          var tp = easeOutBack(clamp01((sec - settleEnd * 0.72 - i * 0.12) / 0.25));
          tick.style.opacity = clamp01(tp).toFixed(3);
          tick.style.transform = "scale(" + tp.toFixed(4) + ")";
        }
      }
    }`;

  return { bodyContent, scriptContent, cameraOrigin: "50% 48%" };
}

// ---------------------------------------------------------------- Template 9: Stage (flat shapes + safe-zone layouts)

export function buildStageHtml(v: StageVisual, spec: ThemeSpec) {
  const geom = computeStageLayout(v.layout, v.slots.length);
  const partPrimary = spec.isLight ? "#18181B" : "#E2E8F0";

  const connectorsSvg = geom.connectors
    .map((c, idx) => {
      if (c.symbol === "plus") {
        const mx = Math.round((c.x1 + c.x2) / 2);
        const my = Math.round((c.y1 + c.y2) / 2);
        return `<g id="conn-${idx}"><line x1="${mx - 24}" y1="${my}" x2="${mx + 24}" y2="${my}" stroke="${spec.accent}" stroke-width="8" stroke-linecap="round"/><line x1="${mx}" y1="${my - 24}" x2="${mx}" y2="${my + 24}" stroke="${spec.accent}" stroke-width="8" stroke-linecap="round"/></g>`;
      }
      if (c.symbol === "arrow") {
        return `<g id="conn-${idx}"><line x1="${c.x1}" y1="${c.y1}" x2="${c.x2 - 12}" y2="${c.y2}" stroke="${spec.accent}" stroke-width="7" stroke-linecap="round"/><polyline points="${c.x2 - 28},${c.y2 - 18} ${c.x2 - 6},${c.y2} ${c.x2 - 28},${c.y2 + 18}" fill="none" stroke="${spec.accent}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/></g>`;
      }
      return `<line id="conn-${idx}" x1="${c.x1}" y1="${c.y1}" x2="${c.x2}" y2="${c.y2}" stroke="${spec.accent}" stroke-width="5" stroke-dasharray="10 8" stroke-linecap="round"/>`;
    })
    .join("");

  const groundHtml = geom.groundLineY
    ? `<line x1="72" y1="${geom.groundLineY}" x2="1008" y2="${geom.groundLineY}" stroke="${spec.accent}" stroke-width="5" opacity="0.7"/>`
    : "";

  const isStack = v.layout === "stack_7";
  const slotsHtml = geom.slots
    .map((box, idx) => {
      const slot = v.slots[idx]!;
      const slotKey = slot.id?.trim() || String(idx);
      const iconSize = isStack ? Math.min(72, box.h - 24) : Math.min(180, Math.round(Math.min(box.w, box.h) * 0.62));
      const svg = renderStagePartSvg(slot.part, iconSize, {
        primary: partPrimary,
        accent: spec.accent,
        glow: spec.theme === "glow",
        value: slot.value,
      });
      return `
      <div id="slot-${escapeHtml(slotKey)}" data-slot-idx="${idx}" class="stage-slot ${isStack ? "stage-slot-row" : ""}" style="left:${box.x}px;top:${box.y}px;width:${box.w}px;height:${box.h}px">
        ${isStack ? `<span class="stack-num">${idx + 1}</span>` : ""}
        <div class="stage-part">${svg}</div>
        ${slot.label ? `<div class="stage-label">${escapeHtml(slot.label)}</div>` : ""}
      </div>`;
    })
    .join("");

  const bodyContent = `
    ${v.title ? `<h1 class="main-title" style="margin-top:40px">${escapeHtml(v.title)}</h1>` : ""}
    <div class="stage-canvas">
      <svg class="stage-overlay-svg" width="1080" height="1920" viewBox="0 0 1080 1920">${groundHtml}${connectorsSvg}</svg>
      ${slotsHtml}
    </div>
    <style>
      #camera-rig { padding: 160px 0 280px 0; }
      .stage-canvas { position:absolute; inset:0; width:1080px; height:1920px; pointer-events:none; }
      .stage-overlay-svg { position:absolute; inset:0; width:1080px; height:1920px; }
      .stage-slot {
        position:absolute;
        background:${spec.cardBg};
        border:2px solid ${spec.border};
        border-radius:24px;
        display:flex; flex-direction:column; align-items:center; justify-content:center; gap:14px;
        padding:18px; text-align:center;
        ${spec.theme === "glow" ? `box-shadow: 0 0 36px rgba(56, 189, 248, 0.14);` : ""}
        ${spec.theme === "paper" ? `box-shadow: 6px 6px 0 #18181B; border-color: #18181B;` : ""}
      }
      .stage-slot-row { flex-direction:row; justify-content:flex-start; gap:24px; padding:14px 28px; text-align:left; }
      .stack-num {
        width:44px; height:44px; border-radius:50%; background:${spec.accent};
        color:${spec.isLight ? "#FAF5E8" : "#0B0D13"}; font-weight:900; font-size:24px;
        display:flex; align-items:center; justify-content:center; flex-shrink:0;
      }
      .stage-label { font-size:26px; font-weight:800; color:${spec.fg}; line-height:1.2; }
    </style>`;

  const slotIds = geom.slots.map((_, i) => v.slots[i]!.id?.trim() || String(i));
  const scriptContent = `
    var stageSlotIds = ${JSON.stringify(slotIds)};
    var stageConnCount = ${geom.connectors.length};
    function renderFrame(sec) {
      for (var i = 0; i < stageSlotIds.length; i++) {
        var el = document.getElementById("slot-" + stageSlotIds[i]);
        if (!el) continue;
        var raw = stagger(sec, i, stageSlotIds.length, settleEnd * 0.75);
        var p = easeOutBack(raw);
        el.style.opacity = clamp01(raw * 1.5).toFixed(3);
        el.style.transform = "scale(" + (0.78 + 0.22 * p).toFixed(4) + ")";
      }
      for (var c = 0; c < stageConnCount; c++) {
        var ce = document.getElementById("conn-" + c);
        if (ce) ce.style.opacity = clamp01((sec - 0.35 - c * 0.25) / 0.35).toFixed(3);
      }
    }`;

  return { bodyContent, scriptContent, cameraOrigin: "50% 48%" };
}

// ---------------------------------------------------------------- Timed Beats Layer (label, icon, highlight, pill, bubble, marks, stamp)

export function buildBeatsLayerHtml(opts: {
  beats?: readonly TimedBeatInput[];
  factSheet?: readonly FactSheetItem[];
  spec: ThemeSpec;
}): { html: string; js: string } {
  const beats = opts.beats ?? [];
  if (!beats.length) return { html: "", js: "function renderBeats() {}" };
  const { spec, factSheet = [] } = opts;

  const anchoredItems: string[] = [];
  const stackedItems: string[] = [];
  beats.forEach((b, idx) => {
    const a = b.action;
    switch (a.kind) {
      case "label":
        stackedItems.push(`<div id="beat-${idx}" class="beat-chip beat-label">${escapeHtml(a.text)}</div>`);
        break;
      case "icon":
        stackedItems.push(
          `<div id="beat-${idx}" class="beat-chip beat-icon">${renderLucideIcon(a.icon, 32, spec.accent, 2.3)}${a.label ? `<span>${escapeHtml(a.label)}</span>` : ""}</div>`,
        );
        break;
      case "pill": {
        const f = factSheet[a.fact_index];
        let domain = "";
        if (f?.source_url) {
          try {
            domain = new URL(f.source_url).hostname.replace(/^www\./, "");
          } catch {}
        }
        const txt = f?.title?.trim() || domain || `Sumber #${a.fact_index + 1}`;
        stackedItems.push(
          `<div id="beat-${idx}" class="beat-chip beat-pill">${renderLucideIcon("file-text", 24, spec.accent, 2.2)}<span>Sumber: ${escapeHtml(txt)}</span></div>`,
        );
        break;
      }
      case "bubble":
        anchoredItems.push(
          `<div id="beat-${idx}" class="beat-bubble beat-anchored"><span>${escapeHtml(a.text)}</span><span class="beat-bubble-tail"></span></div>`,
        );
        break;
      case "marks":
        anchoredItems.push(
          `<div id="beat-${idx}" class="beat-marks beat-anchored">${escapeHtml(a.mark)} ${escapeHtml(a.mark)} ${escapeHtml(a.mark)}</div>`,
        );
        break;
      case "stamp":
        stackedItems.push(
          `<div id="beat-${idx}" class="beat-stamp ${a.crossed ? "beat-stamp-crossed" : ""}"><span>${escapeHtml(a.text)}</span>${
            a.crossed
              ? `<svg class="beat-stamp-x" viewBox="0 0 240 100" preserveAspectRatio="none"><line x1="14" y1="14" x2="226" y2="86" stroke="${spec.accent}" stroke-width="11" stroke-linecap="round"/><line x1="226" y1="14" x2="14" y2="86" stroke="${spec.accent}" stroke-width="11" stroke-linecap="round"/></svg>`
              : ""
          }</div>`,
        );
        break;
      case "highlight":
        stackedItems.push(`<div id="beat-${idx}" style="display:none"></div>`);
        break;
    }
  });

  const beatMeta = beats.map((b, idx) => ({
    idx,
    time: b.time,
    kind: b.action.kind,
    target: "target" in b.action ? b.action.target : null,
    section: b.section ?? null,
    stacked: b.action.kind !== "bubble" && b.action.kind !== "marks" && b.action.kind !== "highlight",
  }));

  const html = `
    <div id="beats-anchored-layer" style="position:absolute;inset:0;z-index:26;pointer-events:none">
      ${anchoredItems.join("")}
    </div>
    <div id="beats-layer" style="position:absolute;left:72px;right:72px;bottom:520px;z-index:25;display:flex;flex-direction:column;align-items:center;gap:14px;pointer-events:none">
      ${stackedItems.join("")}
    </div>
    <style>
      .beat-chip {
        opacity: 0;
        display: inline-flex; align-items: center; gap: 12px;
        padding: 14px 26px; border-radius: 9999px;
        background: ${spec.cardBg}; border: 2px solid ${spec.accent};
        color: ${spec.fg}; font-size: 28px; font-weight: 800;
        box-shadow: 0 8px 24px rgba(0,0,0,0.28);
      }
      .beat-pill { font-size: 24px; border-color: ${spec.secondary}; }
      .beat-anchored {
        position: absolute;
        left: 50%;
        top: 520px;
        transform: translateX(-50%);
      }
      .beat-bubble {
        opacity: 0;
        padding: 16px 28px; border-radius: 20px;
        background: ${spec.accent}; color: ${spec.isLight ? "#FAF5E8" : "#0B0D13"};
        font-size: 30px; font-weight: 900;
        box-shadow: 0 10px 26px rgba(0,0,0,0.3);
        max-width: 560px; text-align: center;
      }
      .beat-bubble-tail {
        position: absolute;
        left: 50%;
        bottom: -14px;
        margin-left: -12px;
        width: 0; height: 0;
        border-left: 12px solid transparent;
        border-right: 12px solid transparent;
        border-top: 14px solid ${spec.accent};
      }
      .beat-marks {
        opacity: 0;
        font-family: ${spec.fontDisplay};
        font-size: 72px; font-weight: 900; letter-spacing: 12px;
        color: ${spec.accent};
        text-shadow: 0 4px 20px rgba(0,0,0,0.45);
      }
      .beat-stamp {
        opacity: 0;
        position: relative;
        padding: 16px 36px; border: 6px double ${spec.accent}; border-radius: 10px;
        outline: 3px dashed ${spec.accent}; outline-offset: -10px;
        color: ${spec.accent}; font-family: ${spec.fontDisplay}; font-size: 54px; font-weight: 900;
        letter-spacing: 4px; text-transform: uppercase; transform: rotate(-4deg);
        background: ${spec.cardBg};
      }
      .beat-stamp-x {
        position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none;
      }
    </style>
  `;

  const js = `
    var beatMeta = ${JSON.stringify(beatMeta)};
    var __initialSectionText = null;
    function findBeatTarget(target) {
      if (!target) return null;
      return document.getElementById("slot-" + target) || document.getElementById("node-" + target) || document.getElementById(target);
    }
    function renderBeats(sec) {
      var stEl = document.getElementById("section-title-text");
      if (stEl && __initialSectionText === null) __initialSectionText = stEl.textContent;
      var activeSection = null;

      // Reset all highlight targets first so seek-back is completely stateless
      for (var r = 0; r < beatMeta.length; r++) {
        var rb = beatMeta[r];
        if (rb.kind === "highlight" && rb.target) {
          var rt = findBeatTarget(rb.target);
          if (rt) {
            // "" is a valid saved value (no inline style), so test for "never saved", not falsy.
            if (rt.dataset.origBorder === undefined) rt.dataset.origBorder = rt.style.borderColor || "";
            if (rt.dataset.origShadow === undefined) rt.dataset.origShadow = rt.style.boxShadow || "";
            rt.style.borderColor = rt.dataset.origBorder;
            rt.style.boxShadow = rt.dataset.origShadow;
          }
        }
      }

      // Collect currently active stacked beats so at most 2 are visible (older beats collapse cleanly)
      var activeStacked = [];
      for (var k = 0; k < beatMeta.length; k++) {
        if (beatMeta[k].stacked && sec >= beatMeta[k].time) activeStacked.push(beatMeta[k].idx);
      }
      var visibleStackedSet = {};
      var startKeep = Math.max(0, activeStacked.length - 2);
      for (var s = startKeep; s < activeStacked.length; s++) visibleStackedSet[activeStacked[s]] = true;

      for (var i = 0; i < beatMeta.length; i++) {
        var b = beatMeta[i];
        var dt = sec - b.time;
        var el = document.getElementById("beat-" + b.idx);
        if (dt < 0) {
          if (el) {
            el.style.opacity = "0";
            if (b.stacked) el.style.display = "none";
          }
          continue;
        }
        if (b.section) activeSection = b.section;
        var p = easeOutBack(clamp01(dt / 0.3));
        if (b.kind === "highlight" && b.target) {
          var tgt = findBeatTarget(b.target);
          if (tgt) {
            var pulse = 28 + Math.round(16 * Math.sin(dt * 8));
            tgt.style.borderColor = ${JSON.stringify(spec.accent)};
            tgt.style.boxShadow = "0 0 " + pulse + "px " + ${JSON.stringify(spec.accent)};
          }
          continue;
        }
        if (!el) continue;
        if (b.stacked) {
          if (!visibleStackedSet[b.idx]) {
            el.style.opacity = "0";
            el.style.display = "none";
            continue;
          }
          el.style.display = "";
        }
        if ((b.kind === "bubble" || b.kind === "marks") && b.target) {
          var atgt = findBeatTarget(b.target);
          if (atgt) {
            var bx = atgt.offsetLeft + atgt.offsetWidth / 2;
            var by = Math.max(160, atgt.offsetTop - (b.kind === "bubble" ? 92 : 76));
            el.style.left = Math.round(bx) + "px";
            el.style.top = Math.round(by) + "px";
          }
        }
        el.style.opacity = clamp01(dt / 0.16).toFixed(3);
        if (b.kind === "stamp") {
          var sc = 1.4 - 0.4 * easeOutCubic(clamp01(dt / 0.18));
          var shake = (dt >= 0.18 && dt <= 0.25) ? (Math.round(dt * 60) % 2 === 0 ? 8 : -8) : 0;
          el.style.transform = "translateX(" + shake + "px) rotate(-4deg) scale(" + sc.toFixed(4) + ")";
        } else if (b.kind === "bubble" || b.kind === "marks") {
          el.style.transform = "translateX(-50%) translateY(" + ((1 - p) * 20).toFixed(1) + "px) scale(" + (0.9 + 0.1 * clamp01(p)).toFixed(4) + ")";
        } else {
          el.style.transform = "translateY(" + ((1 - p) * 26).toFixed(1) + "px) scale(" + (0.9 + 0.1 * clamp01(p)).toFixed(4) + ")";
        }
      }
      if (stEl) {
        stEl.textContent = activeSection || __initialSectionText || "";
      }
    }
  `;

  return { html, js };
}
