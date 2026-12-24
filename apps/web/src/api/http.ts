import type {
  AccountSignature,
  Agent,
  AgentEvent,
  BeatAnalysis,
  ContentDraft,
  DocHit,
  DesignSizeId,
  DesignTemplateId,
  DraftDecision,
  DraftKind,
  EditPlan,
  EditSuggestions,
  HdTarget,
  ImageGenSettings,
  ImageGenSizeId,
  LearnState,
  LogEntry,
  McpServerPublic,
  Platform,
  PublicHdSettings,
  SocialPlacement,
  ProjectDoc,
  FeatureNote,
  FeatureNoteInput,
  Job,
  OfficeState,
  Project,
  ProjectBrief,
  ProjectBriefInput,
  ProviderPreset,
  ProviderPublic,
  RenderInfo,
  Run,
  Runner,
  Schedule,
  StoredHighlights,
  Transcript,
  TriggerPublic,
  WebPost,
  ZernioPlatform,
  ClipCandidate,
} from "@agent-office/shared";

export type { AccountSignature, ZernioPlatform };

export interface ToolInfo {
  name: string;
  description: string;
  category: string;
}

/** HQ, a room the owner made (maybe shared with friends), or a member's personal room. */
export interface Room {
  id: string;
  name: string;
  kind: "hq" | "room" | "personal";
  daily_token_budget: number;
  left_today: number | null;
  members: { id: string; email: string; name: string }[];
  agents: number;
  projects: number;
  current: boolean;
}

/** A friend with their own workspace on the owner's MyOfis (Settings → Members). */
export interface Member {
  id: string;
  email: string;
  name: string;
  disabled: boolean;
  workspace_id: string;
  created_at: string;
  shares: { agent_id: string; agent_name: string; daily_token_budget: number; used_today: number }[];
  tokens_today: number;
}

/** GET /api/system: the running system, for the System page. */
export interface SystemTable {
  name: string;
  columns: { name: string; type: string; not_null: boolean; primary: boolean }[];
  foreign_keys: { columns: string[]; table: string; foreign_columns: string[] }[];
  note?: string;
}
export interface SystemInfo {
  generated_at: string;
  runtime: { bun: string; platform: string; auth_mode: string };
  versions: { package: string; name: string; deps: Record<string, string> }[];
  counts: Record<string, number>;
  event_types: string[];
  integrations: { telegram: boolean; gitea: boolean; web_search: string; websites: string[]; social: Record<string, string[]>; backups: number };
  schema: SystemTable[];
}

export interface Approval {
  id: string;
  run_id: string;
  agent_id: string;
  action: string;
  risk_level: "safe" | "review" | "dangerous";
  details: { tool?: string; args?: Record<string, unknown> } & Record<string, unknown>;
  status: "pending" | "approved" | "rejected" | "expired";
  decided_via: "web" | "telegram" | null;
  decided_at: string | null;
  created_at: string;
}

export interface GiteaSettings {
  url: string;
  has_token: boolean;
  token_hint: string | null;
}

export type WebSearchProvider = "duckduckgo" | "searxng" | "tavily" | "brave";
export interface WebSearchSettings {
  /** Tried first; the other providers that are set up are fallbacks (`order`). */
  provider: WebSearchProvider;
  searxng_url: string;
  key_provider: "tavily" | "brave" | null;
  has_key: boolean;
  key_hint: string | null;
  order: WebSearchProvider[];
}
export interface BackupInfo {
  date: string;
  size_bytes: number;
  created_at: string;
}
export interface TelegramSettings {
  has_token: boolean;
  token_hint: string | null;
  chat_id: string;
  enabled: boolean;
}

export interface TtsSettings {
  base_url: string;
  has_key: boolean;
  key_hint: string | null;
  model: string;
  voice: string;
  speed: number;
}

export type MemoryTarget = "memory" | "user";
export interface AgentMemory {
  memory: string[];
  user: string[];
  limits: Record<MemoryTarget, number>;
  write_approval: boolean;
}
/** Usage comes from GET /skills only (see apps/hub/src/learning.ts skillsWithUsage). */
export interface SkillUsage {
  runs: number;
  last_used_at: string | null;
  bad_runs: number;
  stale: string | null;
}
export interface Skill {
  name: string;
  description: string;
  content: string;
  usage?: SkillUsage;
}
/** A change an agent wants: a skill (create/patch/delete) or memory ops when write approval is on. */
export interface Proposal {
  id: string;
  kind: "skill" | "memory";
  agent_id: string;
  run_id: string | null;
  name: string;
  action: string;
  content: string;
  previous: string | null;
  reason: string;
  status: "pending" | "approved" | "rejected";
  error: string | null;
  warnings: string[];
  created_at: string;
  decided_at: string | null;
}

export interface ChatThread {
  thread_id: string;
  title: string;
  first_at: string;
  last_at: string;
  messages: number;
}

export interface CatalogSkill {
  source: "anthropic" | "hermes";
  path: string;
  name: string;
  description: string;
  category: string;
  license: string;
  open_license: boolean;
  has_extra_files: boolean;
  url: string;
}
export interface InstagramSettings {
  connected: boolean;
  enabled: boolean;
  ig_user_id: string | null;
  username: string | null;
}
/** GET /api/projects/:id/tiktok: TikTok posting through Zernio (zernio.com). The API key never reaches the browser. */
export interface TikTokSettings {
  has_key: boolean;
  key_hint: string | null;
  /** The chosen TikTok account (Zernio account id), or null. */
  account_id: string | null;
  username: string | null;
  display_name: string | null;
  /** TikTok accounts connected in Zernio (filled after saving / testing the key). */
  accounts: { id: string; username: string; display_name: string; followers: number | null; needs_reconnection: boolean }[];
}

export interface ThreadsSettings {
  has_token: boolean;
  token_hint: string | null;
  user_id: string | null;
  username: string | null;
  expires_at: string | null;
}
export interface FacebookSettings {
  page_id: string;
  page_name: string | null;
  has_token: boolean;
  token_hint: string | null;
}
export interface PublishSettings {
  url: string;
  has_secret: boolean;
  secret_hint: string | null;
  info: { site_name: string; post_types: string[] } | null;
  checked_at: string | null;
}
export interface ChatAttachment {
  id: string;
  name: string;
  content_type: string;
}
export interface ChatMessage {
  job_id: string;
  agent_id: string;
  text: string;
  created_at: string;
  status: Job["status"];
  created_by?: "owner" | "assistant";
  run_id: string | null;
  reply: string | null;
  /** Photos sent with the message (Publisher). */
  attachments?: ChatAttachment[];
  /** Videos the agent made for this message (Editor): open them in the Video Studio. */
  renders?: ChatAttachment[];
  /** Editor's edit options for this message (tool suggest_edits), newest set; null when none. */
  suggestions?: EditSuggestions | null;
}

/** POST /api/providers/:id/scan: one tested model. */
export interface ScanResult {
  model: string;
  ok: boolean;
  tool_calls: boolean;
  ms: number;
  error: string | null;
}

/** POST /api/providers/:id/test */
export interface ModelTest {
  ok: boolean;
  tool_calls: boolean;
  ms: number;
  reply: string;
  error: string | null;
}

/** GET /api/skills/assignments: who sees which skill. `skills: "all"` = every skill, also new ones. */
export interface SkillAssignments {
  skills: string[];
  agents: { id: string; slug: string; name: string; sprite: string; enabled: boolean; skills: "all" | string[]; reads_skills: boolean }[];
}

/** Settings → Social accounts: a Zernio API key and all supported social accounts it manages. */
export interface ZernioAccount {
  id: string;
  platform: ZernioPlatform;
  username: string;
  display_name: string;
  followers: number | null;
  needs_reconnection: boolean;
  label: string;
  enabled: boolean;
  signature?: AccountSignature | null;
}
export interface ZernioConnection {
  id: string;
  label: string;
  key_hint: string;
  accounts: ZernioAccount[];
  checked_at: string;
}
/** An enabled Zernio account a draft, agent, project, or schedule can post to. */
export interface SocialTarget {
  id: string;
  platform: ZernioPlatform;
  label: string;
  username: string;
  connection: string;
  needs_reconnection: boolean;
  signature?: AccountSignature | null;
}

/** GET /api/storage: where the office keeps data on the hub PC (Settings → Storage). */
export interface StoragePlace {
  key: string;
  label: string;
  what: string;
  path: string;
  group: "data" | "runner" | "tools";
  exists: boolean;
  bytes: number | null;
  files: number | null;
  partial: boolean;
}

/** GET /api/video-hd: recent "Video HD" jobs (TikTok HD, WhatsApp HD, WhatsApp Status). */
export interface VideoHdItem {
  job_id: string;
  status: Job["status"];
  created_by?: "owner" | "assistant";
  created_at: string;
  target: HdTarget;
  covers?: SocialPlacement[];
  mode: "auto" | "remux" | "reencode";
  source: { id: string | null; name: string };
  result: { id: string; name: string; size: number } | null;
  results?: { id: string; name: string; size: number }[];
  /** What was done and why (the runner's message). */
  note: string;
  error: string | null;
}
export type TikTokHdItem = VideoHdItem;

