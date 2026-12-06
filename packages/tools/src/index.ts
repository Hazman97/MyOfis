import { CONTENT_TOOLS, addFeatureNoteTool } from "./content.ts";
import { editFileTool, listDirTool, readFileTool, writeFileTool } from "./fs.ts";
import { GIT_TOOLS } from "./git.ts";
import { GITEA_TOOLS } from "./gitea.ts";
import { consultTeamTool, consultTool, handoffTool } from "./handoff.ts";
import { LEARNING_TOOLS } from "./memory.ts";
import { runCommandTool } from "./shell.ts";
import { WEB_TOOLS } from "./web.ts";
import { RESEARCH_TOOLS } from "./research.ts";
import { VIDEO_TOOLS } from "./video.ts";
import { clipLibraryTool } from "./clips.ts";
import { OPENCHATCUT_TOOLS } from "./openchatcut.ts";
import { DOC_TOOLS } from "./docs.ts";
import { meetingTranscribeTool } from "./meeting.ts";
import { motionRenderTool } from "./motion.ts";
import { clipFindTool, clipRenderTool, clipScoreTool } from "./clipFactory.ts";
import { analyzeTrackBeats, montagePlanTool, musicBeatsTool } from "./beats.ts";
import { explainerRenderTool } from "./explainer.ts";
import { designRenderTool, embedBrandFontsCss, renderHtmlToPng } from "./design.ts";
import { whatsappLinkTool, whatsappSendTool } from "./whatsapp.ts";
import { PHOTO_TOOLS, photoCaptionSaveTool, photoFfmpegStats, photoPickTool, resolvePhotoTarget } from "./photos.ts";
import { ComfyManager, cleanupStaleComfy, comfyInstalled, comfyManager, comfyPaths, imageGenerateTool, killComfyNow, stopComfy } from "./comfy.ts";
import { detectFacesWithWorker, findHighlightsTool, makeShortsTool, parseScoredHighlightsJson } from "./highlights.ts";
import { GMAIL_TOOLS } from "./gmail.ts";
import { withGpuLock } from "./gpuLock.ts";
import type { ToolDef } from "./types.ts";

export * from "./types.ts";
export * from "./safety.ts";
export { runTool, sanitizeArgs } from "./run.ts";
export { execArgv } from "./shell.ts";
export { GiteaClient } from "./gitea.ts";
export { checkUrl } from "./web.ts";
export { htmlToText, isPrivateAddress } from "./research.ts";
export {
  buildExplainerAudioFilter,
  buildXfadeTransitions,
  defaultExplainerAudioDir,
  discoverExplainerAudio,
  groupKineticWords,
  hexToAssColor,
  kineticCaptionsAss,
  revealCaptionsAss,
  renderScenePreviewMp4,
  renderSceneVisual,
  type ExplainerRenderMode,
} from "./explainer.ts";
export { gitDefaultBranch, giteaRepoOf } from "./git.ts";
export {
  HD_PRESET,
  HD_SUFFIX,
  buildEditArgs,
  buildHdArgs,
  captionsAss,
  chooseClipFit,
  clipLengths,
  detectStoryCutPoints,
  emojiFontName,
  evaluateReview,
  ffmpegBin,
  ffprobeBin,
  isHdPrepared,
  isTiktokHdPrepared,
  parseBlackdetect,
  parseCropdetect,
  parseLoudness,
  parseProbe,
  parseSignalstats,
  parseSilences,
  parseVisionShotLine,
  parseWhisperJson,
  remuxArgs,
  shotsFromScenes,
  whisperBinary,
  whisperModel,
  whisperVadModel,
  wrapAssEmoji,
  type Encoder,
  type VideoProbe,
} from "./video.ts";
export { EditPlan } from "@agent-office/shared";
export { openchatcutToken, parseMcpBody } from "./openchatcut.ts";
export { meetingWhisperArgs } from "./meeting.ts";
export { clipFindTool, clipRenderTool, clipScoreTool } from "./clipFactory.ts";
export { explainerRenderTool } from "./explainer.ts";
export { buildHyperframesArgs, hyperframesBinary, motionEnv, motionRenderTool } from "./motion.ts";
export { chooseClips, clipKey, musicTracks, readIndex, scanFolder, type ClipEntry } from "./clips.ts";
export { analyzeTrackBeats, montagePlanTool, musicBeatsTool } from "./beats.ts";
export { designRenderTool, embedBrandFontsCss, renderHtmlToPng } from "./design.ts";
export { ComfyManager, cleanupStaleComfy, comfyInstalled, comfyManager, comfyPaths, imageGenerateTool, killComfyNow, stopComfy } from "./comfy.ts";
export { detectFacesWithWorker, findHighlightsTool, makeShortsTool, parseScoredHighlightsJson } from "./highlights.ts";
export { McpHttpClient, buildMcpTools, type McpListedTool } from "./mcp.ts";
export { withGpuLock } from "./gpuLock.ts";
export {
  createPersistentWaRateLimiter,
  currentWaWorker,
  ensureWaWorker,
  onWaWorkerStart,
  rememberWaAllowlist,
  setWaKeepAlive,
  setWaWorkerFactory,
  waAuthDir,
  whatsappAvailable,
  whatsappLinkTool,
  whatsappSendTool,
  type WaMessageEvent,
  type WaWorker,
} from "./whatsapp.ts";
export {
  PHOTO_TOOLS,
  listPhotoSubfolders,
  openPhotoFolderOnHost,
  photoCaptionSaveTool,
  photoFfmpegStats,
  photoPickTool,
  resolvePhotoTarget,
  type PhotoSubfolderItem,
} from "./photos.ts";

