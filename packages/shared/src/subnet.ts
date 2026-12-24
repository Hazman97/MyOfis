/**
 * Pure IPv4 subnetting & binary/hex helper maths (Task 090).
 * Zero external dependencies; used by BinaryConverter (Level 0) and Level 1+ subnet tools.
 */

export type IpClass = "A" | "B" | "C" | "D" | "E";

export interface SubnetInfo {
  ip: string;
  prefix: number;
  mask: string;
  wildcard: string;
  network: string;
  broadcast: string;
  firstHost: string;
  lastHost: string;
  totalAddresses: number;
  usableHosts: number;
  ipClass: IpClass;
  isPrivate: boolean;
  binaryOctets: [string, string, string, string];
  /** 32-bit binary representation with a `|` marker at the network/host boundary. */
  binaryWithSplit: string;
}

const OCTET_RE = /^(?:0|[1-9]\d{0,2})$/;

/** Convert a single byte (0..255) to 8 bit numbers [MSB..LSB]. */
export function byteToBits(value: number): [0 | 1, 0 | 1, 0 | 1, 0 | 1, 0 | 1, 0 | 1, 0 | 1, 0 | 1] {
  if (!Number.isInteger(value) || value < 0 || value > 255) {
    throw new RangeError(`Byte out of range (0–255): ${value}`);
  }
  return [
    ((value >> 7) & 1) as 0 | 1,
    ((value >> 6) & 1) as 0 | 1,
    ((value >> 5) & 1) as 0 | 1,
    ((value >> 4) & 1) as 0 | 1,
    ((value >> 3) & 1) as 0 | 1,
    ((value >> 2) & 1) as 0 | 1,
    ((value >> 1) & 1) as 0 | 1,
    (value & 1) as 0 | 1,
  ];
}

/** Convert 8 bit flags [MSB..LSB] into a byte (0..255). */
export function bitsToByte(bits: readonly (0 | 1 | boolean)[]): number {
  if (bits.length !== 8) {
    throw new RangeError(`Expected 8 bits, got ${bits.length}`);
  }
  let acc = 0;
  for (let i = 0; i < 8; i++) {
    acc = (acc << 1) | (bits[i] ? 1 : 0);
  }
  return acc;
}

/** Format a byte (0..255) as 2 uppercase hex digits (e.g. 168 -> "A8"). */
export function byteToHex(value: number): string {
  if (!Number.isInteger(value) || value < 0 || value > 255) {
    throw new RangeError(`Byte out of range (0–255): ${value}`);
  }
  return value.toString(16).toUpperCase().padStart(2, "0");
}

/** Parse a dotted-decimal IPv4 address into an unsigned 32-bit integer. */
export function ipToInt(ip: string): number {
  if (typeof ip !== "string") throw new Error("IP address must be a string");
  const trimmed = ip.trim();
  const parts = trimmed.split(".");
  if (parts.length !== 4) {
    throw new Error(`Invalid IPv4 address: "${ip}"`);
  }
  let out = 0;
  for (const part of parts) {
    if (!OCTET_RE.test(part)) {
      throw new Error(`Invalid IPv4 octet "${part}" in "${ip}"`);
    }
    const n = Number(part);
    if (n < 0 || n > 255) {
      throw new Error(`IPv4 octet out of range (${n}) in "${ip}"`);
    }
    out = ((out << 8) | n) >>> 0;
  }
  return out;
}

/** Convert an unsigned 32-bit integer to a dotted-decimal IPv4 address. */
export function intToIp(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) {
    throw new RangeError(`IPv4 integer out of range (0..4294967295): ${n}`);
  }
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join(".");
}

/** Convert a CIDR prefix length (0..32) to a dotted-decimal subnet mask. */
export function prefixToMask(prefix: number): string {
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) {
    throw new RangeError(`CIDR prefix out of range (0–32): ${prefix}`);
  }
  const maskInt = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return intToIp(maskInt);
}