/** GET /api/videos: the room's videos for the Video Studio home, newest first. */
export interface VideoListItem {
  id: string;
  name: string;
  size: number;
  created_at: string;
  /** set when Editor (or a re-render) made it; null = a video you sent */
  run_id: string | null;
  has_transcript: boolean;
}

/** GET /api/videos/:id: the Video Studio's view of one video. */
export interface VideoInfo {
  upload: { id: string; name: string; content_type: string; size: number; run_id: string | null; created_at: string };
  render: RenderInfo;
  /** false = the owner's own clip: the plan is a starting point (the whole video) */
  known: boolean;
  drafts: ContentDraft[];
  presets: Record<string, { label: string; width: number; height: number; max_seconds: number }>;
  last_render_job: { id: string; status: string; created_at: string; result_upload_id: string | null } | null;
  /** Speech of each source file, keyed by upload id (render.attachments[].id); null = not transcribed yet. */
  transcripts: Record<string, Transcript | null>;
  music_beats?: BeatAnalysis | null;
  /** The newest "Transcribe" job for this video (no AI, whisper on the runner PC). */
  transcribe_job: { id: string; status: string } | null;
  /** Editor's newest edit options for this video's source files, if any. */
  suggestions: EditSuggestions | null;
  /** Task 053: saved highlight windows with scores. */
  highlights?: StoredHighlights | null;
}

export interface ExplainerFactCheck {
  index: number;
  claim: string;
  value: string;
  source_url: string;
  verified: boolean;
  reason: string | null;
}

export interface ExplainerImportResult {
  status: number;
  job_id?: string;
  error?: string;
  verified: number;
  failed: { index: number; claim: string; source_url: string; reason: string }[];
  facts: ExplainerFactCheck[];
}

export type ExplainerStep = "research" | "script_review" | "rendering" | "video_review" | "done" | "failed" | "stopped";

export interface PhotoFoldersResponse {
  configured: boolean;
  agent_id: string | null;
  agent_name: string | null;
  runner_online: boolean;
  error?: string;
  root_count: number;
  folders: { name: string; count: number }[];
}

export interface PhotoPickedItem {
  index: number;
  file: string;
  original: string;
  moment: string;
  why: string;
  score: number | null;
  thumbnail_upload_id: string | null;
}

export interface PhotoRequestItem {
  job_id: string;
  run_id: string | null;
  created_at: string;
  subfolder: string;
  count: number;
  notes: string;
  status: "running" | "done" | "failed" | "stopped";
  message: string | null;
  output_folder: string | null;
  provider: string | null;
  total_scanned: number;
  picks: PhotoPickedItem[];
  skipped: {
    total: number;
    blurry: number;
    dark_or_bright: number;
    duplicate: number;
    heic: number;
    heic_note?: string;
  };
  captions: [string, string, string] | null;
}

export interface ExplainerRequestItem {
  job_id: string;
  root_job_id?: string;
  round?: number;
  revising?: boolean;
  topic: string;
  created_at: string;
  step: ExplainerStep;
  run_id: string | null;
  run_outcome?: string | null;
  script_run_id: string | null;
  render_run_id: string | null;
  error: string | null;
  request: {
    mode?: "import" | "auto";
    topic?: string;
    trending?: boolean;
    length_s?: number;
    style?: "2d";
    format?: "short" | "story";
    theme?: "glow" | "paper" | "clean";
    voice?: string;
    project_id?: string | null;
    tiktok_account?: string | null;
    notes?: string;
  } | null;
  script_draft_id: string | null;
  video_draft_id: string | null;
  script_draft: {
    id: string;
    status: string;
    title: string;
    body: string;
    publish_error: string | null;
    meta: WebPost | null;
  } | null;
  video_draft: {
    id: string;
    status: string;
    title: string;
    body: string;
    publish_at: string | null;
    published_url: string | null;
    publish_error: string | null;
    video_upload_id: string | null;
    render_mode?: "hyperframes" | "frames" | "static" | null;
    has_voice?: boolean | null;
  } | null;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly issues?: { path: (string | number)[]; message: string }[],
  ) {
    super(message);
  }
}

/** Relative URLs only — works on localhost, behind Vite's proxy, and behind Cloudflare Tunnel. */
async function request<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
    headers: init.body !== undefined ? { "content-type": "application/json" } : undefined,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    credentials: "same-origin",
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; issues?: ApiError["issues"] };
  if (res.status === 401 && path !== "/auth/login") onUnauthorized();
  if (!res.ok) {
    const detail = data.issues?.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new ApiError(res.status, detail ? `${data.error}: ${detail}` : (data.error ?? res.statusText), data.issues);
  }
  return data;
}

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn: () => void) => (onUnauthorized = fn);

