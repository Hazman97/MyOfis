// Seeds a PREVIEW hub (port 8811, never the real one) with two sample photobooth tablets, so the
// /booth page can be screenshotted with realistic data. Talks to the hub API only; reads the owner token
// from .env and never prints it.
//   bun apps/web/scripts/seed-booth-preview.ts .env <photobooth>/assets/themes/themes.json [folder with p0.jpg, p1.jpg]
// Without the JPEG folder no thumbnails are added. Booth status goes "offline" 60 s after seeding: run it
// again just before taking screenshots.
import { readFileSync } from "node:fs";
const [envPath, themesPath, printsDir] = process.argv.slice(2);
if (!envPath || !themesPath) throw new Error("usage: seed-booth-preview.ts <.env> <themes.json> [jpeg dir]");
const token = readFileSync(envPath, "utf8").match(/^LOCAL_AUTH_TOKEN=(.*)$/m)?.[1]?.trim();
if (!token) throw new Error("no token");
const base = "http://127.0.0.1:8811"; // preview hub only
const owner = async (path: string, init: { method?: string; body?: unknown } = {}) => {
  const r = await fetch(base + "/api" + path, { method: init.method ?? (init.body ? "POST" : "GET"), headers: { authorization: `Bearer ${token}`, "content-type": "application/json", origin: base }, body: init.body ? JSON.stringify(init.body) : undefined });
  if (!r.ok) throw new Error(`${path} ${r.status} ${await r.text()}`);
  return r.json();
};
const themes = JSON.parse(readFileSync(themesPath, "utf8")).themes.map((t: any) => ({ id: t.id, name: t.name, category: t.category, palette: { background: t.palette.background, text: t.palette.text, accent: t.palette.accent } }));
const templates = [
  { id: "strip_2x6_3shot", name: "Strip 2x6 – 3 gambar", shots: 3, w: 101.6, h: 152.4, slots: [[3.4, 4.0, 44, 33, 0], [3.4, 39.5, 44, 33, 0], [3.4, 75.0, 44, 33, 0], [54.2, 4.0, 44, 33, 0], [54.2, 39.5, 44, 33, 0], [54.2, 75.0, 44, 33, 0]] },
  { id: "strip_2x6_4shot", name: "Strip 2x6 – 4 gambar", shots: 4, w: 101.6, h: 152.4, slots: [[3.4, 3, 44, 27.5, 0], [3.4, 32, 44, 27.5, 0], [3.4, 61, 44, 27.5, 0], [3.4, 90, 44, 27.5, 0], [54.2, 3, 44, 27.5, 0], [54.2, 32, 44, 27.5, 0], [54.2, 61, 44, 27.5, 0], [54.2, 90, 44, 27.5, 0]] },
  { id: "grid_4x6_4shot", name: "4x6 Grid – 4 gambar", shots: 4, w: 101.6, h: 152.4, slots: [[4, 4, 45.5, 56, 0], [52, 4, 45.5, 56, 0], [4, 63, 45.5, 56, 0], [52, 63, 45.5, 56, 0]] },
  { id: "landscape_1shot", name: "4x6 Landskap – 1 gambar", shots: 1, w: 152.4, h: 101.6, slots: [[5, 5, 142.4, 75, 0]] },
  { id: "landscape_3shot", name: "4x6 Landskap – 3 gambar", shots: 3, w: 152.4, h: 101.6, slots: [[5, 5, 92, 75, 0], [100, 5, 47.4, 36.5, 0], [100, 43.5, 47.4, 36.5, 0]] },
  { id: "polaroid_3shot", name: "Polaroid – 3 gambar", shots: 3, w: 101.6, h: 152.4, slots: [[6, 8, 38, 38, -6], [56, 10, 38, 38, 5], [31, 62, 40, 40, -2]] },
];
// An older tablet app sends only these three fields.
const oldTemplates = templates.map(({ id, name, shots }) => ({ id, name, shots }));
const fonts = [
  { id: "GreatVibes", name: "Great Vibes", group: "Tulisan tangan" },
  { id: "Parisienne", name: "Parisienne", group: "Tulisan tangan" },
  { id: "Allura", name: "Allura", group: "Tulisan tangan" },
  { id: "Sacramento", name: "Sacramento", group: "Tulisan tangan" },
  { id: "DancingScript", name: "Dancing Script", group: "Tulisan tangan" },
  { id: "PlayfairDisplay", name: "Playfair Display", group: "Elegan" },
  { id: "CormorantGaramond", name: "Cormorant Garamond", group: "Elegan" },
  { id: "Cinzel", name: "Cinzel", group: "Elegan" },
  { id: "Italiana", name: "Italiana", group: "Elegan" },
  { id: "Montserrat", name: "Montserrat", group: "Moden" },
  { id: "Poppins", name: "Poppins", group: "Moden" },
  { id: "CourierPrime", name: "Courier Prime", group: "Moden" },
  { id: "Pacifico", name: "Pacifico", group: "Ceria" },
  { id: "Baloo2", name: "Baloo 2", group: "Ceria" },
  { id: "Amiri", name: "Amiri", group: "Jawi" },
];
const titleLayouts = [
  { id: "plain", name: "Biasa" },
  { id: "script_amp", name: '"&" hiasan' },
  { id: "stacked", name: "Bertingkat" },
  { id: "monogram", name: "Monogram" },
  { id: "lines", name: "Garis hiasan" },
  { id: "upper", name: "HURUF BESAR" },
];
const titleEffects = [
  { id: "none", name: "Tiada" },
  { id: "shadow", name: "Bayang lembut" },
  { id: "outline", name: "Garis luar" },
];
const ornaments = [
  { id: "none", name: "Tiada" },
  { id: "corners", name: "Bunga sudut (klasik)" },
  { id: "frame", name: "Bingkai garis berganda" },
  { id: "songket", name: "Jalur songket" },
  { id: "ketupat", name: "Ketupat (Raya)" },
  { id: "lanterns", name: "Tanglung (CNY)" },
  { id: "kolam", name: "Kolam (Deepavali)" },
  { id: "floral", name: "Bunga" },
  { id: "confetti", name: "Konfeti" },
  { id: "dots", name: "Polka dot" },
  { id: "sparkles", name: "Kerlipan (Y2K)" },
  { id: "checker", name: "Petak dam (retro)" },
];
const ev = (id: string, name: string, title: string, sessions: number, prints: number, themeId: string) => ({
  id, name, title, subtitle: "Majlis Perkahwinan", primaryColor: "#5A1E26", textColor: "#F4E9DC", templateId: "strip_2x6_3shot",
  copies: 1, countdownSeconds: 3, maxRetakes: 1, printEnabled: true, welcomeText: "", sessionCount: sessions, printCount: prints,
  themeId, language: "ms", soundEnabled: true, guestFilters: true, defaultFilter: "original",
});
const settings = (events: any[], activeEventId: string, printer: any) => ({
  events, activeEventId, camera: { source: "device", useFrontCamera: true, mirrorPreview: true, mirrorOutput: false, highResolution: true },
  printer, adminPin: "1234", orientation: "landscape", kioskLock: true, resultSeconds: 8, themeCatalogUrl: "",
});