/** Convert a dotted-decimal subnet mask to its CIDR prefix length (0..32). Rejects non-contiguous masks. */
export function maskToPrefix(mask: string): number {
  const n = ipToInt(mask);
  if (n === 0) return 0;
  // A valid contiguous mask has all 1s on the left and all 0s on the right:
  // inverting gives 0...01...1, so inv & (inv + 1) === 0.
  const inv = (~n) >>> 0;
  if (((inv + 1) & inv) !== 0) {
    throw new Error(`Non-contiguous subnet mask: "${mask}"`);
  }
  let prefix = 0;
  let tmp = n;
  while (tmp !== 0) {
    if ((tmp & 0x80000000) !== 0) prefix++;
    tmp = (tmp << 1) >>> 0;
  }
  return prefix;
}

/** Return the 4 eight-bit binary strings for an IPv4 address. */
export function toBinaryOctets(ip: string): [string, string, string, string] {
  const n = ipToInt(ip);
  return [
    ((n >>> 24) & 255).toString(2).padStart(8, "0"),
    ((n >>> 16) & 255).toString(2).padStart(8, "0"),
    ((n >>> 8) & 255).toString(2).padStart(8, "0"),
    (n & 255).toString(2).padStart(8, "0"),
  ];
}

/** Determine the historical classful IPv4 class (A–E) from the first octet. */
export function ipClassOf(ipInt: number): IpClass {
  const first = (ipInt >>> 24) & 255;
  if (first < 128) return "A";
  if (first < 192) return "B";
  if (first < 224) return "C";
  if (first < 240) return "D";
  return "E";
}

/** Check whether an IPv4 address falls in RFC 1918 private space (10/8, 172.16/12, 192.168/16). */
export function isPrivateIp(ip: string | number): boolean {
  const n = typeof ip === "number" ? ip >>> 0 : ipToInt(ip);
  const o1 = (n >>> 24) & 255;
  const o2 = (n >>> 16) & 255;
  if (o1 === 10) return true;
  if (o1 === 172 && o2 >= 16 && o2 <= 31) return true;
  if (o1 === 192 && o2 === 168) return true;
  return false;
}

/** Compute full subnet details for an IPv4 address and CIDR prefix (0..32). Handles /31 (RFC 3021) and /32 cleanly. */
export function subnetInfo(ip: string, prefix: number): SubnetInfo {
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) {
    throw new RangeError(`CIDR prefix out of range (0–32): ${prefix}`);
  }
  const ipInt = ipToInt(ip);
  const maskInt = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const wildcardInt = (~maskInt) >>> 0;
  const networkInt = (ipInt & maskInt) >>> 0;
  const broadcastInt = (networkInt | wildcardInt) >>> 0;
  const totalAddresses = Math.pow(2, 32 - prefix);

  let firstHost: string;
  let lastHost: string;
  let usableHosts: number;

  if (prefix === 32) {
    // Host route: single address
    firstHost = intToIp(networkInt);
    lastHost = intToIp(networkInt);
    usableHosts = 1;
  } else if (prefix === 31) {
    // RFC 3021 point-to-point link: both addresses are usable
    firstHost = intToIp(networkInt);
    lastHost = intToIp(broadcastInt);
    usableHosts = 2;
  } else {
    firstHost = intToIp((networkInt + 1) >>> 0);
    lastHost = intToIp((broadcastInt - 1) >>> 0);
    usableHosts = Math.max(0, totalAddresses - 2);
  }

  const binaryOctets = toBinaryOctets(intToIp(ipInt));
  const raw32 = binaryOctets.join("");
  // Insert dots between octets and a " | " marker at the prefix boundary
  const chunks: string[] = [];
  for (let i = 0; i < 32; i++) {
    if (i > 0 && i % 8 === 0) chunks.push(".");
    if (i === prefix) chunks.push("|");
    chunks.push(raw32[i]!);
  }
  if (prefix === 32) chunks.push("|");

  return {
    ip: intToIp(ipInt),
    prefix,
    mask: intToIp(maskInt),
    wildcard: intToIp(wildcardInt),
    network: intToIp(networkInt),
    broadcast: intToIp(broadcastInt),
    firstHost,
    lastHost,
    totalAddresses,
    usableHosts,
    ipClass: ipClassOf(ipInt),
    isPrivate: isPrivateIp(ipInt),
    binaryOctets,
    binaryWithSplit: chunks.join(""),
  };
}