export const api = {
  login: (token: string) => request<{ ok: true }>("/auth/login", { body: { token } }),
  logout: async () => {
    const r = await request<{ ok: true; logout_url?: string | null }>("/auth/logout", { method: "POST" });
    // Cloudflare Access keeps its own session: end it there too
    if (r.logout_url) window.location.assign(r.logout_url);
    return r;
  },
  authMode: () => request<{ mode: "local" | "cf-access" }>("/auth/mode"),
  me: () => request<{ ok: true; mode: string; email: string; name: string; role: "owner" | "member"; workspace_id: string; home_workspace_id: string }>("/auth/me"),
  rooms: () => request<{ rooms: Room[] }>("/rooms"),
  createRoom: (body: { name: string; daily_token_budget: number }) => request<{ room: Room }>("/rooms", { body }),
  updateRoom: (id: string, body: { name?: string; daily_token_budget?: number }) => request<{ room: Room }>(`/rooms/${id}`, { method: "PATCH", body }),
  setRoomMembers: (id: string, userIds: string[]) => request<{ room: Room }>(`/rooms/${id}/members`, { method: "PUT", body: { user_ids: userIds } }),
  moveAgent: (id: string, workspaceId: string) => request<{ ok: true }>(`/agents/${id}/move`, { body: { workspace_id: workspaceId } }),
  moveProject: (id: string, workspaceId: string) => request<{ ok: true }>(`/projects/${id}/move`, { body: { workspace_id: workspaceId } }),
  members: () => request<{ members: Member[] }>("/members"),
  inviteMember: (body: { email: string; name: string }) => request<{ member: Member }>("/members", { body }),
  updateMember: (id: string, body: { name?: string; disabled?: boolean }) => request<{ member: Member }>(`/members/${id}`, { method: "PATCH", body }),
  setMemberShares: (id: string, shares: { agent_id: string; daily_token_budget: number }[]) =>
    request<{ member: Member }>(`/members/${id}/shares`, { method: "PUT", body: { shares } }),

  state: () => request<{ state: OfficeState }>("/state"),
  settings: () =>
    request<{ paused: boolean; auth_mode: string; timezone: string; public_base_url: string }>("/settings"),
  setPaused: (paused: boolean) => request<{ paused: boolean }>("/settings/pause", { body: { paused } }),

  agents: () => request<{ agents: Agent[] }>("/agents"),
  createAgent: (body: Partial<Agent>) => request<{ agent: Agent }>("/agents", { body }),
  agentMemory: (id: string) => request<AgentMemory>(`/agents/${id}/memory`),
  setMemory: (id: string, target: MemoryTarget, entries: string[]) =>
    request<{ entries: string[] }>(`/agents/${id}/memory/${target}`, { method: "PUT", body: { entries } }),
  memorySettings: () => request<{ write_approval: boolean; limits: Record<MemoryTarget, number> }>("/memory/settings"),
  setMemoryApproval:(write_approval: boolean) => request<{ write_approval: boolean }>("/memory/settings", { method: "PUT", body: { write_approval } }),
  skills: () => request<{ skills: Skill[] }>("/skills"),
  importSkill: (content: string) => request<{ skill: Skill }>("/skills", { body: { content } }),
  deleteSkill: (name: string) => request<{ ok: true }>(`/skills/${encodeURIComponent(name)}`, { method: "DELETE" }),
  /** Which agents (of this room) see which skills. */
  skillAssignments: () => request<SkillAssignments>("/skills/assignments"),
  /** One skill → exactly these agents (they also get the skill tools). */
  setSkillAgents: (name: string, agentIds: string[]) => request<{ ok: true }>(`/skills/${encodeURIComponent(name)}/agents`, { method: "PUT", body: { agent_ids: agentIds } }),
  /** One agent → "all" skills (new ones too) or exactly these. */
  setAgentSkills: (agentId: string, skills: "all" | string[]) => request<{ ok: true }>(`/agents/${encodeURIComponent(agentId)}/skills`, { method: "PUT", body: { skills } }),
  proposals: (pendingOnly = false) => request<{ proposals: Proposal[] }>(`/proposals${pendingOnly ? "?status=pending" : ""}`),
  decideProposal: (id: string, decision: "approve" | "reject") => request<{ proposal: Proposal }>(`/proposals/${id}/decide`, { body: { decision } }),
  updateAgent: (id: string, body: Partial<Agent>) => request<{ agent: Agent }>(`/agents/${id}`, { method: "PATCH", body }),
  deleteAgent: (id: string) => request<{ ok: true }>(`/agents/${id}`, { method: "DELETE" }),
  createExternalToken: (id: string) => request<{ token: string; token_hint: string }>(`/agents/${id}/external-token`, { method: "POST" }),

  jobs: () => request<{ jobs: Job[] }>("/jobs"),
  createJob: (body: { agent_id: string; project_id?: string | null; title: string; type?: string; input: Record<string, unknown> }) =>
    request<{ job: Job }>("/jobs", { body }),
  cancelJob: (id: string) => request<{ ok: true }>(`/jobs/${id}/cancel`, { method: "POST" }),

  events: (since: number, limit = 5000) => request<{ events: AgentEvent[] }>(`/events?since=${since}&limit=${limit}`),
  runs: (jobId?: string) => request<{ runs: Run[] }>(`/runs${jobId ? `?job_id=${encodeURIComponent(jobId)}` : ""}`),
  run: (id: string) => request<{ run: Run; events: AgentEvent[] }>(`/runs/${id}`),
  cancelRun: (id: string) => request<{ ok: true }>(`/runs/${id}/cancel`, { method: "POST" }),

  runners: () => request<{ runners: Runner[] }>("/runners"),
  pairingCode: () => request<{ code: string; expires_at: string }>("/runners/pairing-code", { method: "POST" }),
  revokeRunner: (id: string) => request<{ ok: true }>(`/runners/${id}/revoke`, { method: "POST" }),

  booths: () => request<{ booths: BoothSummary[] }>("/booths"),
  booth: (id: string) => request<BoothDetail>(`/booths/${encodeURIComponent(id)}`),
  boothDelivery: () => request<BoothDelivery>("/booths/guest-delivery"),
  setBoothDelivery: (body: { web?: boolean; whatsapp?: boolean }) => request<BoothDelivery>("/booths/guest-delivery", { method: "PUT", body }),
  linkBoothWhatsApp: () => request<BoothDelivery>("/booths/guest-delivery/whatsapp/link", { method: "POST" }),
  unlinkBoothWhatsApp: () => request<BoothDelivery>("/booths/guest-delivery/whatsapp/unlink", { method: "POST" }),
  boothPairingCode: () => request<{ code: string; expires_at: string }>("/booths/pairing-code", { method: "POST" }),
  boothPairingState: (code: string) => request<{ used: boolean; booth_id: string | null }>(`/booths/pairing-code/${encodeURIComponent(code)}`),
  boothPhotos: (id: string, opts: { before?: string; event?: string; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (opts.before) q.set("before", opts.before);
    if (opts.event) q.set("event", opts.event);
    if (opts.limit) q.set("limit", String(opts.limit));
    return request<{ photos: BoothPhoto[] }>(`/booths/${encodeURIComponent(id)}/photos${q.size ? `?${q}` : ""}`);
  },
  /** Finds a guest's photo by the code shown on the booth; dashes/spaces/case are ignored. 404 when unknown. */
  boothPhotoByCode: (code: string) =>
    request<{ photo: BoothPhoto & { booth_name: string } }>(`/booths/share/${encodeURIComponent(code)}`),
  saveBoothSettings: (id: string, settings: BoothSettings, baseRev: number) =>
    request<{ rev: number }>(`/booths/${encodeURIComponent(id)}/settings`, { method: "PUT", body: { settings, baseRev } }),
  renameBooth: (id: string, name: string) => request<{ ok: true }>(`/booths/${encodeURIComponent(id)}`, { method: "PATCH", body: { name } }),
  boothAction: (id: string, type: BoothActionType, args?: Record<string, string>) =>
    request<BoothAction>(`/booths/${encodeURIComponent(id)}/actions`, { body: { type, ...(args ? { args } : {}) } }),
  boothAssets: (id: string) => request<{ assets: BoothAsset[] }>(`/booths/${encodeURIComponent(id)}/assets`),
  /** Background or print frame for a booth (raw body): PNG or JPEG, max 8 MB and 6000 px. */
  uploadBoothAsset: async (id: string, file: File): Promise<BoothAsset> => {
    const res = await fetch(`/api/booths/${encodeURIComponent(id)}/assets?name=${encodeURIComponent(file.name)}`, { method: "POST", body: file, headers: { "content-type": file.type || "application/octet-stream" }, credentials: "same-origin" });
    const data = (await res.json().catch(() => ({}))) as { asset?: BoothAsset; error?: string };
    if (res.status === 401) onUnauthorized();
    if (!res.ok || !data.asset) throw new ApiError(res.status, data.error ?? res.statusText);
    return data.asset;
  },
  removeBoothAsset: (id: string, assetId: string) =>
    request<{ ok: true }>(`/booths/${encodeURIComponent(id)}/assets/${encodeURIComponent(assetId)}`, { method: "DELETE" }),
  boothLogs: (id: string, all = false) => request<{ logs: BoothLog[] }>(`/booths/${encodeURIComponent(id)}/logs${all ? "?all=1" : ""}`),
  /** Without `ids`: every open entry. */
  resolveBoothLogs: (id: string, ids?: string[]) =>
    request<{ ok: true }>(`/booths/${encodeURIComponent(id)}/logs/resolve`, { body: ids ? { ids } : {} }),
  removeBooth: (id: string) => request<{ ok: true }>(`/booths/${encodeURIComponent(id)}`, { method: "DELETE" }),

  tools: () => request<{ tools: ToolInfo[] }>("/tools"),
  system: () => request<SystemInfo>("/system"),
  flowHealth: () => request<FlowHealthView>("/health/flows"),
  runCanaryNow: () => request<{ ok: true; started?: boolean }>("/health/flows/canary/run", { method: "POST" }),
  setCanaryEnabled: (enabled: boolean) => request<{ enabled: boolean }>("/health/flows/canary/settings", { method: "PUT", body: { enabled } }),
  docs: (projectId?: string) => request<{ docs: ProjectDoc[] }>(`/docs${projectId ? `?project_id=${encodeURIComponent(projectId)}` : ""}`),
  addDoc: (uploadId: string, projectId: string | null) => request<{ doc: ProjectDoc }>("/docs", { body: { upload_id: uploadId, project_id: projectId } }),
  searchDocs: (q: string, projectId?: string) => request<{ hits: DocHit[] }>(`/docs/search?q=${encodeURIComponent(q)}${projectId ? `&project_id=${encodeURIComponent(projectId)}` : ""}`),
  docText: (id: string, from = 1, to = from + 4) => request<{ doc: ProjectDoc; text: string; truncated: boolean }>(`/docs/${id}/text?from=${from}&to=${to}`),
  log: (projectId?: string, status?: "open" | "done") =>
    request<{ entries: LogEntry[] }>(`/log?${new URLSearchParams({ ...(projectId ? { project_id: projectId } : {}), ...(status ? { status } : {}) })}`),
  addLog: (body: Record<string, unknown>) => request<{ entry: LogEntry }>("/log", { body }),
  updateLog: (id: string, body: Record<string, unknown>) => request<{ entry: LogEntry }>(`/log/${id}`, { method: "PATCH", body }),
  video: (id: string) => request<VideoInfo>(`/videos/${encodeURIComponent(id)}`),
  getClips: (id: string) => request<{ clips: ClipCandidate[] | null }>(`/videos/${encodeURIComponent(id)}/clips`),
  videos: () => request<{ videos: VideoListItem[] }>("/videos"),
  /** Transcribe the video's source files with whisper on the runner PC (no AI tokens). */
  transcribeVideo: (id: string) => request<{ job: Job }>(`/videos/${encodeURIComponent(id)}/transcribe`, { method: "POST" }),
  findHighlights: (id: string, body: { count?: number; min_s?: number; max_s?: number; language?: string } = {}) =>
    request<{ job: Job }>(`/videos/${encodeURIComponent(id)}/highlights`, { method: "POST", body }),
  makeShorts: (
    id: string,
    body: { highlights?: "top" | string[]; count?: number; reframe?: "auto" | "center" | "blur"; subtitles?: boolean; hook_caption?: boolean } = {},
  ) => request<{ job: Job }>(`/videos/${encodeURIComponent(id)}/shorts`, { method: "POST", body }),
  renderVideo: (id: string, plan: EditPlan, draftId: string | null) => request<{ job: Job }>(`/videos/${encodeURIComponent(id)}/render`, { body: { plan, draft_id: draftId } }),
  videoHdList: () => request<{ items: VideoHdItem[] }>("/video-hd"),
  tiktokHdList: () => request<{ items: TikTokHdItem[] }>("/tiktok-hd"),
  socialAccounts: () => request<{ connections: ZernioConnection[]; targets: SocialTarget[]; tiktok: SocialTarget[] }>("/social-accounts"),
  projectSocialAccounts: (projectId: string) => request<{ accounts: Partial<Record<ZernioPlatform, string>> }>(`/projects/${projectId}/social-accounts`),
  saveProjectSocialAccounts: (projectId: string, accounts: Partial<Record<ZernioPlatform, string | null>>) =>
    request<{ accounts: Partial<Record<ZernioPlatform, string>> }>(`/projects/${projectId}/social-accounts`, { method: "PUT", body: { accounts } }),
  projectBio: (projectId: string) =>
    request<{
      exists: boolean;
      page: {
        id: string | null;
        project_id: string;
        slug: string;
        title: string;
        intro: string;
        avatar_upload_id: string | null;
        published: boolean;
        show_latest_posts: boolean;
        shorten_links: boolean;
        theme: { colors: { primary: string; secondary: string; accent: string; background: string; text: string } };
      };
      links: {
        id: string;
        short_id: string;
        label: string;
        url: string;
        icon: string;
        kind: "link" | "product" | "booking" | "whatsapp";
        price_text: string | null;
        image_upload_id: string | null;
        sort: number;
        enabled: boolean;
      }[];
      public_url: string;
    }>(`/projects/${projectId}/bio`),
  saveProjectBio: (projectId: string, body: Record<string, unknown>) =>
    request<{ exists: boolean; page: Record<string, unknown>; links: Record<string, unknown>[]; public_url: string }>(
      `/projects/${projectId}/bio`,
      { method: "PUT", body },
    ),
  linkStats: (projectId?: string | null, days = 30) => {
    const q = new URLSearchParams({ days: String(days) });
    if (projectId) q.set("project", projectId);
    return request<{
      days: number;
      total_clicks: number;
      total_unique: number;
      by_link: { id: string; label: string; target_url: string; draft_id: string | null; clicks: number; unique: number; bot_clicks: number; top_countries: { country: string; count: number }[] }[];
      by_draft: Record<string, { draft_id: string; clicks: number; unique: number }>;
    }>(`/links/stats?${q}`);
  },
  decideDraftSet: (setId: string, body: { decision: "approve" | "reject"; publish_at?: string | null; feedback?: string }) =>
    request<{ drafts: ContentDraft[]; decided_count: number; past_time_count?: number; empty_body_count?: number; queue_failed_count?: number; queue_failed_reason?: string | null }>(`/drafts/sets/${encodeURIComponent(setId)}/decide`, { body }),
  retryRenderDraft: (draftId: string) =>
    request<{ job_id: string; draft: ContentDraft }>(`/drafts/${encodeURIComponent(draftId)}/retry-render`, { method: "POST" }),
  explainerRequests: () => request<{ requests: ExplainerRequestItem[] }>("/explainer/requests"),
  explainerRetry: (jobId: string) =>
    request<{ job_id: string }>(`/explainer/requests/${encodeURIComponent(jobId)}/retry`, { method: "POST" }),
  explainerPreviewMotion: (draftId: string) =>
    request<{ upload_id: string; render_mode: "hyperframes" | "frames" | "static"; duration: number }>(
      `/explainer/drafts/${encodeURIComponent(draftId)}/preview-motion`,
      { method: "POST" },
    ),
  photoFolders: () => request<PhotoFoldersResponse>("/photos/folders"),
  photoPick: (body: { subfolder: string; count: number; notes?: string }) =>
    request<{ job_id: string }>("/photos/pick", { body }),
  photoRequests: () => request<{ requests: PhotoRequestItem[] }>("/photos/requests"),
  photoOpenFolder: (jobId: string) =>
    request<{ ok: true; opened: string }>(`/photos/requests/${encodeURIComponent(jobId)}/open-folder`, { method: "POST" }),
  getLearnState: () => request<{ state: LearnState }>("/learn/state"),
  putLearnState: (state: LearnState) => request<{ state: LearnState }>("/learn/state", { method: "PUT", body: state }),
  explainerStart: (body: {
    topic?: string;
    trending?: boolean;
    length_s: 30 | 60 | 90;
    style: "2d";
    format?: "short" | "story";
    theme?: "glow" | "paper" | "clean";
    voice?: string;
    project_id?: string | null;
    tiktok_account?: string | null;
    notes?: string;
  }) => request<{ job_id: string }>("/explainer/start", { body }),
  explainerImport: async (body: {
    text: string;
    length_s: 45 | 60 | 75 | 90;
    format?: "short" | "story";
    theme?: "glow" | "paper" | "clean";
    voice?: string;
    project_id?: string | null;
    tiktok_account?: string | null;
  }): Promise<ExplainerImportResult> => {
    const res = await fetch("/api/explainer/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      credentials: "same-origin",
    });
    const data = (await res.json().catch(() => ({}))) as Partial<ExplainerImportResult>;
    if (res.status === 401) onUnauthorized();
    if (!res.ok && res.status !== 422) {
      throw new ApiError(res.status, data.error ?? res.statusText);
    }
    return {
      status: res.status,
      job_id: data.job_id,
      error: data.error,
      verified: data.verified ?? 0,
      failed: data.failed ?? [],
      facts: data.facts ?? [],
    };
  },
  scheduleDraftSet: (setId: string, publish_at: string | null) =>
    request<{ drafts: ContentDraft[] }>(`/drafts/sets/${encodeURIComponent(setId)}/schedule`, { body: { publish_at } }),
  addZernio: (label: string, api_key: string) => request<{ connection: ZernioConnection }>("/social-accounts/zernio", { body: { label, api_key } }),
  linkZernio: (id: string, platform: ZernioPlatform) => request<{ url: string }>(`/social-accounts/${id}/link`, { body: { platform } }),
  refreshZernio: (id: string) => request<{ connection: ZernioConnection }>(`/social-accounts/${id}/refresh`, { method: "POST" }),
  patchZernio: (
    id: string,
    body: {
      label?: string;
      accounts?: Record<string, { label?: string; enabled?: boolean; signature?: { text: string; platforms_only?: boolean; position?: "end" } | null }>;
    },
  ) =>
    request<{ connection: ZernioConnection }>(`/social-accounts/${id}`, { method: "PATCH", body }),
  removeZernio: (id: string) => request<{ ok: true }>(`/social-accounts/${id}`, { method: "DELETE" }),
  quickPost: (body: { upload_id: string; accounts: string[]; caption: string; compress: boolean; brand?: boolean; when: "now" | "schedule" | "draft" | "queue"; publish_at?: string | null; project_id?: string | null }) =>
    request<{ job_id?: string; drafts?: ContentDraft[]; posting?: boolean }>("/quick-post", { body }),
  quickPostStatus: (jobId: string) =>
    request<{ job_id: string; status: string; upload_id: string | null; drafts: ContentDraft[]; errors?: { account_id: string; error: string }[]; error: string | null }>(`/quick-post/${encodeURIComponent(jobId)}`),
  quickPostCaption: (upload_id: string, notes = "") => request<{ job_id: string }>("/quick-post/caption", { body: { upload_id, notes } }),
  quickPostCaptionStatus: (jobId: string) =>
    request<{ job_id: string; status: string; caption: string; error: string | null }>(`/quick-post/caption/${encodeURIComponent(jobId)}`),
  getQueue: (accountId: string) =>
    request<{ queue: { slots: { day: number | "daily"; time: string }[]; timezone: string; paused: boolean }; next: string[]; taken: string[] }>(
      `/queues/${encodeURIComponent(accountId)}`,
    ),
  saveQueue: (accountId: string, queue: { slots: { day: number | "daily"; time: string }[]; timezone?: string; paused?: boolean }) =>
    request<{ queue: { slots: { day: number | "daily"; time: string }[]; timezone: string; paused: boolean }; next: string[]; taken: string[] }>(
      `/queues/${encodeURIComponent(accountId)}`,
      { method: "PUT", body: queue },
    ),
  compactQueue: (accountId: string) =>
    request<{ moved: number; drafts: ContentDraft[] }>(`/queues/${encodeURIComponent(accountId)}/compact`, { method: "POST" }),
  queueDraft: (draftId: string) => request<{ draft: ContentDraft }>(`/drafts/${encodeURIComponent(draftId)}/queue`, { method: "POST" }),
  getEvergreen: (accountId: string) =>
    request<{
      config: { enabled: boolean; min_age_days: number; top_percent: number; max_per_week: number; require_approval: boolean };
      can_auto_approve: boolean;
    }>(`/evergreen/${encodeURIComponent(accountId)}`),
  saveEvergreen: (
    accountId: string,
    config: { enabled: boolean; min_age_days: number; top_percent: number; max_per_week: number; require_approval: boolean },
  ) =>
    request<{
      config: { enabled: boolean; min_age_days: number; top_percent: number; max_per_week: number; require_approval: boolean };
      can_auto_approve: boolean;
    }>(`/evergreen/${encodeURIComponent(accountId)}`, { method: "PUT", body: config }),
  evergreenSummary: (accountId: string) =>
    request<{ pairs: { repost_draft_id: string; original_draft_id: string; repost_views: number; original_views: number; ratio: number }[]; avg_ratio: number | null }>(
      `/evergreen/${encodeURIComponent(accountId)}/summary`,
    ),
  bulkQuickPost: (body: {
    upload_ids: string[];
    accounts: string[];
    compress: boolean;
    brand?: boolean;
    ai_caption: boolean;
    notes?: string;
    captions?: Record<string, string>;
    when: "queue" | "daily" | "draft";
    start_date?: string;
    daily_time?: string;
    post_anyway?: boolean;
    project_id?: string | null;
  }) =>
    request<{
      batch: {
        id: string;
        set_id: string;
        items: {
          index: number;
          upload_id: string;
          name: string;
          status: "queued" | "compressing" | "caption" | "ready" | "skipped_duplicate" | "failed";
          hd_job_id: string | null;
          hd_upload_id: string | null;
          caption_job_id: string | null;
          caption: string;
          draft_ids: string[];
          error: string | null;
          warning: string | null;
        }[];
      };
    }>("/quick-post/bulk", { body }),
  bulkQuickPostStatus: (batchId: string) =>
    request<{
      batch: {
        id: string;
        set_id: string;
        items: {
          index: number;
          upload_id: string;
          name: string;
          status: "queued" | "compressing" | "caption" | "ready" | "skipped_duplicate" | "failed";
          hd_job_id: string | null;
          hd_upload_id: string | null;
          caption_job_id: string | null;
          caption: string;
          draft_ids: string[];
          error: string | null;
          warning: string | null;
        }[];
      };
      drafts: ContentDraft[];
    }>(`/quick-post/bulk/${encodeURIComponent(batchId)}`),
  retryBulkItem: (batchId: string, index: number) =>
    request<{ batch: { id: string; set_id: string; items: unknown[] }; drafts: ContentDraft[] }>(
      `/quick-post/bulk/${encodeURIComponent(batchId)}/retry/${index}`,
      { method: "POST" },
    ),
  setDraftAccount: (id: string, account: string | null) => request<{ draft: ContentDraft }>(`/drafts/${id}/account`, { method: "PATCH", body: { account } }),
  storage: (wait = false) => request<{ items: StoragePlace[]; measured_at: string | null; measuring?: boolean }>(`/storage${wait ? "?wait=1" : ""}`),
  openStorage: (key: string) => request<{ opened: string }>("/storage/open", { body: { key } }),
  videoHd: (
    id: string,
    targetsOrOpts: HdTarget[] | { targets?: HdTarget[]; placements?: SocialPlacement[]; brand?: boolean; project_id?: string | null },
    mode: "auto" | "remux" | "reencode" = "auto",
  ) =>
    request<{ jobs: Job[] }>(`/videos/${encodeURIComponent(id)}/hd`, {
      body: Array.isArray(targetsOrOpts) ? { targets: targetsOrOpts, mode } : { ...targetsOrOpts, mode },
    }),
  tiktokHd: (id: string, mode: "auto" | "remux" | "reencode" = "auto") => request<{ job: Job }>(`/videos/${encodeURIComponent(id)}/tiktok-hd`, { body: { mode } }),
  setDraftVideo: (draftId: string, uploadId: string) => request<{ draft: ContentDraft }>(`/drafts/${draftId}/video`, { method: "PATCH", body: { upload_id: uploadId } }),

  integrations: () => request<{ gitea: GiteaSettings; telegram: TelegramSettings; web_search: WebSearchSettings; tts?: TtsSettings; assistant?: { enabled: boolean; tokens: string[] } }>("/settings/integrations"),
  saveTts: (body: { base_url?: string; api_key?: string; model?: string; voice?: string; speed?: number }) =>
    request<{ tts: TtsSettings }>("/settings/integrations/tts", { method: "PUT", body }),
  testTts: (body: { text?: string; voice?: string } = {}) =>
    request<{ ok: boolean; bytes?: number; duration_estimate_s?: number; content_type?: string; audio_base64?: string; error?: string }>("/settings/integrations/tts/test", { method: "POST", body }),
  ttsVoices: () => request<{ voices: { name: string; language: string; gender: string }[]; error?: string }>("/settings/integrations/tts/voices"),
  triggers: (agentId?: string) =>
    request<{ triggers: TriggerPublic[] }>(agentId ? `/triggers?agent_id=${encodeURIComponent(agentId)}` : "/triggers"),
  createTrigger: (body: { agent_id: string; kind: "webhook" | "rss" | "email"; name: string; enabled?: boolean; config?: Record<string, unknown> }) =>
    request<{ trigger: TriggerPublic }>("/triggers", { body }),
  updateTrigger: (id: string, body: { name?: string; enabled?: boolean; config?: Record<string, unknown> }) =>
    request<{ trigger: TriggerPublic }>(`/triggers/${encodeURIComponent(id)}`, { method: "PATCH", body }),
  deleteTrigger: (id: string) => request<{ ok: true }>(`/triggers/${encodeURIComponent(id)}`, { method: "DELETE" }),
  testTrigger: (id: string, payload?: string) =>
    request<{ job_id: string }>(`/triggers/${encodeURIComponent(id)}/test`, { method: "POST", body: { payload } }),
  mcpServers: () => request<{ servers: McpServerPublic[]; member_allowlist?: string[] }>("/mcp/servers"),
  saveMcpServer: (body: { id?: string; name: string; transport: "http" | "stdio"; url?: string; command?: string; args?: string[]; headers?: Record<string, string>; enabled?: boolean }) =>
    request<{ server: McpServerPublic }>("/mcp/servers", { body }),
  deleteMcpServer: (id: string) => request<{ ok: true }>(`/mcp/servers/${encodeURIComponent(id)}`, { method: "DELETE" }),
  testMcpServer: (id: string) => request<{ ok: boolean; tools: { name: string; description?: string }[]; error?: string }>(`/mcp/servers/${encodeURIComponent(id)}/test`, { method: "POST" }),
  // ---- Task 071: WhatsApp to the owner's own phone
  whatsapp: () => request<WhatsAppView>("/whatsapp"),
  saveWhatsApp: (body: { numbers?: string[]; auto?: { enabled?: boolean; targets?: HdTarget[] } }) =>
    request<{ settings: WhatsAppView["settings"] }>("/whatsapp/settings", { method: "PUT", body }),
  linkWhatsApp: (phone: string) => request<{ job: { id: string } }>("/whatsapp/link", { method: "POST", body: { phone, method: "code" } }),
  linkWhatsAppQr: () => request<{ job: { id: string } }>("/whatsapp/link", { method: "POST", body: { method: "qr" } }),
  checkWhatsApp: () => request<{ job: { id: string } }>("/whatsapp/check", { method: "POST" }),
  unlinkWhatsApp: () => request<{ job: { id: string } }>("/whatsapp/unlink", { method: "POST" }),
  sendToWhatsApp: (body: { job_id?: string; upload_ids?: string[]; label?: string }) => request<{ job: { id: string } }>("/whatsapp/send", { method: "POST", body }),
  whatsappJob: (id: string) => request<{ id: string; status: string; error: string | null; notes: string[] }>(`/whatsapp/jobs/${encodeURIComponent(id)}`),
  googleStatus: () =>
    request<{ google: { configured: boolean; connected: boolean; client_id: string; has_secret: boolean; email: string | null; connected_at: string | null; history_id: string | null } }>("/google"),
  saveGoogle: (body: { client_id: string; client_secret?: string }) =>
    request<{ google: { configured: boolean; connected: boolean; client_id: string; has_secret: boolean; email: string | null } }>("/google", { method: "PUT", body }),
  connectGoogle: () => request<{ url: string; state: string }>("/google/connect", { method: "POST" }),
  disconnectGoogle: () => request<{ ok: true }>("/google/disconnect", { method: "POST" }),
  publicHd: () =>
    request<{ public_hd: PublicHdSettings; stats: { today_count: number; active_count: number; storage_bytes: number; turnstile_configured: boolean; recent_logs: { id: number; ip_hash: string; size: number; created_at: number; result: string; detail: string | null }[] } }>("/settings/integrations/public-hd"),
  savePublicHd: (body: Partial<PublicHdSettings>) =>
    request<{ public_hd: PublicHdSettings; stats: { today_count: number; active_count: number; storage_bytes: number; turnstile_configured: boolean; recent_logs: { id: number; ip_hash: string; size: number; created_at: number; result: string; detail: string | null }[] } }>("/settings/integrations/public-hd", { method: "PUT", body }),
  clearPublicHd: () =>
    request<{ deleted_jobs: number; stats: { today_count: number; active_count: number; storage_bytes: number; turnstile_configured: boolean; recent_logs: { id: number; ip_hash: string; size: number; created_at: number; result: string; detail: string | null }[] } }>("/settings/integrations/public-hd/clear", { method: "POST" }),
  imageGen: () =>
    request<{ image_gen: ImageGenSettings; today_count: number; comfy_status: "ready" | "paused" | "not_installed" }>("/settings/integrations/image-gen"),
  saveImageGen: (body: Partial<ImageGenSettings>) =>
    request<{ image_gen: ImageGenSettings; today_count: number; comfy_status: "ready" | "paused" | "not_installed" }>("/settings/integrations/image-gen", { method: "PUT", body }),
  designRender: (body: { project_id?: string | null; template: DesignTemplateId; size: DesignSizeId; fields: Record<string, unknown>; photos?: string[] }) =>
    request<{ job: Job }>("/design/render", { body }),
  designGenerate: (body: { project_id?: string | null; prompt: string; size: ImageGenSizeId; count?: number; seed?: number; style_hint?: string }) =>
    request<{ job: Job }>("/design/generate", { body }),
  designSaveDraft: (body: { project_id: string; platform: Platform; kind: DraftKind; title: string; body: string; images: string[] }) =>
    request<{ draft: ContentDraft }>("/design/save-draft", { body }),
  saveWebSearch: (body: { provider: WebSearchProvider; searxng_url?: string; key_provider?: "tavily" | "brave"; api_key?: string }) =>
    request<{ web_search: WebSearchSettings }>("/settings/integrations/web-search", { method: "PUT", body }),
  testWebSearch: () =>
    request<{ ok: boolean; provider?: WebSearchProvider; results?: { title: string; url: string }[]; error?: string }>("/settings/integrations/web-search/test", { method: "POST" }),
  backups: () => request<{ backups: BackupInfo[]; dir: string }>("/backups"),
  backupNow: () => request<{ backup: BackupInfo }>("/backups", { method: "POST" }),
  saveTelegram: (body: { token?: string; chat_id?: string; enabled?: boolean }) =>
    request<{ telegram: TelegramSettings }>("/settings/integrations/telegram", { method: "PUT", body }),
  testTelegram: () => request<{ ok: boolean; error?: string }>("/settings/integrations/telegram/test", { method: "POST" }),
  saveGitea: (body: { url: string; token?: string }) =>
    request<{ gitea: GiteaSettings }>("/settings/integrations/gitea", { method: "PUT", body }),
  testGitea: () =>
    request<{ ok: boolean; login?: string | null; error?: string }>("/settings/integrations/gitea/test", { method: "POST" }),

  projects: () => request<{ projects: Project[] }>("/projects"),
  createProject: (body: Record<string, unknown>) => request<{ project: Project }>("/projects", { body }),
  updateProject: (id: string, body: Record<string, unknown>) =>
    request<{ project: Project }>(`/projects/${id}`, { method: "PATCH", body }),
  brief: (projectId: string) => request<{ brief: ProjectBrief | null; example: ProjectBriefInput; path: string }>(`/projects/${projectId}/brief`),
  saveBrief: (projectId: string, brief: ProjectBriefInput) =>
    request<{ brief: ProjectBrief }>(`/projects/${projectId}/brief`, { method: "PUT", body: brief }),
  features: (projectId: string) => request<{ features: FeatureNote[] }>(`/projects/${projectId}/features`),
  addFeature: (projectId: string, note: FeatureNoteInput) => request<{ feature: FeatureNote }>(`/projects/${projectId}/features`, { body: note }),

  drafts: (q: { status?: "pending" | "decided"; project_id?: string } = {}) => {
    const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][]);
    return request<{ drafts: ContentDraft[] }>(`/drafts${qs.size ? `?${qs}` : ""}`);
  },
  skillCatalog: (refresh = false) => request<{ skills: CatalogSkill[]; updated_at: string | null }>(`/skills/catalog${refresh ? "?refresh=1" : ""}`),
  installCatalogSkill: (source: string, path: string) => request<{ skill: Skill; warnings: string[] }>("/skills/catalog/install", { body: { source, path } }),
  instagramSettings: (projectId: string) => request<{ instagram: InstagramSettings }>(`/projects/${projectId}/instagram`),
  connectInstagram: (projectId: string) => request<{ instagram: InstagramSettings }>(`/projects/${projectId}/instagram/connect`, { method: "POST" }),
  setInstagramEnabled: (projectId: string, enabled: boolean) => request<{ instagram: InstagramSettings }>(`/projects/${projectId}/instagram`, { method: "PUT", body: { enabled } }),
  tiktokSettings: (projectId: string) => request<{ tiktok: TikTokSettings }>(`/projects/${projectId}/tiktok`),
  /** api_key: omit to keep, "" to remove. account_id: which connected TikTok account to post to. */
  saveTikTok: (projectId: string, body: { api_key?: string; account_id?: string | null }) => request<{ tiktok: TikTokSettings }>(`/projects/${projectId}/tiktok`, { method: "PUT", body }),
  /** Asks Zernio again for the connected accounts (and their health). */
  testTikTok: (projectId: string) => request<{ tiktok: TikTokSettings }>(`/projects/${projectId}/tiktok/test`, { method: "POST" }),
  threadsSettings: (projectId: string) => request<{ threads: ThreadsSettings }>(`/projects/${projectId}/threads`),
  saveThreads: (projectId: string, token: string) => request<{ threads: ThreadsSettings }>(`/projects/${projectId}/threads`, { method: "PUT", body: { token } }),
  facebookSettings: (projectId: string) => request<{ facebook: FacebookSettings }>(`/projects/${projectId}/facebook`),
  saveFacebookSettings: (projectId: string, body: { page_id: string; token?: string }) =>
    request<{ facebook: FacebookSettings }>(`/projects/${projectId}/facebook`, { method: "PUT", body }),
  testFacebookSettings: (projectId: string) => request<{ facebook: FacebookSettings }>(`/projects/${projectId}/facebook/test`, { method: "POST" }),
  publishSettings: (projectId: string) => request<{ publish: PublishSettings }>(`/projects/${projectId}/publish`),
  savePublishSettings: (projectId: string, body: { url: string; secret?: string }) =>
    request<{ publish: PublishSettings }>(`/projects/${projectId}/publish`, { method: "PUT", body }),
  testPublishSettings: (projectId: string) => request<{ publish: PublishSettings }>(`/projects/${projectId}/publish/test`, { method: "POST" }),
  /** Move or cancel (null) the time an approved draft goes out. */
  scheduleDraft: (id: string, publish_at: string | null) => request<{ draft: ContentDraft }>(`/drafts/${id}/schedule`, { body: { publish_at } }),
  swapDraftSchedule: (a: string, b: string) => request<{ a: ContentDraft; b: ContentDraft }>("/drafts/swap-schedule", { body: { a, b } }),
  publishDraft: (id: string) => request<{ draft: ContentDraft }>(`/drafts/${id}/publish`, { method: "POST" }),
  updatePublished: (id: string, body: { title?: string; body?: string; meta?: Partial<WebPost> }) => request<{ draft: ContentDraft }>(`/drafts/${id}/update-published`, { body }),
  takeDownPost: (id: string) => request<{ draft: ContentDraft }>(`/drafts/${id}/take-down`, { method: "POST" }),
  decideDraft: (id: string, decision: DraftDecision) => request<{ draft: ContentDraft }>(`/drafts/${id}/decide`, { body: decision }),

  chat: (body: { agent_id: string; text: string; thread_id?: string | null; project_id?: string | null; attachments?: string[] }) =>
    request<{ job: Job; thread_id: string }>("/chat", { body }),
  /** Upload a photo to send in chat (raw body, not JSON). */
  uploadImage: async (file: File): Promise<ChatAttachment> => {
    const res = await fetch(`/api/uploads?name=${encodeURIComponent(file.name)}`, { method: "POST", body: file, headers: { "content-type": file.type || guessType(file.name) }, credentials: "same-origin" });
    const data = (await res.json().catch(() => ({}))) as { upload?: ChatAttachment; error?: string };
    if (res.status === 401) onUnauthorized();
    if (!res.ok || !data.upload) throw new ApiError(res.status, data.error ?? res.statusText);
    return data.upload;
  },
  /** Videos and recordings go in 32 MB parts (Cloudflare refuses bodies over 100 MB); `onProgress` gets 0–1. */
  uploadVideo: async (file: File, onProgress?: (done: number) => void): Promise<ChatAttachment> => {
    const PART = 32 * 1024 * 1024;
    const key = crypto.randomUUID().replace(/-/g, "");
    let offset = 0;
    for (;;) {
      const part = file.slice(offset, offset + PART);
      const q = new URLSearchParams({ name: file.name, total: String(file.size), offset: String(offset) });
      // no type from the browser (.opus, .mkv on some systems): the hub works it out from the name
      const res = await fetch(`/api/uploads/parts/${key}?${q}`, { method: "PUT", body: part, headers: { "content-type": file.type || "application/octet-stream" }, credentials: "same-origin" });
      const data = (await res.json().catch(() => ({}))) as { received?: number; upload?: ChatAttachment; error?: string };
      if (res.status === 401) onUnauthorized();
      if (!res.ok) throw new ApiError(res.status, data.error ?? res.statusText);
      if (data.upload) return data.upload;
      offset = data.received ?? offset + part.size;
      onProgress?.(offset / file.size);
    }
  },
  uploadUrl: (id: string, download = false) => `/api/uploads/${encodeURIComponent(id)}${download ? "?download=1" : ""}`,
  chatThreads: (agentId: string) => request<{ threads: ChatThread[] }>(`/chat/threads?agent_id=${encodeURIComponent(agentId)}`),
  chatThread: (threadId: string) => request<{ messages: ChatMessage[] }>(`/chat/threads/${threadId}`),

  schedules: () => request<{ schedules: Schedule[] }>("/schedules"),
  createSchedule: (body: Record<string, unknown>) => request<{ schedule: Schedule }>("/schedules", { body }),
  updateSchedule: (id: string, body: Record<string, unknown>) =>
    request<{ schedule: Schedule }>(`/schedules/${id}`, { method: "PATCH", body }),
  deleteSchedule: (id: string) => request<{ ok: true }>(`/schedules/${id}`, { method: "DELETE" }),
  runScheduleNow: (id: string) => request<{ job_id: string }>(`/schedules/${id}/run-now`, { method: "POST" }),

  // Task 057: Kutipan (WhatsApp monthly shared-payment collection bot)
  kutipan: () =>
    request<{
      presets: { id: string; name: string; emoji: string }[];
      collections: KutipanCollectionItem[];
      deferred_messages: number;
      whatsapp: WhatsAppView["status"];
    }>("/kutipan"),
  kutipanGroups: () =>
    request<{ groups: { jid: string; subject: string; participants: { id: string; lid: string | null; phone: string | null; notify: string | null }[] }[] }>("/kutipan/groups"),
  createKutipan: (body: Record<string, unknown>) => request<{ collection: KutipanCollectionItem }>("/kutipan/collections", { body }),
  updateKutipan: (id: string, body: Record<string, unknown>) =>
    request<{ collection: KutipanCollectionItem }>(`/kutipan/collections/${encodeURIComponent(id)}`, { method: "PATCH", body }),
  deleteKutipan: (id: string) => request<{ ok: boolean }>(`/kutipan/collections/${encodeURIComponent(id)}`, { method: "DELETE" }),
  addKutipanMember: (colId: string, body: { name: string; phone?: string; lid?: string | null }) =>
    request<{ member: KutipanMemberItem }>(`/kutipan/collections/${encodeURIComponent(colId)}/members`, { body }),
  importKutipanMembers: (colId: string, members: { name: string; phone?: string; lid?: string | null }[]) =>
    request<{ members: KutipanMemberItem[] }>(`/kutipan/collections/${encodeURIComponent(colId)}/members/import`, { body: { members } }),
  removeKutipanMember: (colId: string, memberId: string) =>
    request<{ ok: boolean }>(`/kutipan/collections/${encodeURIComponent(colId)}/members/${encodeURIComponent(memberId)}`, { method: "DELETE" }),
  updateKutipanMember: (colId: string, memberId: string, body: { name?: string; phone?: string }) =>
    request<{ member: KutipanMemberItem }>(`/kutipan/collections/${encodeURIComponent(colId)}/members/${encodeURIComponent(memberId)}`, { method: "PATCH", body }),
  uploadKutipanQr: async (colId: string, file: File): Promise<{ upload_id: string }> => {
    const form = new FormData();
    form.append("file", file);
    const res = await fetch(`/api/kutipan/collections/${encodeURIComponent(colId)}/qr`, {
      method: "POST",
      body: form,
      credentials: "same-origin",
    });
    const data = (await res.json().catch(() => ({}))) as { upload_id?: string; error?: string };
    if (res.status === 401) onUnauthorized();
    if (!res.ok) throw new ApiError(res.status, data.error ?? res.statusText);
    return { upload_id: data.upload_id! };
  },
  decideKutipanPayment: (
    colId: string,
    paymentId: string,
    body: { status: "paid" | "rejected" | "waived"; months?: number; note?: string; link_member_id?: string },
  ) =>
    request<{ payment: KutipanPaymentItem }>(`/kutipan/collections/${encodeURIComponent(colId)}/payments/${encodeURIComponent(paymentId)}/decide`, { body }),
  sendKutipanIntro: (colId: string) =>
    request<{ ok: true; intro_sent_at: string; message_id: string | null }>(`/kutipan/collections/${encodeURIComponent(colId)}/intro`, { method: "POST" }),
  sendKutipanList: (colId: string) =>
    request<{ action: string; message_id?: string | null }>(`/kutipan/collections/${encodeURIComponent(colId)}/send-list`, { method: "POST" }),
  kutipanHistory: (colId: string) =>
    request<{ history: { id: string; period: string; due_date: string; payments: (KutipanPaymentItem & { member_name: string; extracted?: Record<string, unknown> | null })[] }[] }>(
      `/kutipan/collections/${encodeURIComponent(colId)}/history`,
    ),

  approvals: (status: "pending" | "all" = "pending") => request<{ approvals: Approval[] }>(`/approvals?status=${status}`),
  decideApproval: (id: string, decision: "approved" | "rejected") =>
    request<{ ok: true }>(`/approvals/${id}/decide`, { body: { decision } }),

  presets: () => request<{ presets: ProviderPreset[] }>("/providers/presets"),
  /** `read_only`: this room runs on HQ's AI (its providers are shown but cannot be changed here). */
  providers: () => request<{ providers: ProviderPublic[]; read_only?: boolean }>("/providers"),
  /** The provider's model list (from its /models); save = remember it on the provider. */
  providerModels: (id: string, save = false) => request<{ models: string[] }>(`/providers/${id}/models`, { body: { save } }),
  /** Before saving: is the endpoint reachable, how many models does it list? */
  checkProvider: (body: { kind: string; base_url: string | null; api_key: string | null; provider_id?: string }) =>
    request<{ check: { ok: boolean; models: number; error: string | null } }>("/providers/check", { body }),
  /** Test every model (9Router: only the upstreams you connected); keeps the ones that call tools. */
  scanProvider: (id: string) => request<{ results: ScanResult[]; working: string[] }>(`/providers/${id}/scan`, { method: "POST" }),
  /** One tiny request with one tool: does this model answer and call tools? */
  testModel: (id: string, model: string) => request<{ test: ModelTest }>(`/providers/${id}/test`, { body: { model } }),
  createProvider: (body: Record<string, unknown>) => request<{ provider: ProviderPublic }>("/providers", { body }),
  updateProvider: (id: string, body: Record<string, unknown>) =>
    request<{ provider: ProviderPublic }>(`/providers/${id}`, { method: "PATCH", body }),
  deleteProvider: (id: string) => request<{ ok: true }>(`/providers/${id}`, { method: "DELETE" }),
  systemHealth: (fresh = false) => request<SystemHealthView>(`/system/health${fresh ? "?fresh=1" : ""}`),
  services: () => request<ServicesListView>("/services"),
  updateServicesConfig: (body: { allow: string[]; urls: Record<string, string>; labels: Record<string, string> }) =>
    request<{ config: ServicesListView["config"] }>("/services/config", { method: "PUT", body }),
  serviceAction: (name: string, action: "start" | "stop" | "restart") =>
    request<{ ok: boolean; name: string; action: string; self_restart?: boolean; error?: string }>(`/services/${encodeURIComponent(name)}/${action}`, { method: "POST" }),
  serviceLogs: (name: string, stream: "out" | "err" = "out", lines = 200) =>
    request<{ name: string; stream: "out" | "err"; lines: string[] }>(`/services/${encodeURIComponent(name)}/logs?stream=${stream}&lines=${lines}`),
  offsiteBackup: () => request<OffsiteBackupView>("/backups/offsite"),
  saveOffsiteBackup: (body: Record<string, unknown>) => request<{ config: OffsiteBackupView["config"] }>("/backups/offsite", { method: "PUT", body }),
  testOffsiteBackup: () => request<{ ok: true; key: string }>("/backups/offsite/test", { method: "POST" }),
  runOffsiteBackup: () => request<{ status: NonNullable<OffsiteBackupView["last"]> }>("/backups/offsite/run", { method: "POST" }),
};

