<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";
import {
  Clapperboard,
  Film,
  Images,
  Scissors,
  LayoutGrid,
  MonitorUp,
  Palette,
  Bot,
  Building2,
  CalendarClock,
  Ellipsis,
  FilePenLine,
  FolderGit2,
  History,
  Inbox,
  LogOut,
  MessagesSquare,
  Moon,
  Pause,
  Play,
  Plus,
  Send,
  Server,
  Settings2,
  Sparkles,
  Sun,
  X,
  BookOpen,
  Cpu,
  HeartPulse,
  Layers,
  Users,
  DoorOpen,
  GraduationCap,
  Wallet,
  Aperture,
} from "lucide-vue-next";
import BrandMark from "./BrandMark.vue";
import RoomSwitcher from "../RoomSwitcher.vue";
import WorkQueue from "./WorkQueue.vue";
import { api, type Room } from "../../api/http.ts";
import { resetAuthCheck } from "../../router.ts";
import { useOffice } from "../../stores/office.ts";
import { isOwner, me } from "../../me.ts";
import { fmtUsd } from "../../format.ts";

const office = useOffice();
const route = useRoute();
const router = useRouter();

const rooms = ref<Room[]>([]);
const healthBad = ref(false);
let healthTimer: ReturnType<typeof setInterval> | null = null;

async function pollHealth() {
  if (!isOwner.value) return;
  try {
    const res = await api.systemHealth(false);
    healthBad.value = res.has_bad;
  } catch {
    /* ignore */
  }
}

onMounted(async () => {
  rooms.value = (await api.rooms().catch(() => ({ rooms: [] as Room[] }))).rooms;
  void pollHealth();
  healthTimer = setInterval(() => void pollHealth(), 60_000);
});

onBeforeUnmount(() => {
  if (healthTimer) clearInterval(healthTimer);
});
const currentRoom = computed(() => rooms.value.find((r) => r.id === me.value?.workspace_id));
const sidebarRoomName = computed(() => (!currentRoom.value || currentRoom.value.kind === "hq") ? "MyOfis HQ" : currentRoom.value.name);