// ---------------------------------------------------------------------------
// Task 091: Seeded SubnetDrill question generator + VLSM allocator (pure)
// ---------------------------------------------------------------------------

export type SubnetDrillKind =
  | "network"
  | "broadcast"
  | "usable_hosts"
  | "which_subnet"
  | "how_many_fit";

export interface SubnetDrillQuestion {
  seed: number;
  kind: SubnetDrillKind;
  prompt: string;
  placeholder: string;
  /** Canonical answer displayed in feedback. */
  answer: string;
  /** All accepted normalised answers (e.g. "192.168.1.128" and "192.168.1.128/26"). */
  accept: string[];
  /** Worked magic-number steps shown when the user gets the answer wrong. */
  steps: string[];
}

/** Deterministic PRNG (Mulberry32) so drill tests are reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)]!;
}

function randInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

/** Return the interesting octet index (0..3), mask octet value, magic number (block size), and whether the prefix is on an octet boundary. */
function magicNumberMeta(prefix: number): {
  octetIndex: number;
  maskOctet: number;
  blockSize: number;
  isOctetBoundary: boolean;
} {
  if (prefix === 0) {
    return { octetIndex: 0, maskOctet: 0, blockSize: 256, isOctetBoundary: true };
  }
  const rem = prefix % 8;
  if (rem === 0) {
    return { octetIndex: prefix / 8 - 1, maskOctet: 255, blockSize: 1, isOctetBoundary: true };
  }
  const octetIndex = Math.floor(prefix / 8);
  const maskOctet = (0xff << (8 - rem)) & 0xff;
  const blockSize = 256 - maskOctet;
  return { octetIndex, maskOctet, blockSize, isOctetBoundary: false };
}

/** Build worked magic-number (or octet-boundary) steps for an IPv4 address and CIDR prefix. */
export function buildSubnetSteps(ip: string, prefix: number): string[] {
  const info = subnetInfo(ip, prefix);
  const meta = magicNumberMeta(prefix);

  if (meta.isOctetBoundary) {
    if (prefix === 0) {
      return [
        "Mask /0 ialah 0.0.0.0 — kesemua 32 bit ialah bit host.",
        `Network address = ${info.network}; Broadcast = ${info.broadcast}.`,
      ];
    }
    const fullOctets = prefix / 8;
    const hostOctets = 4 - fullOctets;
    return [
      `Mask /${prefix} ialah ${info.mask}. Prefix jatuh tepat pada sempadan oktet ke-${meta.octetIndex + 1} (nilai mask ${meta.maskOctet}, saiz blok ${meta.blockSize}).`,
      hostOctets > 0
        ? `Kekalkan ${fullOctets} oktet pertama dan sifarkan ${hostOctets} oktet host di kanannya untuk Network; jadikan 255 untuk Broadcast.`
        : "Kesemua 32 bit ialah bit network (host tunggal /32).",
      `Network address = ${info.network}; Broadcast = ${info.broadcast}.`,
    ];
  }

  const ipOctets = info.ip.split(".").map(Number);
  const netOctets = info.network.split(".").map(Number);
  const bcastOctets = info.broadcast.split(".").map(Number);
  const interesting = ipOctets[meta.octetIndex]!;
  const netInteresting = netOctets[meta.octetIndex]!;
  const nextBlock = netInteresting + meta.blockSize;

  return [
    `Mask /${prefix} ialah ${info.mask}. Oktet menarik: oktet ke-${meta.octetIndex + 1} (nilai mask ${meta.maskOctet}).`,
    `Magic number (saiz blok) = 256 − ${meta.maskOctet} = ${meta.blockSize}.`,
    `Gandaan ${meta.blockSize} terdekat ≤ ${interesting} ialah ${netInteresting} (blok seterusnya ${nextBlock}).`,
    `Network address = ${info.network}; Broadcast = ${info.broadcast} (oktet ke-${meta.octetIndex + 1} tamat pada ${bcastOctets[meta.octetIndex]}).`,
  ];
}