export interface OffsiteBackupView {
  backup_hour: number;
  config: {
    enabled: boolean;
    endpoint: string;
    bucket: string;
    region: string;
    access_key_id: string;
    has_secret: boolean;
    secret_hint: string | null;
    has_passphrase: boolean;
    include_media: boolean;
    include_env: boolean;
    max_upload_gb_per_night: number;
  };
  last: {
    ok: boolean;
    at: string;
    date: string | null;
    files_uploaded: number;
    bytes_uploaded: number;
    skipped_media: string[];
    deferred_cap: string[];
    pruned_dates: string[];
    verified_at: string | null;
    error: string | null;
    detail: string;
  } | null;
}

export interface ServicesListView {
  pm2_available: boolean;
  services: {
    name: string;
    pm_id: number;
    status: string;
    cpu: number;
    memory: number;
    restarts: number;
    uptime_ms: number;
    cwd: string;
    out_log: string | null;
    err_log: string | null;
  }[];
  config: {
    allow: string[];
    urls: Record<string, string>;
    labels: Record<string, string>;
  };
}

export interface SystemHealthView {
  generated_at: string;
  has_bad: boolean;
  items: { key: string; label: string; state: "ok" | "warn" | "bad" | "off"; detail: string; since: string | null }[];
}

/** Some browsers leave the type empty for .md / .docx: guess it from the name. */
function guessType(name: string): string {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  const map: Record<string, string> = {
    pdf: "application/pdf",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    md: "text/markdown",
    txt: "text/plain",
  };
  return map[ext] ?? "application/octet-stream";
}

