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