const DRILL_KINDS: readonly SubnetDrillKind[] = [
  "network",
  "broadcast",
  "usable_hosts",
  "which_subnet",
  "how_many_fit",
];

/**
 * Generate a deterministic subnetting drill question from `seed`.
 * Covers 5 CCNA-core skills: network, broadcast, usable hosts, host-to-subnet, and subnet splitting.
 */
export function generateSubnetQuestion(seed: number, forceKind?: SubnetDrillKind): SubnetDrillQuestion {
  const rng = mulberry32(seed);
  const kind = forceKind ?? pick(rng, DRILL_KINDS);

  if (kind === "how_many_fit") {
    const parent = pick(rng, [16, 18, 20, 22, 23, 24, 25, 26]);
    const diff = randInt(rng, 1, Math.min(6, 30 - parent));
    const child = parent + diff;
    const count = Math.pow(2, diff);
    return {
      seed,
      kind,
      prompt: `Berapa banyak subnet /${child} muat di dalam satu rangkaian /${parent}?`,
      placeholder: "Contoh: 4",
      answer: String(count),
      accept: [String(count)],
      steps: [
        `Beza bit prefix: ${child} − ${parent} = ${diff} bit dipinjam untuk subnet.`,
        `Bilangan subnet = 2^${diff} = ${count}.`,
      ],
    };
  }

  if (kind === "usable_hosts") {
    const prefix = pick(rng, [20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30]);
    const hostBits = 32 - prefix;
    const total = Math.pow(2, hostBits);
    const usable = total - 2;
    return {
      seed,
      kind,
      prompt: `Berapa bilangan usable hosts (alamat host boleh guna) dalam subnet /${prefix}?`,
      placeholder: "Contoh: 62",
      answer: String(usable),
      accept: [String(usable)],
      steps: [
        `Bit host = 32 − ${prefix} = ${hostBits} bit.`,
        `Jumlah alamat = 2^${hostBits} = ${total}.`,
        `Tolak 2 (network & broadcast): ${total} − 2 = ${usable} usable hosts.`,
      ],
    };
  }

  // Generate a realistic RFC 1918 IP with a /17../30 prefix
  const baseChoice = pick(rng, [0, 1, 2]);
  const prefix =
    baseChoice === 0
      ? pick(rng, [25, 26, 27, 28, 29, 30])
      : baseChoice === 1
        ? pick(rng, [20, 21, 22, 23, 24, 25, 26, 27])
        : pick(rng, [18, 19, 20, 22, 24, 26, 28]);

  let o1 = 192;
  let o2 = 168;
  let o3 = randInt(rng, 1, 50);
  let o4 = randInt(rng, 1, 254);
  if (baseChoice === 1) {
    o1 = 172;
    o2 = randInt(rng, 16, 31);
    o3 = randInt(rng, 0, 255);
    o4 = randInt(rng, 1, 254);
  } else if (baseChoice === 2) {
    o1 = 10;
    o2 = randInt(rng, 0, 100);
    o3 = randInt(rng, 0, 255);
    o4 = randInt(rng, 1, 254);
  }

  // Avoid landing right on network or broadcast so the question is non-trivial
  let ip = `${o1}.${o2}.${o3}.${o4}`;
  let info = subnetInfo(ip, prefix);
  if (ip === info.network || ip === info.broadcast) {
    ip = info.firstHost;
    info = subnetInfo(ip, prefix);
  }

  const magicSteps = buildSubnetSteps(ip, prefix);

  if (kind === "network") {
    return {
      seed,
      kind,
      prompt: `Apakah network address bagi ${ip}/${prefix}?`,
      placeholder: "Contoh: 192.168.1.128",
      answer: info.network,
      accept: [info.network, `${info.network}/${prefix}`, `${info.network} ${info.mask}`],
      steps: magicSteps,
    };
  }

  if (kind === "broadcast") {
    return {
      seed,
      kind,
      prompt: `Apakah broadcast address bagi ${ip}/${prefix}?`,
      placeholder: "Contoh: 192.168.1.191",
      answer: info.broadcast,
      accept: [info.broadcast],
      steps: magicSteps,
    };
  }

  // kind === "which_subnet"
  return {
    seed,
    kind,
    prompt: `Host ${ip}/${prefix} berada dalam subnet yang mana?`,
    placeholder: `Contoh: ${info.network}/${prefix}`,
    answer: `${info.network}/${prefix}`,
    accept: [`${info.network}/${prefix}`, info.network, `${info.network} ${info.mask}`],
    steps: [
      ...magicSteps,
      `Jadi host ${ip} berada dalam subnet ${info.network}/${prefix} (host ${info.firstHost} – ${info.lastHost}).`,
    ],
  };
}