/** GET /api/whatsapp (task 071): the bot link, the owner's numbers and recent sends. */
export interface WhatsAppView {
  status: { state: "unlinked" | "pairing" | "connecting" | "linked" | "logged_out"; me: string | null; code: string | null; code_at: string | null; qr: string | null; qr_at: string | null; error: string | null; updated_at: string | null };
  settings: { numbers: string[]; auto: { enabled: boolean; targets: HdTarget[] } };
  numbers: { number: string; masked: string }[];
  sent_last_24h: number;
  recent: { id: string; type: string; title: string; status: string; created_at: string; source_job_id: string | null; notes: string[] }[];
}

export interface KutipanMemberItem {
  id: string;
  collection_id: string;
  name: string;
  phone: string;
  masked_phone?: string;
  lid: string | null;
  active: boolean;
  paid_until: string | null;
  dm_opt_out?: boolean;
  dm_seen_at?: string | null;
}

export interface KutipanPendingReviewItem {
  id: string;
  member_id: string;
  sender_label: string;
  is_unknown_sender: boolean;
  amount_sen: number;
  created_at: string;
  ref_no: string | null;
  receipt_upload_id: string | null;
  note: string;
}

export interface KutipanPaymentItem {
  id: string;
  period_id: string;
  member_id: string;
  paid_by_member_id?: string | null;
  status: "paid" | "pending_review" | "rejected" | "waived";
  amount_sen: number;
  paid_at: string | null;
  ref_no: string | null;
  receipt_upload_id: string | null;
  receipt_hash: string | null;
  confidence: number | null;
  decided_by: "ai" | "admin";
  note: string | null;
}

