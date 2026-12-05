# Task 080: 3D low-poly scenes for explainer videos (Phase A)

The owner wants Cikgu Info's videos to look like the popular Malaysian 3D explainers on TikTok (reference: a video
about SPM paper leaks; Claude saw it frame by frame on 2026-12-05). What makes them work:
- every sentence gets its own **3D low-poly scene** (rows of exam desks, a hotel tower at night, a box of phones,
  a stack of papers stamped SULIT, a van on a road at dawn, a vault door, a phone showing a Telegram chat);
- slow, purposeful camera moves; dark, moody light with one strong accent colour;
- a scene change every 3–4 s; one big number or label in 3D or as an overlay ("384,000", "BOCOR?", "HOTEL");
- Malay voice-over, and bold captions of 2–3 words with one keyword in yellow, inside the TikTok safe zone.

Build this as a **new visual type inside the existing 074 pipeline**. TTS, Whisper captions, the fact rules,
`save_script_draft`, the two-step approval and `video_hd` all stay as they are. Make it **better than the
reference** where we can: sharper (1080×1920), consistent style, and every number on screen from the fact sheet.

Phase B (story videos with characters that walk and talk, like "Tiga Nasihat") is a later task. Do not start it.

## Scope
- `packages/shared/src/scene3d.ts` (new, pure): the scene schema, the director, timings. Tests in
  `packages/shared/test/scene3d.test.ts`.
- `packages/shared/src/explainer.ts`: add `template: "scene3d"` to `ExplainerVisual` (the schema from scene3d.ts).
- `packages/tools/scene3d/` (new): the renderer page (three.js scene, props, lights, camera, post effects) bundled
  with `Bun.build` into one JS file, plus `props/*.ts` (the prop library).
- `packages/tools/browser/worker.mjs`: new mode `{mode: "scene3d", ...}` (like the `faces` and `html_path` modes).
- `packages/tools/src/explainer.ts`: render `scene3d` scenes through the worker; everything else unchanged.
- `packages/agents/src/explainer.ts`: prompt upgrade (V3, replace only an unedited V2).
- `apps/web`: DraftCard/Studio shows the per-scene thumbnails for a 3D script and has "Gaya: 2D / 3D" on
  `video_script` drafts (`meta.style`, default from the agent config `explainer_style`, default `"2d"` until the
  owner switches it).
- `docs/explainer-3d.md`; `docs/manual.html` (one section).
- `three` is already in `apps/web` (0.170.0). Add the same pinned version to `packages/tools` only. No other new
  packages. Post effects only from `three/examples/jsm` (MIT). Never commit.

## 1. Scene schema (`scene3d.ts`, zod)
```
Scene3D = {
  layout: "hero" | "grid" | "lineup" | "spotlight" | "city" | "road" | "screen" | "map" | "versus" | "stack"
          | "host" (talking head, §7),
  look?: "standard" | "cinema" (§7),
  speaker?: "narrator" | "host" | "mascot" (§7),
  props: [{ kind: PropKind, label?: string (≤ 14 chars), count?: 1–400, color?: AccentName, state?: string }] (1–6),
  camera: "push_in" | "pull_out" | "orbit_left" | "orbit_right" | "crane_up" | "crane_down" | "dolly" | "top_down"
          | "low_angle",
  mood: "night" | "warm" | "danger" | "clean" | "dawn" | "money",
  accent: "yellow" | "red" | "green" | "blue" | "white",
  overlay?: { text: string (≤ 18 chars), style: "big_number" | "stamp" | "label" | "question" | "comments" | "steps",
              lines?: string[] (comments ≤ 3, steps ≤ 4) },
  action?: "drop_in" | "stack_up" | "stamp" | "open_lid" | "scan_line" | "glow" | "count_up" | "drive" | "shake",
}
```
- `PropKind` (≥ 40, each drawn in code from boxes/cylinders/extrusions, flat-shaded, like `office/scene3d/furniture.ts`):
  desk, chair, exam_desk_row, paper_stack, envelope, box, open_box, phone, laptop, monitor, server_rack, usb, bag,
  key, lock, vault_door, safe, building, hotel_tower, house, shop, school, mosque, factory, tower_crane, road, van,
  car, motorbike, bus, truck, plane, ship, tree, person (faceless silhouette, standing/sitting/typing), crowd,
  money_stack, coin, card, chart_bar, chart_line, globe, map_pin, satellite, wifi_tower, battery, charger,
  shield, warning_sign, question_mark, check_mark, cross_mark, calendar, clock, light_bulb, robot.
