# Review 082: "Pilih Gambar" page (Claude, 2026-12-05) — FAIL, fix before commit

Path safety and route guards are good. The results half does not work on a real run.

Re-run: `bun test apps/hub/test/photo-picker-page.test.ts` 6 pass; typecheck clean.

## High
- **H1. Results are read from events that do not exist.** `apps/hub/src/photoRequests.ts:177,184,240,297` match
  `tool.call` / `tool.result` and read `payload.output`. The real types are `agent.tool_call` / `agent.tool_result`
  (`packages/shared/src/events.ts`), and `agent.tool_result` carries only `{call_id, tool, ok, summary}`: no tool
  output is stored (`packages/tools/src/run.ts`). The test seeds invented `tool.result` events with `output`, so it
  never touches the real path. Result on a real run: no picks, no `output_folder`, no captions, the "tiada gambar
  dipilih" failed branch, and `/open-folder` always 400.
  Fix: make the structured result readable by the hub (e.g. an optional `data` field on `agent.tool_result`, set only
  by `photo_pick` and `photo_caption_save`, size-capped, no secrets), match on `agent.tool_*`, and rewrite the test to
  seed events in the real shape (copy a real event from a run of the tool in a test, do not hand-write a new shape).
  Captions can come from the `agent.tool_call` args.

## Medium
- **M1.** Only the first 4 picks get a thumbnail (`packages/tools/src/photos.ts`, `Math.min(4, picks.length)`).
  For page jobs attach a thumbnail for every pick (≤ 10); keep 4 for chat/Telegram.
- **M2.** Positional thumbnail fallback (`photoRequests.ts:323-327`, `availableThumbs[idx]`) can show another photo
  under a pick. Remove it; match by id/name only.

## Low
- **L1.** `sendPhotoCmd` (`apps/hub/src/core.ts`) sends to the first connected runner when the agent is not pinned
  (could be the AWS runner). Return `{configured:true, runner_online:false, error:"Pin runner dulu"}`.
- **L2.** The `caption.txt` fallback (`photoRequests.ts:195-203`) reads a runner-reported path from the hub's disk.
  Drop it; use the `photo_caption_save` call args.
- **L3.** `openPhotoFolderOnHost` spawns `explorer.exe` without `env`; pass the scrubbed env helper.
- **L4.** `/folders` throws 404 when `photo-picker` is not in the room; return `{configured:false}` with "agent tak
  ada dalam bilik ini" so the page shows the setup card.
- **L5.** `packages/shared/src/protocol.ts` seems to add the `photo.cmd` schema twice; keep one.

## Proof needed
A real (fake-folder, temp dir) end-to-end run: start a pick from the page route against the mock-script agent, let
the real tool write real events, then `GET` the request list and show picks + folder + captions. Screenshots must come
from that, not from a mocked API. Append "## Fixes after review" to `082-report.md`.