/** Check a user's answer against a SubnetDrillQuestion (normalises spaces, commas, and IPv4 + prefix/mask). */
export function checkDrillAnswer(q: SubnetDrillQuestion, rawInput: string): boolean {
  const norm = (s: string) => s.trim().replace(/,/g, "").replace(/\s*\/\s*/g, "/").replace(/\s+/g, " ").toLowerCase();
  const cleaned = norm(rawInput);
  if (!cleaned) return false;
  return q.accept.some((acc) => norm(acc) === cleaned);
}

// ---------------------------------------------------------------------------
// VLSM Allocator (Task 091)
// ---------------------------------------------------------------------------

export interface VlsmRequest {
  name?: string;
  hosts: number;
}

export interface VlsmAllocation {
  name: string;
  requestedHosts: number;
  prefix: number;
  mask: string;
  network: string;
  broadcast: string;
  firstHost: string;
  lastHost: string;
  totalAddresses: number;
  usableHosts: number;
  wastedHosts: number;
  fits: boolean;
}

export interface VlsmResult {
  baseNetwork: string;
  basePrefix: number;
  baseTotal: number;
  allocatedTotal: number;
  remainingAddresses: number;
  fitsAll: boolean;
  allocations: VlsmAllocation[];
  error?: string;
}

/** Longest prefix (<= 30) that provides at least `hosts` usable host addresses. */
export function prefixForHosts(hosts: number): number {
  const MAX_IPV4_USABLE = 0xfffffffe; // 2^32 - 2
  if (!Number.isInteger(hosts) || hosts < 1) {
    throw new RangeError(`Host count must be a positive integer: ${hosts}`);
  }
  if (hosts > MAX_IPV4_USABLE) {
    throw new RangeError(`Host count exceeds IPv4 space: ${hosts}`);
  }
  // Need 2^(32 - p) - 2 >= hosts  =>  2^(32 - p) >= hosts + 2
  const needed = hosts + 2;
  let hostBits = 2; // minimum /30 (4 addresses, 2 usable hosts)
  while (Math.pow(2, hostBits) < needed && hostBits < 32) {
    hostBits++;
  }
  return 32 - hostBits;
}

/**
 * Allocate VLSM subnets from `baseCidr` (e.g. "192.168.10.0/24") for the given host counts,
 * sorted largest-first to guarantee natural block alignment and minimal fragmentation.
 */