/** Every tool an agent can be granted, by name. Agents list the names they may use in `agents.tools`. */
export const TOOL_REGISTRY: Record<string, ToolDef> = Object.fromEntries(
  [
    readFileTool,
    listDirTool,
    writeFileTool,
    editFileTool,
    runCommandTool,
    ...GIT_TOOLS,
    ...GITEA_TOOLS,
    handoffTool,
    consultTool,
    consultTeamTool,
    ...WEB_TOOLS,
    ...CONTENT_TOOLS,
    addFeatureNoteTool,
    ...LEARNING_TOOLS,
    ...RESEARCH_TOOLS,
    ...VIDEO_TOOLS,
    clipLibraryTool,
    ...OPENCHATCUT_TOOLS,
    ...DOC_TOOLS,
    meetingTranscribeTool,
    motionRenderTool,
    clipFindTool,
    clipScoreTool,
    clipRenderTool,
    musicBeatsTool,
    montagePlanTool,
    explainerRenderTool,
    designRenderTool,
    imageGenerateTool,
    findHighlightsTool,
    makeShortsTool,
    ...GMAIL_TOOLS,
    whatsappLinkTool,
    whatsappSendTool,
    ...PHOTO_TOOLS,
  ].map((t) => [t.name, t as unknown as ToolDef]),
);

/** Tools that need the Gitea token (git push/clone to Gitea, Gitea API). */
export const NEEDS_GITEA = new Set(["git_clone", "git_push", ...GITEA_TOOLS.map((t) => t.name)]);

/** Tools that read briefs / feature log / past drafts: the hub sends project context only to agents that have one. */
export const NEEDS_PROJECT_CONTEXT = new Set(CONTENT_TOOLS.map((t) => t.name));

/** A `feature_note` job runs with exactly these tools, whatever the agent normally has (check CI, then write the note). */
export const FEATURE_NOTE_TOOLS = ["gitea_ci_status", "add_feature_note"];

/**
 * Tools that only the owner's buttons run (direct jobs). The AI runtime refuses them even if an agent's
 * list names them, and agent saves drop them (task 071: WhatsApp from the bot number).
 */
export const BUTTON_ONLY_TOOLS = new Set(["whatsapp_link", "whatsapp_send"]);
