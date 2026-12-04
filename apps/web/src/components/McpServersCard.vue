<script setup lang="ts">
import { onMounted, reactive, ref } from "vue";
import { LoaderCircle, Plug, Plus, Trash2 } from "lucide-vue-next";
import type { McpServerPublic } from "@agent-office/shared";
import { api } from "../api/http.ts";

const servers = ref<McpServerPublic[]>([]);
const busy = ref(false);
const error = ref("");
const testingId = ref<string | null>(null);
const testResults = reactive<Record<string, { ok: boolean; tools: { name: string; description?: string }[]; error?: string }>>({});

const form = reactive({
  name: "",
  transport: "http" as "http" | "stdio",
  url: "",
  command: "",
  argsText: "",
  authHeader: "",
});

async function load() {
  try {
    servers.value = (await api.mcpServers()).servers;
  } catch (e) {
    error.value = (e as Error).message;
  }
}

async function addServer() {
  if (!form.name.trim()) return;
  busy.value = true;
  error.value = "";
  try {
    await api.saveMcpServer({
      name: form.name.trim(),
      transport: form.transport,
      ...(form.transport === "http" ? { url: form.url.trim() } : { command: form.command.trim(), args: form.argsText.split(/\s+/).filter(Boolean) }),
      ...(form.authHeader.trim() ? { headers: { Authorization: form.authHeader.trim() } } : {}),
      enabled: true,
    });
    form.name = "";
    form.url = "";
    form.command = "";
    form.argsText = "";
    form.authHeader = "";
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

async function toggleEnabled(s: McpServerPublic) {
  error.value = "";
  try {
    await api.saveMcpServer({
      id: s.id,
      name: s.name,
      transport: s.transport,
      url: s.url,
      command: s.command,
      args: s.args,
      enabled: !s.enabled,
    });
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  }
}

async function testServer(id: string) {
  testingId.value = id;
  error.value = "";
  try {
    testResults[id] = await api.testMcpServer(id);
  } catch (e) {
    testResults[id] = { ok: false, tools: [], error: (e as Error).message };
  } finally {
    testingId.value = null;
  }
}

async function removeServer(id: string) {
  error.value = "";
  try {
    await api.deleteMcpServer(id);
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  }
}

onMounted(() => void load());
</script>

<template>
  <section class="card space-y-4 p-5">
    <div class="flex items-center gap-2.5">
      <span class="flex size-9 items-center justify-center rounded-lg bg-accent-soft text-accent"><Plug :size="18" /></span>
      <div>
        <h2 class="font-semibold">MCP servers</h2>
        <p class="text-xs text-muted">Sambungkan alat luar (Google Calendar, Sheets, Notion…) melalui Streamable HTTP atau stdio (bilik pemilik sahaja).</p>
      </div>
    </div>

    <div v-if="error" class="rounded-md bg-danger-soft px-3 py-2 text-xs text-danger">{{ error }}</div>

    <ul v-if="servers.length" class="space-y-2.5">
      <li v-for="s in servers" :key="s.id" class="rounded-xl border border-line bg-surface-2/30 p-3 space-y-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <span class="text-sm font-semibold text-fg">{{ s.name }}</span>
              <span class="chip chip-sm font-mono text-[10px]">{{ s.transport }}</span>
              <span class="chip chip-sm text-[10px]" :class="s.enabled ? 'bg-accent-soft text-accent' : 'text-muted'">
                {{ s.enabled ? "Aktif" : "Dimatikan" }}
              </span>
            </div>
            <div class="text-xs text-muted font-mono truncate">{{ s.url || s.command }}</div>
          </div>
          <div class="flex items-center gap-1.5">
            <button type="button" class="btn btn-sm min-h-8 text-xs" :disabled="testingId === s.id" @click="testServer(s.id)">
              <LoaderCircle v-if="testingId === s.id" :size="12" class="animate-spin" />
              Test
            </button>
            <button type="button" class="btn btn-sm min-h-8 text-xs" @click="toggleEnabled(s)">
              {{ s.enabled ? "Matikan" : "Aktifkan" }}
            </button>
            <button type="button" class="btn btn-sm min-h-8 text-danger" aria-label="Buang" @click="removeServer(s.id)">
              <Trash2 :size="13" />
            </button>
          </div>
        </div>
        <div v-if="testResults[s.id]" class="rounded-lg border border-line bg-surface p-2 text-xs">
          <div v-if="!testResults[s.id]!.ok" class="text-danger">{{ testResults[s.id]!.error }}</div>
          <div v-else class="space-y-1">
            <div class="font-semibold text-accent">{{ testResults[s.id]!.tools.length }} alat ditemui</div>
            <div v-if="testResults[s.id]!.tools.length" class="flex flex-wrap gap-1">
              <span v-for="t in testResults[s.id]!.tools.slice(0, 12)" :key="t.name" class="chip chip-sm font-mono text-[10px]">{{ t.name }}</span>
            </div>
          </div>
        </div>
      </li>
    </ul>

    <form class="rounded-xl border border-line bg-surface-2/20 p-3.5 space-y-3" @submit.prevent="addServer">
      <div class="text-xs font-semibold text-fg">Tambah MCP server</div>
      <div class="grid gap-2.5 sm:grid-cols-2">
        <input v-model="form.name" class="input h-9 text-xs" placeholder="Nama (cth. Notion)" required />
        <select v-model="form.transport" class="input h-9 text-xs">
          <option value="http">HTTP (Streamable HTTP)</option>
          <option value="stdio">stdio (PC runner · pemilik sahaja)</option>
        </select>
      </div>
      <input
        v-if="form.transport === 'http'"
        v-model="form.url"
        type="url"
        class="input h-9 text-xs font-mono"
        placeholder="https://mcp.notion.com/mcp"
        required
      />
      <div v-else class="grid gap-2 sm:grid-cols-2">
        <input v-model="form.command" class="input h-9 text-xs font-mono" placeholder="npx" required />
        <input v-model="form.argsText" class="input h-9 text-xs font-mono" placeholder="-y @cocal/google-calendar-mcp" />
      </div>
      <input
        v-if="form.transport === 'http'"
        v-model="form.authHeader"
        type="password"
        autocomplete="off"
        class="input h-9 text-xs font-mono"
        placeholder="Header Authorization (pilihan, cth. Bearer ntn_...)"
      />
      <button class="btn btn-primary btn-sm min-h-9 gap-1.5" :disabled="busy">
        <Plus :size="13" /> Tambah MCP
      </button>
    </form>
  </section>
</template>