function readInitialTheme(): boolean {
  try {
    const saved = localStorage.getItem("ao:theme");
    if (saved === "dark") return true;
    if (saved === "light") return false;
  } catch {
    // private mode: ignore
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

const isDark = ref(readInitialTheme());

function toggleTheme() {
  isDark.value = !isDark.value;
  const newTheme = isDark.value ? "dark" : "light";
  document.documentElement.dataset.theme = newTheme;
  try {
    localStorage.setItem("ao:theme", newTheme);
  } catch {
    // ignore
  }
}

const pending = computed(() => Object.keys(office.state.pending_approvals).length);
const drafts = computed(() => Object.keys(office.state.pending_drafts ?? {}).length);
const skills = computed(() => Object.keys(office.state.pending_skills ?? {}).length);
const badgeOf = (item: { badge?: "approvals" | "drafts" | "skills" }) =>
  item.badge === "approvals" ? pending.value : item.badge === "drafts" ? drafts.value : item.badge === "skills" ? skills.value : 0;
const runners = computed(() => Object.values(office.state.runners));
const runnersOnline = computed(() => runners.value.filter((r) => r.online).length);
const confirmPause = ref(false);
const moreOpen = ref(false);
watch(() => route.fullPath, () => (moreOpen.value = false));

interface NavItem {
  to: string;
  label: string;
  icon: typeof Bot;
  exact?: boolean;
  badge?: "approvals" | "drafts" | "skills";
  /** Hidden for members (the owner's machinery). */
  owner?: boolean;
}
const allGroups: { sign: string; items: NavItem[] }[] = [
  {
    sign: "Office",
    items: [
      { to: "/", label: "Office", icon: Building2, exact: true },
      { to: "/chat", label: "Chat", icon: MessagesSquare },
      { to: "/replay", label: "Replay", icon: History },
      { to: "/approvals", label: "Approvals", icon: Inbox, badge: "approvals" },
    ],
  },
  {
    sign: "Team",
    items: [
      { to: "/agents", label: "Agents", icon: Bot },
      { to: "/schedules", label: "Schedules", icon: CalendarClock },
      { to: "/skills", label: "Skills", icon: Sparkles, badge: "skills" },
    ],
  },
  { sign: "Work", items: [{ to: "/post", label: "Quick Post", icon: Send }, { to: "/drafts", label: "Drafts", icon: FilePenLine, badge: "drafts" }, { to: "/kutipan", label: "Kutipan", icon: Wallet }, { to: "/booth", label: "Photobooth", icon: Aperture, owner: true }, { to: "/planner", label: "Grid Planner", icon: LayoutGrid }, { to: "/design", label: "Design Studio", icon: Palette }, { to: "/studio", label: "Video Studio", icon: Clapperboard }, { to: "/explainer", label: "Video Infografik", icon: Film }, { to: "/photos", label: "Pilih Gambar", icon: Images }, { to: "/learn", label: "Belajar", icon: GraduationCap, owner: true }, { to: "/clip-factory", label: "Clip Factory", icon: Scissors }, { to: "/video-hd", label: "Video HD", icon: MonitorUp }, { to: "/projects", label: "Projects", icon: FolderGit2 }] },
  {
    sign: "System",
    items: [
      { to: "/runners", label: "Runners", icon: Server, owner: true },
      { to: "/rooms", label: "Rooms", icon: DoorOpen, owner: true },
      { to: "/members", label: "Members", icon: Users, owner: true },
      { to: "/settings", label: "Settings", icon: Settings2 },
      { to: "/system", label: "System", icon: Cpu, owner: true },
      { to: "/health", label: "Health", icon: HeartPulse, owner: true },
      { to: "/services", label: "Services", icon: Layers, owner: true },
      { to: "/manual", label: "Manual", icon: BookOpen },
    ],
  },
];
const allMore: NavItem[] = [
  { to: "/agents", label: "Agents", icon: Bot },
  { to: "/chat", label: "Chat", icon: MessagesSquare },
  { to: "/replay", label: "Replay", icon: History },
  { to: "/skills", label: "Skills", icon: Sparkles, badge: "skills" },
  { to: "/drafts", label: "Drafts", icon: FilePenLine, badge: "drafts" },
  { to: "/kutipan", label: "Kutipan", icon: Wallet },
  { to: "/booth", label: "Photobooth", icon: Aperture, owner: true },
  { to: "/planner", label: "Grid Planner", icon: LayoutGrid },
  { to: "/design", label: "Design Studio", icon: Palette },
  { to: "/studio", label: "Video Studio", icon: Clapperboard },
  { to: "/explainer", label: "Video Infografik", icon: Film }, { to: "/photos", label: "Pilih Gambar", icon: Images }, { to: "/learn", label: "Belajar", icon: GraduationCap, owner: true },
  { to: "/clip-factory", label: "Clip Factory", icon: Scissors },
  { to: "/video-hd", label: "Video HD", icon: MonitorUp },
  { to: "/schedules", label: "Schedules", icon: CalendarClock },
  { to: "/projects", label: "Projects", icon: FolderGit2 },
  { to: "/runners", label: "Runners", icon: Server, owner: true },
  { to: "/rooms", label: "Rooms", icon: DoorOpen, owner: true },
  { to: "/members", label: "Members", icon: Users, owner: true },
  { to: "/settings", label: "Settings", icon: Settings2 },
  { to: "/system", label: "System", icon: Cpu, owner: true },
  { to: "/health", label: "Health", icon: HeartPulse, owner: true },
  { to: "/services", label: "Services", icon: Layers, owner: true },
  { to: "/manual", label: "Manual", icon: BookOpen },
];
const groups = computed(() => allGroups.map((g) => ({ ...g, items: g.items.filter((i) => isOwner.value || !i.owner) })));
const moreItems = computed(() => allMore.filter((i) => isOwner.value || !i.owner));

const isActive = (to: string, exact = false) =>
  exact ? route.path === to || route.path.startsWith("/runs") || route.path.startsWith("/jobs/") && route.path !== "/jobs/new" : route.path.startsWith(to);

async function togglePause() {
  if (!office.state.paused && !confirmPause.value) {
    confirmPause.value = true; // second click confirms (no browser dialogs)
    setTimeout(() => (confirmPause.value = false), 4000);
    return;
  }
  confirmPause.value = false;
  await api.setPaused(!office.state.paused);
}

async function logout() {
  await api.logout();
  resetAuthCheck();
  await router.push({ name: "login" });
}
</script>

<template>
  <div class="min-h-dvh lg:grid lg:grid-cols-[240px_minmax(0,1fr)]">
    <!-- Desktop sidebar -->
    <aside class="sticky top-0 hidden h-dvh flex-col border-r border-line bg-surface/95 backdrop-blur-md lg:flex">
      <div class="shrink-0 flex items-center justify-between px-5 pt-5 pb-4">
        <RouterLink to="/" class="flex items-center gap-2.5">
          <BrandMark />
          <div class="leading-tight">
            <span class="text-[15px] font-semibold tracking-tight">Agent Office</span>
            <div class="sign text-[9px] truncate max-w-28">{{ sidebarRoomName }}</div>
          </div>
        </RouterLink>
        <button
          class="btn btn-ghost btn-sm size-8 p-0 text-muted hover:text-fg"
          :aria-label="isDark ? 'Switch to light mode' : 'Switch to dark mode'"
          :title="isDark ? 'Switch to light mode' : 'Switch to dark mode'"
          @click="toggleTheme"
        >
          <component :is="isDark ? Sun : Moon" :size="15" />
        </button>
      </div>
      <div class="shrink-0 px-3 pb-2"><RoomSwitcher /></div>

      <nav class="min-h-0 flex-1 space-y-5 overflow-y-auto px-3 py-2" aria-label="Main">
        <div v-for="g in groups" :key="g.sign">
          <div class="sign mb-1.5 px-2 text-[10px] tracking-wider">{{ g.sign }}</div>
          <RouterLink
            v-for="item in g.items"
            :key="item.to"
            :to="item.to"
            class="group flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-muted transition-all duration-150 hover:bg-surface-2 hover:text-fg"
            :class="isActive(item.to, item.exact) && 'bg-accent/10! text-accent! shadow-sm'"
          >
            <component :is="item.icon" :size="16" :stroke-width="1.8" :class="isActive(item.to, item.exact) ? 'text-accent' : 'text-faint group-hover:text-muted'" />
            <span class="flex-1">{{ item.label }}</span>
            <span v-if="badgeOf(item)" class="rounded-full bg-signal px-1.5 font-mono text-[10px] leading-4 font-bold text-white shadow-sm">{{ badgeOf(item) }}</span>
          </RouterLink>
        </div>
      </nav>

      <div class="shrink-0 space-y-3 border-t border-line p-4">
        <RouterLink to="/jobs/new" class="btn btn-primary w-full shadow-sm"><Plus :size="16" /> New job</RouterLink>
        <dl class="grid grid-cols-2 gap-2 text-xs">
          <div class="rounded-xl border border-line bg-surface-2/60 px-2.5 py-2">
            <dt class="sign text-[9px]">Today</dt>
            <dd class="mt-0.5 font-mono text-sm font-semibold tabular-nums text-fg">{{ fmtUsd(office.costToday) }}</dd>
          </div>
          <RouterLink v-if="isOwner" to="/runners" class="rounded-xl border border-line bg-surface-2/60 px-2.5 py-2 hover:bg-surface-2 transition-colors">
            <dt class="sign text-[9px]">Runners</dt>
            <dd class="mt-0.5 flex items-center gap-1.5 font-mono text-sm font-semibold tabular-nums text-fg">
              <span class="size-2 rounded-full" :class="runnersOnline ? 'bg-accent shadow-[0_0_8px_rgba(16,185,129,0.5)]' : 'bg-danger'" />{{ runnersOnline }}/{{ runners.length }}
            </dd>
          </RouterLink>
        </dl>
        <WorkQueue />
        <p v-if="!isOwner" class="truncate text-xs text-muted" :title="me?.email">Signed in as {{ me?.name || me?.email }} (member)</p>
        <button v-if="isOwner" class="btn w-full" :class="office.state.paused ? 'btn-primary' : confirmPause ? 'btn-signal' : 'btn-danger'" @click="togglePause">
          <component :is="office.state.paused ? Play : Pause" :size="14" />
          {{ office.state.paused ? "Resume all agents" : confirmPause ? "Click again to pause" : "Pause all agents" }}
        </button>
        <div class="flex items-center justify-between text-xs pt-1">
          <RouterLink v-if="isOwner" to="/health" class="inline-flex items-center gap-1.5 font-medium hover:underline" :class="healthBad ? 'text-danger' : office.connected ? 'text-accent' : 'text-signal'" :title="healthBad ? 'Health issue detected — click to view' : 'System health'">
            <span class="size-2 rounded-full" :class="healthBad ? 'animate-pulse bg-danger shadow-[0_0_8px_rgba(239,68,68,0.6)]' : office.connected ? 'bg-accent shadow-[0_0_8px_rgba(16,185,129,0.6)]' : 'animate-pulse bg-signal'" />
            {{ office.connected ? "Live System" : "Reconnecting…" }}
          </RouterLink>
          <span v-else class="inline-flex items-center gap-1.5 font-medium" :class="office.connected ? 'text-accent' : 'text-signal'">
            <span class="size-2 rounded-full" :class="office.connected ? 'bg-accent shadow-[0_0_8px_rgba(16,185,129,0.6)]' : 'animate-pulse bg-signal'" />
            {{ office.connected ? "Live System" : "Reconnecting…" }}
          </span>
          <button class="inline-flex items-center gap-1 text-faint hover:text-fg transition-colors" @click="logout"><LogOut :size="13" /> Log out</button>
        </div>
      </div>
    </aside>

    <!-- Phone top bar -->
    <header
      class="sticky top-[env(safe-area-inset-top,0px)] z-20 flex items-center gap-2.5 border-b border-line bg-surface/95 px-4 py-2.5 backdrop-blur-md lg:hidden"
    >
      <RouterLink to="/" class="flex items-center gap-2"><BrandMark :size="24" /><span class="font-semibold tracking-tight text-sm max-sm:hidden">Agent Office</span></RouterLink>
      <RoomSwitcher compact />
      <button
        class="btn btn-ghost btn-sm size-8 p-0 text-muted hover:text-fg ml-auto"
        :aria-label="isDark ? 'Switch to light mode' : 'Switch to dark mode'"
        :title="isDark ? 'Switch to light mode' : 'Switch to dark mode'"
        @click="toggleTheme"
      >
        <component :is="isDark ? Sun : Moon" :size="15" />
      </button>
      <span class="inline-flex items-center gap-1 text-xs" :class="office.connected ? 'text-accent' : 'text-signal'">
        <span class="size-1.5 rounded-full" :class="office.connected ? 'bg-accent' : 'animate-pulse bg-signal'" />
      </span>
      <span class="font-mono text-xs text-muted tabular-nums">{{ fmtUsd(office.costToday) }}</span>
      <button
        v-if="isOwner"
        class="btn btn-sm"
        :class="office.state.paused ? 'btn-primary' : confirmPause ? 'btn-signal' : 'btn-danger'"
        :aria-label="office.state.paused ? 'Resume all agents' : 'Pause all agents'"
        @click="togglePause"
      >
        <component :is="office.state.paused ? Play : Pause" :size="13" />{{ confirmPause ? "Sure?" : "" }}
      </button>
    </header>
    <main class="min-w-0 pb-24 lg:pb-0">
      <div v-if="office.state.paused" class="border-b border-signal/30 bg-signal-soft px-4 py-2 text-center text-sm text-signal lg:px-8">
        All agents are paused. New jobs wait in the queue until you resume.
      </div>
      <div class="mx-auto w-full max-w-7xl px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
        <slot />
      </div>
    </main>

    <!-- Phone tab bar -->
    <nav
      class="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom,0px)] backdrop-blur lg:hidden"
      aria-label="Main"
    >
      <RouterLink to="/" class="flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium" :class="isActive('/', true) ? 'text-accent' : 'text-muted'">
        <Building2 :size="20" :stroke-width="1.8" />Office
      </RouterLink>
      <RouterLink to="/approvals" class="relative flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium" :class="isActive('/approvals') ? 'text-accent' : 'text-muted'">
        <Inbox :size="20" :stroke-width="1.8" />Approvals
        <span v-if="pending" class="absolute top-1 left-1/2 ml-2 rounded-full bg-signal px-1.5 font-mono text-[10px] leading-4 text-white">{{ pending }}</span>
      </RouterLink>
      <RouterLink to="/jobs/new" class="flex flex-col items-center justify-center" aria-label="New job">
        <span class="flex size-10 items-center justify-center rounded-full bg-accent text-accent-ink shadow-card"><Plus :size="22" /></span>
      </RouterLink>
      <RouterLink to="/post" class="flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium" :class="isActive('/post') ? 'text-accent' : 'text-muted'">
        <Send :size="20" :stroke-width="1.8" />Post
      </RouterLink>
      <button class="relative flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium text-muted" @click="moreOpen = true">
        <Ellipsis :size="20" :stroke-width="1.8" />More
        <span v-if="drafts + skills" class="absolute top-1 left-1/2 ml-2 rounded-full bg-signal px-1.5 font-mono text-[10px] leading-4 text-white">{{ drafts + skills }}</span>
      </button>
    </nav>

    <!-- Phone "More" sheet -->
    <div v-if="moreOpen" class="fixed inset-0 z-40 lg:hidden" @click.self="moreOpen = false">
      <div class="absolute inset-0 bg-black/30" @click="moreOpen = false" />
      <div class="absolute inset-x-0 bottom-0 rounded-t-2xl border-t border-line bg-surface p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))]">
        <div class="mb-3 flex items-center">
          <span class="sign">More</span>
          <button class="btn btn-ghost btn-sm ml-auto" aria-label="Close" title="Close" @click="moreOpen = false"><X :size="16" /></button>
        </div>
        <div class="grid grid-cols-2 gap-2">
          <RouterLink v-for="m in moreItems" :key="m.to" :to="m.to" class="flex items-center gap-2 rounded-lg border border-line px-3 py-3 text-sm font-medium">
            <component :is="m.icon" :size="18" class="text-accent" /><span class="flex-1">{{ m.label }}</span>
            <span v-if="badgeOf(m)" class="rounded-full bg-signal px-1.5 font-mono text-[11px] leading-4.5 text-white">{{ badgeOf(m) }}</span>
          </RouterLink>
        </div>
        <button class="btn btn-ghost mt-3 w-full text-muted" @click="logout"><LogOut :size="15" /> Log out</button>
      </div>
    </div>
  </div>
</template>