export function allocateVlsm(baseCidr: string, requests: readonly VlsmRequest[]): VlsmResult {
  const match = /^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/.exec(baseCidr.trim());
  if (!match) {
    return {
      baseNetwork: "",
      basePrefix: 0,
      baseTotal: 0,
      allocatedTotal: 0,
      remainingAddresses: 0,
      fitsAll: false,
      allocations: [],
      error: "Format rangkaian mesti IP/prefix (contoh: 192.168.10.0/24).",
    };
  }

  let base: SubnetInfo;
  try {
    base = subnetInfo(match[1]!, Number(match[2]));
  } catch (e) {
    return {
      baseNetwork: "",
      basePrefix: 0,
      baseTotal: 0,
      allocatedTotal: 0,
      remainingAddresses: 0,
      fitsAll: false,
      allocations: [],
      error: e instanceof Error ? e.message : String(e),
    };
  }

  const normalized = requests.map((r, i) => ({
    name: r.name?.trim() || `Subnet ${i + 1}`,
    hosts: Math.floor(r.hosts),
    order: i,
  }));

  for (const r of normalized) {
    if (!Number.isFinite(r.hosts) || r.hosts < 1) {
      return {
        baseNetwork: base.network,
        basePrefix: base.prefix,
        baseTotal: base.totalAddresses,
        allocatedTotal: 0,
        remainingAddresses: base.totalAddresses,
        fitsAll: false,
        allocations: [],
        error: `Bilangan host untuk "${r.name}" mesti sekurang-kurangnya 1.`,
      };
    }
  }

  // Sort largest-first (tie-break by original order)
  const sorted = [...normalized].sort((a, b) => (b.hosts !== a.hosts ? b.hosts - a.hosts : a.order - b.order));

  const baseStart = ipToInt(base.network);
  const baseEndExclusive = baseStart + base.totalAddresses;
  let cursor = baseStart;
  let allocatedTotal = 0;
  let fitsAll = true;
  const allocations: VlsmAllocation[] = [];

  for (const req of sorted) {
    const prefix = prefixForHosts(req.hosts);
    const blockSize = Math.pow(2, 32 - prefix);
    // Align cursor up to blockSize boundary (already aligned when sorted largest-first from baseStart)
    const aligned = cursor % blockSize === 0 ? cursor : cursor + (blockSize - (cursor % blockSize));

    if (aligned + blockSize > baseEndExclusive) {
      fitsAll = false;
      allocations.push({
        name: req.name,
        requestedHosts: req.hosts,
        prefix,
        mask: prefixToMask(prefix),
        network: "—",
        broadcast: "—",
        firstHost: "—",
        lastHost: "—",
        totalAddresses: blockSize,
        usableHosts: blockSize - 2,
        wastedHosts: blockSize - 2 - req.hosts,
        fits: false,
      });
      continue;
    }

    const info = subnetInfo(intToIp(aligned), prefix);
    allocations.push({
      name: req.name,
      requestedHosts: req.hosts,
      prefix,
      mask: info.mask,
      network: info.network,
      broadcast: info.broadcast,
      firstHost: info.firstHost,
      lastHost: info.lastHost,
      totalAddresses: info.totalAddresses,
      usableHosts: info.usableHosts,
      wastedHosts: info.usableHosts - req.hosts,
      fits: true,
    });
    cursor = aligned + blockSize;
    allocatedTotal += blockSize;
  }

  return {
    baseNetwork: base.network,
    basePrefix: base.prefix,
    baseTotal: base.totalAddresses,
    allocatedTotal,
    remainingAddresses: Math.max(0, base.totalAddresses - allocatedTotal),
    fitsAll,
    allocations,
    error: fitsAll ? undefined : "Ruang alamat tidak mencukupi untuk semua subnet yang diminta.",
  };
}