- Labels/screens are canvas textures (text drawn at runtime), so "SPM · KERTAS 1", "SULIT" or a fake chat on a phone
  are possible. **Never** real logos or brand marks: a check rejects labels that match a small blocklist of brand
  names (TikTok, Telegram, WhatsApp, Shopee, Apple, Samsung, Google, Facebook, Instagram, Grab, Maxis, Celcom,
  Unifi…). Generic words ("chat app", "bank") are fine.
- `map` layout: a simplified outline of Peninsular + East Malaysia from Natural Earth (public domain; store the
  simplified points in the repo with a note on the source), drawn as extruded tiles or dots.
- Counts > 30 use instancing (the "384,000 calon" shot = rows of desks to the horizon).

## 2. Director (`direct(scenes, timings) → RenderPlan`, pure)
- One scene per narration sentence. Its length = that sentence's voice duration from the TTS/Whisper timings already
  produced by 074 (+ 0.15 s pad). Sentences longer than 5 s get a second camera beat (the same scene, a new move).
- Variety rules: never the same layout or camera twice in a row; at most 2 moods per video; the accent colour stays
  the same unless `danger` is used for a twist; the first scene is a hook (big_number, question or stamp overlay).
- Fill missing fields with sensible defaults, and return `warnings[]` for anything fixed.
- Every number in an overlay or label must appear in the fact sheet (reuse `validateNumbersInFactSheet`).

## 3. Renderer (worker mode `scene3d`)
- Input: `{plan, width: 1080, height: 1920, fps: 30, out_dir}`. Load the bundled page in headless Chromium with GPU
  flags (`--use-angle=d3d11 --enable-gpu-rasterization --ignore-gpu-blocklist`). It falls back to SwiftShader when
  no GPU is available (slower; report it).
- **Deterministic frames**: no `requestAnimationFrame` clock. The page exposes `renderAt(t)`; the worker steps
  `t = i / fps` and reads each frame (`canvas.toBlob('image/png')` or `page.screenshot({clip})`), writing
  `frame_00001.png …` or piping raw RGBA to ffmpeg (preferred if it works; measure both and keep the faster one).
- Look: `MeshStandardMaterial` with flat shading, a soft key light plus rim light per mood, fog for depth, an
  `EffectComposer` with bloom (small), a vignette and light film grain. Shadows on (PCF soft, 2048 px map).
- Camera moves use easing (`easeInOutCubic`); a slight hand-held drift (deterministic noise) is fine; no motion
  sickness: max rotation 25° per scene.
- Actions animate over the first 0.8 s of a scene (drop_in with a small bounce, stamp with a scale punch + red ink
  decal, scan_line = a green line sweeping, count_up = the overlay number counting to its value).
- Cuts: 6-frame whip blur or a quick fade between scenes (alternate; part of the plan).
- Runs inside `withGpuLock` (shared with Whisper / NVENC / ComfyUI) and respects the existing game guard.
- Speed target on the owner's RTX 3060: a 60 s video renders in ≤ 4 min. Report the real time.

## 4. Assembly
The rendered scene clips go into the existing 074 assembly instead of the 2D template clips: voice-over, Whisper word
captions, music bed (`<clip_folder>/music` when set, −20 dB, ducked under voice), and a short whoosh at each cut.
Generate the whoosh with ffmpeg (`anoisesrc` + band-pass + fade, saved once in the cache; no downloaded sound
files). Captions: bold uppercase, 2–3 words per cue, the keyword the script marks (`*kata*`) in yellow, black
outline, bottom third above the TikTok safe zone (reuse `captionsAss` with a new style `"bold3d"`).

## 5. Quality gate (before the video draft is saved)
- ffmpeg `blackdetect`/`freezedetect`: no black or frozen stretch > 0.5 s.
- A contact sheet of one frame per scene → `ctx.describeImages` asks: "Is the main object clear? Is any text cut off
  or unreadable? Does the picture match this sentence?" Scenes that fail are re-rendered once with the director's
  fallback (layout `hero`, camera `push_in`). The answers go into the draft notes.
- The draft notes also list: render time, GPU or SwiftShader, every number on screen with its fact-sheet source.

## 6. Agent prompt (Cikgu Info V3)
When `style` is 3d, every script sentence gets a `scene3d` visual. Teach it with 6 short examples written for the
schema: a big number over a crowd/grid, a question-mark hook, a stamped "SULIT/BOCOR?" object, a map with pins, a
phone screen with a chat, a versus scene. Keep sentences short (≤ 14 words), one idea each, and mark one keyword per
sentence with `*…*`.