export interface KutipanCollectionItem {
  id: string;
  name: string;
  group_jid: string;
  amount_sen: number;
  currency: string;
  due_day: number;
  payee_names: string[];
  payee_line: string;
  admins: string[];
  template: string;
  batch_minutes: number;
  options: Record<string, unknown>;
  enabled: boolean;
  paused: boolean;
  last_list_at?: string | null;
  list_due_at?: string | null;
  current_period: { id: string; period: string; due_date: string };
  members: KutipanMemberItem[];
  payments: KutipanPaymentItem[];
  pending_reviews?: KutipanPendingReviewItem[];
  paid_count: number;
  member_count: number;
  pending_review_count: number;
  preview_text: string;
}

export interface FlowHealthAgentItem {
  agent_id: string;
  slug: string;
  name: string;
  role: string;
  total: number;
  completed: number;
  stopped: {
    step_limit: number;
    token_limit: number;
    time_limit: number;
    stuck: number;
    cancelled: number;
    total: number;
  };
  failed: number;
  drafts: number;
  red_dot: boolean;
}

export interface FlowProblemRun {
  id: string;
  job_id: string;
  agent_id: string;
  agent_name: string;
  title: string;
  status: string;
  outcome: string | null;
  started_at: string;
  ended_at: string | null;
  tokens: number;
}