async function pair(name: string) {
  const { code } = await owner("/booths/pairing-code", { method: "POST" });
  const r = await fetch(base + "/api/booth/pair", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, name, protocol: 1 }) });
  return (await r.json()) as { boothId: string; token: string };
}
const sync = async (t: string, body: any) => {
  const r = await fetch(base + "/api/booth/sync", { method: "POST", headers: { authorization: `Bearer ${t}`, "content-type": "application/json" }, body: JSON.stringify({ protocol: 1, now: Date.now(), results: [], status: {}, ...body }) });
  if (!r.ok) throw new Error(`sync ${r.status} ${await r.text()}`);
  return r.json();
};

// Booth 1: online at a wedding, printer warning, roll nearly done.
const b1 = await pair("Booth Utama");
const st = {
  app: { version: "1.0.0", model: "LENOVO TB351FU" }, battery: { level: 64, charging: true }, screen: "idle",
  camera: { source: "device", ready: true },
  printer: { type: "ipp", label: "Printer Wi-Fi", health: "warning", message: "Sedia – ribbon hampir habis", markers: ["Ribbon: 12%"], checkedAt: new Date().toISOString() },
  media: { capacity: 36, used: 28, remaining: 8 },
  event: { id: "ev_ali", name: "Ali & Siti", sessionCount: 42, printCount: 28 },
  lastSessionAt: new Date(Date.now() - 3 * 60_000).toISOString(), pendingPhotos: 0,
  catalogHash: "seed1", catalog: { themes, templates, fonts, titleLayouts, titleEffects, ornaments, maxGuestThemes: 7, maxGuestTemplates: 5, maxExtraShots: 4, features: ["assets", "reprint", "save_look"], filters: [{ id: "original", name: "Asli" }, { id: "bw", name: "Hitam Putih" }, { id: "film", name: "Filem" }] },
};
const styledWedding = {
  ...ev("ev_ali", "Ali & Siti", "Ali & Siti", 42, 28, "champagne_blush"),
  hashtag: "#AliSiti2026",
  showDate: true,
  eventDate: "23.12.2026",
  guestTemplateIds: ["strip_2x6_4shot", "landscape_1shot"],
  guestThemeIds: ["dusty_blue_mist", "terracotta_sand", "mocha_velvet"],
  style: {
    titleFont: "Allura",
    titleLayout: "script_amp",
    titleSize: 1.15,
    titleEffect: "shadow",
    ornament: "floral",
    ornamentStrength: 1.2,
    backgroundImage: "/storage/emulated/0/booth_bg.jpg",
  },
};
await sync(b1.token, {
  baseRev: 0, changedAt: Date.now(), status: st,
  settings: settings([styledWedding, ev("ev_corp", "Dinner Syarikat ABC", "ABC Annual Dinner", 0, 0, "editorial_noir")], "ev_ali",
    { type: "ipp", host: "192.168.1.50", port: 631, path: "/ipp/print", media: "", mediaCapacity: 36, mediaUsed: 28 }),
});
for (let i = 0; printsDir && i < 10; i++) {
  const bytes = readFileSync(`${printsDir}/p${i % 2}.jpg`);
  // Thumbnail then full print, like the tablet; the last two photos have no full print yet (still uploading).
  const code = `SEED${String.fromCharCode(65 + i)}${i % 10}`;
  const kinds = i < 8 ? ["thumb", "full"] : ["thumb"];
  for (const kind of kinds) {
    const r = await fetch(`${base}/api/booth/photos?eventId=ev_ali&sessionId=s${i}&takenAt=${Date.now() - (10 - i) * 240_000}&kind=${kind}&code=${code}`, { method: "POST", headers: { authorization: `Bearer ${b1.token}`, "content-type": "image/jpeg" }, body: bytes });
    if (r.status !== 201) throw new Error(`photo ${kind} ${r.status}`);
  }
}
// Errors and reports, as the tablet sends them.
{
  const at = Date.now() - 20 * 60_000;
  const logs = [
    { id: "l1", level: "error", area: "printer", message: "Cetakan gagal: Printer tiada kertas", detail: "Langkah terakhir:\n20:14:02 Sesi tetamu bermula\n20:14:31 Gambar 3 diambil", at, lastAt: at + 300_000, count: 3 },
    { id: "l2", level: "report", area: "laporan", message: "Skrin hitam lepas tekan Mula", detail: "App 1.1.0 • LENOVO TB351FU\nKamera: device (belum sedia)\nPrinter: ipp (Sedia)\nBateri: 64%", at: at + 400_000, lastAt: at + 400_000, count: 1 },
    { id: "l3", level: "warn", area: "myofis", message: "MyOfis tidak menjawab", detail: "", at: at + 500_000, lastAt: at + 500_000, count: 1 },
  ];
  const r = await fetch(`${base}/api/booth/logs`, { method: "POST", headers: { authorization: `Bearer ${b1.token}`, "content-type": "application/json" }, body: JSON.stringify({ app: { version: "1.1.0", model: "LENOVO TB351FU" }, logs }) });
  if (!r.ok) throw new Error(`logs ${r.status} ${await r.text()}`);
}
const a1 = await owner(`/booths/${b1.boothId}/actions`, { body: { type: "check_printer" } });
const a2 = await owner(`/booths/${b1.boothId}/actions`, { body: { type: "restart_camera" } });
await sync(b1.token, { baseRev: 1, status: st });
await sync(b1.token, { baseRev: 1, status: st, results: [{ id: a1.id, ok: true, message: "Sedia – ribbon hampir habis" }, { id: a2.id, ok: true, message: "Kamera dimulakan semula" }] });
await owner(`/booths/${b1.boothId}/actions`, { body: { type: "test_print" } });

// Booth 2: paired, older tablet app (no style lists in catalog).
const b2 = await pair("Booth Mall (sewa)");
await sync(b2.token, {
  baseRev: 0, changedAt: Date.now(),
  status: { ...st, battery: { level: 18, charging: false }, media: { capacity: 0, used: 0, remaining: null }, printer: { type: "none" }, event: { id: "ev_m", name: "Mid Valley Raya", sessionCount: 120, printCount: 0 }, catalogHash: "seed_old", catalog: { themes, templates: oldTemplates } },
  settings: settings([ev("ev_m", "Mid Valley Raya", "Selamat Hari Raya", 120, 0, "aidilfitri_sage")], "ev_m", { type: "none", host: "", port: 631, path: "/ipp/print", media: "", mediaCapacity: 0, mediaUsed: 0 }),
});
console.log("seeded", b1.boothId, b2.boothId);