## 7. Power features (from a second reference, seen 2026-12-05, plus retention research)
The owner's best reference is an Indonesian series made with code (cinematic low-poly room at sunset, a person and a
small mascot talking). Add these; they are what makes it feel expensive:
1. **Cinematic look preset `cinema`**: depth of field (three `BokehPass`, focus on the speaking subject), a sunset
   window with blurred city lights behind (emissive dots + bloom), warm key light, cool fill. Use it for "host" scenes.
2. **Two talking hosts** (new props `host_person`, `host_mascot`), talking-head shots only (no walking; that is
   Phase B):
   - our **own** designs: a low-poly person (glasses, hoodie, colour slots) and a **MyOfis mascot** (draw an
     original one, e.g. a small rounded robot with a screen face). Never copy an existing mascot (not Claude's, not
     any brand's); keep a note in the docs that it is original;
   - mouth opens and closes from the voice loudness of *that* line (an RMS envelope from the TTS audio, computed in
     a pure function `mouthCurve(samples, fps)`); blink every 3–5 s (deterministic); small breathing/head tilt;
   - dialogue scripts: each sentence has `speaker: "host" | "mascot" | "narrator"`, voiced with different Edge TTS
     voices (`ms-MY-OsmanNeural` / `ms-MY-YasminNeural`, chosen in the agent config). Camera cuts to whoever speaks.
3. **Caption style `karaoke`**: the full sentence appears word by word with the upcoming words dimmed, placed in the
   top third (clear of the TikTok right rail). Keep `bold3d` (bottom, yellow keyword) as the other style.
4. **Comment bubbles hook** (`overlay.style = "comments"`): 2–3 generic viewer-style questions pop in during the first
   3 s ("ni guna apa ni?", "tutor please"). No usernames, no avatars, no platform look-alike UI.
5. **Glass step cards** (`overlay.style = "steps"`): a frosted card with a title and up to 4 numbered lines, sliding
   in over a dimmed scene, one line per narration beat.
6. **Series frame**: a small top label from the agent config (e.g. "CIKGU INFO · EP 12", the episode number counted
   per series) and an end card (2 s): "Simpan dulu, FOLLOW untuk part 2" or the script's own CTA.
7. **Retention rules in the director** (from 2026 short-form research; treat the numbers as rules of thumb):
   - the hook resolves by 3 s: the first scene shows the result, the big number or the question, with on-screen text
     in the **first frame** (many first views start muted);
   - a pattern interrupt at least every 4 s (cut, camera change, overlay, or sound accent);
   - order: hook (0–3 s) → why it matters (3–10 s) → the value → CTA;
   - the director returns a `retention` report (seconds to first text, longest stretch without a change) and fails
     the plan when the first text is later than 0.3 s or a stretch exceeds 4.5 s.

## Tests (each fails without the change)
- power features: `mouthCurve` is 0 on silence and rises on speech; blinks are deterministic; dialogue lines switch
  camera to the speaker; `karaoke` cues reveal words in order with the rest dimmed; comment/steps overlays validate
  (no "@" usernames, ≤ 4 steps); the retention check fails a plan with a 6 s static stretch or no first-frame text;
- schema: every PropKind/layout/camera/mood parses; bad values rejected; label brand blocklist;
- director: timings from sentence durations; no repeated layout/camera in a row; ≤ 2 moods; long sentence → two beats;
  hook rule; numbers not in the fact sheet → error;
- props: every PropKind builds a mesh with < 5,000 triangles (crowds via instancing) and a bounding box within
  limits (run in Bun with three's core, no WebGL needed);
- renderer smoke: worker mode `scene3d` at 108×192, 6 frames, 2 scenes → 6 non-blank PNG frames, same frame twice
  for the same `t` (determinism, compare hashes);
- assembly: a 2-scene 3D script through `explainer_render` with fake TTS audio produces an MP4 with audio and
  captions (ffprobe), and the quality gate reports no black frames.

## Proof
`bun run verify --task 080`. Render two real samples on this PC and save them **outside the repo**:
1. 30–45 s narrator style (`bold3d` captions): "Internet Malaysia dulu vs sekarang", numbers only from a fact sheet
   you write into the report with sources;
2. 30–45 s dialogue style (`cinema` look, host + mascot, `karaoke` captions, comment-bubble hook, a steps card, end
   card): "3 cara elak scam QR".
For each, put in the report: its path, render time, GPU/SwiftShader, the retention report, and a contact sheet
(one frame per scene). Do not post
anything. Do not commit.