export interface CanaryGridCell {
  day: string;
  status: "pass" | "fail" | "skipped" | null;
  reason: string | null;
  run_id: string | null;
  duration_ms: number;
  tokens: number;
}

export interface CanaryGridItem {
  id: string;
  short_id: string;
  label: string;
  latest: {
    id: string;
    status: "pass" | "fail" | "skipped";
    reason: string;
    run_id: string | null;
    duration_ms: number;
    tokens: number;
    created_at: string;
  } | null;
  cells: CanaryGridCell[];
}

export interface FlowHealthView {
  days: number;
  agents: FlowHealthAgentItem[];
  problem_runs: FlowProblemRun[];
  canaries: {
    enabled: boolean;
    running: boolean;
    next_run_at: string | null;
    days: string[];
    items: CanaryGridItem[];
  };
}

// ---------------------------------------------------------------- photobooth (hub: apps/hub/src/booth.ts)

export interface BoothStatus {
  app?: { version?: string; model?: string | null };
  battery?: { level: number; charging: boolean } | null;
  /** "session" while a guest is taking photos. */
  screen?: "idle" | "session";
  camera?: { source: string; ready: boolean };
  printer?: { type: string; label?: string; health?: "ok" | "busy" | "warning" | "error" | "unknown" | null; message?: string | null; markers?: string[]; checkedAt?: string | null };
  media?: { capacity: number; used: number; remaining: number | null };
  event?: { id: string; name: string; sessionCount: number; printCount: number };
  lastSessionAt?: string | null;
  pendingPhotos?: number;
}

export interface BoothSummary {
  id: string;
  name: string;
  online: boolean;
  last_seen_at: string | null;
  created_at: string;
  status: BoothStatus | null;
  active_event: { id: string; name: string } | null;
  last_photo: { upload_id: string; taken_at: string } | null;
  /** Unhandled errors and reports. Missing while the hub runs older code. */
  open_logs?: number;
}

export interface BoothAsset {
  id: string;
  name: string;
  upload_id: string;
  /** Value for `BoothEventStyle.backgroundImage` / `printOverlay`. */
  ref: string;
  created_at: string;
}

export interface BoothLog {
  id: string;
  level: "error" | "warn" | "report";
  area: string;
  message: string;
  detail: string;
  count: number;
  app_version: string;
  model: string;
  first_at: string;
  last_at: string;
  resolved_at: string | null;
}

export interface BoothEvent {
  id: string;
  name: string;
  title: string;
  subtitle: string;
  primaryColor: string;
  textColor: string;
  templateId: string;
  copies: number;
  countdownSeconds: number;
  maxRetakes: number;
  /** Photos taken on top of the layout's; the guest picks the best (max `BoothCatalog.maxExtraShots`). */
  extraShots?: number;
  printEnabled: boolean;
  welcomeText: string;
  sessionCount: number;
  printCount: number;
  themeId: string;
  language: "ms" | "en";
  soundEnabled: boolean;
  guestFilters: boolean;
  defaultFilter: string;
  /** Date text on the print; "" = the day of the photo. Missing on tablets with an older app (as are the fields below). */
  eventDate?: string;
  showDate?: boolean;
  hashtag?: string;
  /** Extra themes guests may choose for their print (max `BoothCatalog.maxGuestThemes`). */
  guestThemeIds?: string[];
  /** Extra print layouts guests may choose before the first photo (max `BoothCatalog.maxGuestTemplates`). */
  guestTemplateIds?: string[];
  style?: BoothEventStyle;
  [key: string]: unknown;
}

/** The operator's touches on top of the theme; a missing key = "as the theme says", so delete a key to reset it. */
export interface BoothEventStyle {
  titleFont?: string;
  titleLayout?: string;
  /** 0.7 to 1.4 */
  titleSize?: number;
  titleColor?: string;
  titleEffect?: string;
  accent?: string;
  ornament?: string;
  /** 0 to 2 */
  ornamentStrength?: number;
  /** `BoothAsset.ref` of a picture uploaded here, or a path of a file picked on the tablet itself. */
  backgroundImage?: string;
  printOverlay?: string;
}

/** The tablet's AppSettings JSON (photobooth `lib/core/models/settings.dart`). Unknown keys pass through. */
export interface BoothSettings {
  events: BoothEvent[];
  activeEventId: string;
  camera: { source: "device" | "mock"; useFrontCamera: boolean; mirrorPreview: boolean; mirrorOutput: boolean; highResolution: boolean; [key: string]: unknown };
  printer: { type: "none" | "ipp" | "system"; host: string; port: number; path: string; media: string; mediaCapacity: number; mediaUsed: number; [key: string]: unknown };
  adminPin: string;
  orientation: "landscape" | "portrait";
  kioskLock: boolean;
  resultSeconds: number;
  themeCatalogUrl: string;
  favoriteThemes?: string[];
  [key: string]: unknown;
}

export interface BoothCatalog {
  themes: { id: string; name: string; category: string; palette: { background: string; text: string; accent: string } }[];
  /** w, h and slots ([x, y, w, h, rotation]) are in millimetres; missing on older tablet apps. */
  templates: { id: string; name: string; shots: number; w?: number; h?: number; slots?: [number, number, number, number, number][] }[];
  /** Choices for `BoothEventStyle`; missing until the tablet runs an app that has them. */
  fonts?: { id: string; name: string; group: string }[];
  titleLayouts?: { id: string; name: string }[];
  titleEffects?: { id: string; name: string }[];
  ornaments?: { id: string; name: string }[];
  maxGuestThemes?: number;
  maxGuestTemplates?: number;
  maxExtraShots?: number;
  /** What the tablet app can do; missing on older apps. */
  features?: ("assets" | "reprint" | "save_look")[];
  filters?: { id: string; name: string }[];
}

export type BoothActionType = "restart_camera" | "test_print" | "check_printer" | "sync_themes" | "reset_media" | "reprint" | "save_look";

export interface BoothAction {
  id: string;
  type: BoothActionType;
  state: "queued" | "sent" | "done" | "failed" | "timeout";
  result: string | null;
  created_at: string;
  done_at: string | null;
}

export interface BoothDetail extends BoothSummary {
  settings: BoothSettings | null;
  rev: number;
  catalog: BoothCatalog;
  actions: BoothAction[];
}

/** How guests get their photo (hub: apps/hub/src/boothShare.ts). */
export interface BoothDelivery {
  web: boolean;
  whatsapp: boolean;
  /** The booth bot's number (digits), "" until linked. */
  number: string;
  state: "off" | "connecting" | "pairing" | "linked" | "logged_out";
  /** WhatsApp's login QR text while `state` is "pairing". */
  qr: string;
  error: string;
  base_url: string;
  days: number;
}

export interface BoothPhoto {
  id: string;
  booth_id: string;
  event_id: string;
  session_id: string;
  upload_id: string;
  /** Full print for sharing with the guest; null until the tablet has sent it. */
  full_upload_id: string | null;
  /** Code shown to the guest on the booth (e.g. K7MQ2X); "" for older photos. */
  share_code: string;
  taken_at: string;
}
