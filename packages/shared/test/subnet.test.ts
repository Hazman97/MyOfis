import { describe, expect, test } from "bun:test";
import {
  allocateVlsm,
  bitsToByte,
  buildSubnetSteps,
  byteToBits,
  byteToHex,
  checkDrillAnswer,
  generateSubnetQuestion,
  intToIp,
  ipToInt,
  isPrivateIp,
  maskToPrefix,
  prefixForHosts,
  prefixToMask,
  subnetInfo,
  toBinaryOctets,
} from "../src/subnet.ts";

describe("IPv4 subnet maths (Task 090)", () => {
  test("byte bit/hex conversions round-trip", () => {
    expect(byteToBits(168)).toEqual([1, 0, 1, 0, 1, 0, 0, 0]);
    expect(bitsToByte([1, 0, 1, 0, 1, 0, 0, 0])).toBe(168);
    expect(byteToHex(168)).toBe("A8");
    expect(byteToHex(0)).toBe("00");
    expect(byteToHex(255)).toBe("FF");
    expect(() => byteToBits(256)).toThrow();
    expect(() => byteToBits(-1)).toThrow();
  });

  test("ipToInt, intToIp, prefixToMask, maskToPrefix, toBinaryOctets", () => {
    expect(ipToInt("192.168.1.10")).toBe(3232235786);
    expect(intToIp(3232235786)).toBe("192.168.1.10");
    expect(prefixToMask(24)).toBe("255.255.255.0");
    expect(prefixToMask(26)).toBe("255.255.255.192");
    expect(prefixToMask(0)).toBe("0.0.0.0");
    expect(prefixToMask(32)).toBe("255.255.255.255");
    expect(maskToPrefix("255.255.255.0")).toBe(24);
    expect(maskToPrefix("255.255.240.0")).toBe(20);
    expect(maskToPrefix("0.0.0.0")).toBe(0);
    expect(maskToPrefix("255.255.255.255")).toBe(32);
    expect(toBinaryOctets("192.168.1.10")).toEqual(["11000000", "10101000", "00000001", "00001010"]);
  });

  test("rejects bad IPs, non-contiguous masks, and out-of-range prefixes", () => {
    expect(() => ipToInt("256.1.1.1")).toThrow();
    expect(() => ipToInt("1.2.3")).toThrow();
    expect(() => ipToInt("1.2.3.4.5")).toThrow();
    expect(() => ipToInt("01.2.3.4")).toThrow();
    expect(() => maskToPrefix("255.0.255.0")).toThrow();
    expect(() => maskToPrefix("255.255.255.1")).toThrow();
    expect(() => prefixToMask(33)).toThrow();
    expect(() => prefixToMask(-1)).toThrow();
    expect(() => subnetInfo("192.168.1.1", 33)).toThrow();
  });

  test("subnetInfo known answers: 192.168.1.130/26, 10.0.0.0/8, 172.16.5.4/20, 200.1.1.1/30", () => {
    const s1 = subnetInfo("192.168.1.130", 26);
    expect(s1.network).toBe("192.168.1.128");
    expect(s1.broadcast).toBe("192.168.1.191");
    expect(s1.firstHost).toBe("192.168.1.129");
    expect(s1.lastHost).toBe("192.168.1.190");
    expect(s1.usableHosts).toBe(62);
    expect(s1.mask).toBe("255.255.255.192");
    expect(s1.wildcard).toBe("0.0.0.63");
    expect(s1.ipClass).toBe("C");
    expect(s1.isPrivate).toBe(true);
    expect(s1.binaryWithSplit).toBe("11000000.10101000.00000001.10|000010");

    const s2 = subnetInfo("10.0.0.0", 8);
    expect(s2.network).toBe("10.0.0.0");
    expect(s2.broadcast).toBe("10.255.255.255");
    expect(s2.firstHost).toBe("10.0.0.1");
    expect(s2.lastHost).toBe("10.255.255.254");
    expect(s2.usableHosts).toBe(16_777_214);
    expect(s2.wildcard).toBe("0.255.255.255");
    expect(s2.ipClass).toBe("A");
    expect(s2.isPrivate).toBe(true);

    const s3 = subnetInfo("172.16.5.4", 20);
    expect(s3.network).toBe("172.16.0.0");
    expect(s3.broadcast).toBe("172.16.15.255");
    expect(s3.firstHost).toBe("172.16.0.1");
    expect(s3.lastHost).toBe("172.16.15.254");
    expect(s3.usableHosts).toBe(4094);
    expect(s3.mask).toBe("255.255.240.0");
    expect(s3.wildcard).toBe("0.0.15.255");
    expect(s3.ipClass).toBe("B");
    expect(s3.isPrivate).toBe(true);

    const s4 = subnetInfo("200.1.1.1", 30);
    expect(s4.network).toBe("200.1.1.0");
    expect(s4.broadcast).toBe("200.1.1.3");
    expect(s4.firstHost).toBe("200.1.1.1");
    expect(s4.lastHost).toBe("200.1.1.2");
    expect(s4.usableHosts).toBe(2);
    expect(s4.isPrivate).toBe(false);
    expect(isPrivateIp("172.32.0.1")).toBe(false);
  });

  test("edge cases /31 (RFC 3021) and /32", () => {
    const p31 = subnetInfo("198.51.100.10", 31);
    expect(p31.network).toBe("198.51.100.10");
    expect(p31.broadcast).toBe("198.51.100.11");
    expect(p31.firstHost).toBe("198.51.100.10");
    expect(p31.lastHost).toBe("198.51.100.11");
    expect(p31.usableHosts).toBe(2);

    const p32 = subnetInfo("203.0.113.7", 32);
    expect(p32.network).toBe("203.0.113.7");
    expect(p32.broadcast).toBe("203.0.113.7");
    expect(p32.firstHost).toBe("203.0.113.7");
    expect(p32.lastHost).toBe("203.0.113.7");
    expect(p32.usableHosts).toBe(1);
    expect(p32.wildcard).toBe("0.0.0.0");
  });
});

describe("SubnetDrill generator & VLSM allocator (Task 091)", () => {
  test("generateSubnetQuestion is deterministic per seed and covers all 5 kinds", () => {
    const q1a = generateSubnetQuestion(42, "network");
    const q1b = generateSubnetQuestion(42, "network");
    expect(q1a).toEqual(q1b);
    expect(q1a.steps.length).toBeGreaterThanOrEqual(2);
    expect(checkDrillAnswer(q1a, q1a.answer)).toBe(true);
    expect(checkDrillAnswer(q1a, "  " + q1a.answer + " ")).toBe(true);
    expect(checkDrillAnswer(q1a, "0.0.0.0")).toBe(false);

    const kinds = ["network", "broadcast", "usable_hosts", "which_subnet", "how_many_fit"] as const;
    for (const kind of kinds) {
      const q = generateSubnetQuestion(101, kind);
      expect(q.kind).toBe(kind);
      expect(checkDrillAnswer(q, q.answer)).toBe(true);
      expect(q.steps.length).toBeGreaterThanOrEqual(2);
    }

    // Verify numeric answers accept comma formatting
    const qHosts = generateSubnetQuestion(7, "usable_hosts");
    expect(Number(qHosts.answer)).toBeGreaterThan(0);
    expect(checkDrillAnswer(qHosts, qHosts.answer)).toBe(true);
  });

  test("prefixForHosts returns smallest valid prefix", () => {
    expect(prefixForHosts(1)).toBe(30);
    expect(prefixForHosts(2)).toBe(30);
    expect(prefixForHosts(3)).toBe(29);
    expect(prefixForHosts(62)).toBe(26);
    expect(prefixForHosts(63)).toBe(25);
    expect(prefixForHosts(126)).toBe(25);
    expect(prefixForHosts(254)).toBe(24);
    expect(prefixForHosts(2 ** 32 - 2)).toBe(0);
    expect(() => prefixForHosts(0)).toThrow();
    expect(() => prefixForHosts(2 ** 32 - 1)).toThrow();
    expect(() => prefixForHosts(2 ** 32)).toThrow();
  });

  test("buildSubnetSteps produces accurate step text for /8, /16, /24 octet boundaries and /26 magic number (H1)", () => {
    const s8 = buildSubnetSteps("10.42.5.9", 8).join("\n");
    expect(s8).toContain("255.0.0.0");
    expect(s8).toContain("sempadan oktet ke-1");
    expect(s8).toContain("nilai mask 255");
    expect(s8).toContain("saiz blok 1");
    expect(s8).toContain("10.0.0.0");
    expect(s8).toContain("10.255.255.255");
    expect(s8).not.toContain("256 − 0");

    const s16 = buildSubnetSteps("172.16.54.12", 16).join("\n");
    expect(s16).toContain("255.255.0.0");
    expect(s16).toContain("sempadan oktet ke-2");
    expect(s16).toContain("nilai mask 255");
    expect(s16).toContain("172.16.0.0");
    expect(s16).toContain("172.16.255.255");
    expect(s16).not.toContain("256 − 0");

    const s24 = buildSubnetSteps("192.168.10.54", 24).join("\n");
    expect(s24).toContain("255.255.255.0");
    expect(s24).toContain("sempadan oktet ke-3");
    expect(s24).toContain("nilai mask 255");
    expect(s24).toContain("192.168.10.0");
    expect(s24).toContain("192.168.10.255");
    expect(s24).not.toContain("oktet ke-4 (nilai mask 0)");
    expect(s24).not.toContain("256 − 0");

    const s26 = buildSubnetSteps("192.168.1.130", 26).join("\n");
    expect(s26).toContain("255.255.255.192");
    expect(s26).toContain("oktet ke-4 (nilai mask 192)");
    expect(s26).toContain("256 − 192 = 64");
    expect(s26).toContain("Gandaan 64 terdekat ≤ 130 ialah 128");
    expect(s26).toContain("192.168.1.128");
    expect(s26).toContain("192.168.1.191");

    // Seed 18 produces a /24 question: ensure its generated steps never show bogus "256 - 0"
    const q18 = generateSubnetQuestion(18, "network");
    const q18Steps = q18.steps.join("\n");
    expect(q18Steps).not.toContain("256 − 0");
    expect(q18Steps).not.toContain("nilai mask 0");
  });

  test("checkDrillAnswer accepts space before slash and IP + dotted mask alternatives (L1)", () => {
    const q = generateSubnetQuestion(42, "network");
    const cidr = q.accept.find((a) => a.includes("/"))!;
    const spacedMask = q.accept.find((a) => a.includes(" "))!;
    const [net, p] = cidr.split("/");
    expect(checkDrillAnswer(q, `${net} /${p}`)).toBe(true);
    expect(checkDrillAnswer(q, spacedMask)).toBe(true);
    expect(checkDrillAnswer(q, `${net}   ${spacedMask.split(" ")[1]}`)).toBe(true);
  });

  test("allocateVlsm allocates largest-first with exact boundaries", () => {
    const res = allocateVlsm("192.168.10.0/24", [
      { name: "WAN Link", hosts: 2 },
      { name: "Sales", hosts: 100 },
      { name: "IT", hosts: 25 },
      { name: "HR", hosts: 50 },
    ]);
    expect(res.fitsAll).toBe(true);
    expect(res.error).toBeUndefined();
    expect(res.baseTotal).toBe(256);
    expect(res.allocations.map((a) => a.name)).toEqual(["Sales", "HR", "IT", "WAN Link"]);

    // Sales: 100 hosts -> /25 (128 addrs: .0 - .127)
    expect(res.allocations[0]).toMatchObject({
      network: "192.168.10.0",
      prefix: 25,
      broadcast: "192.168.10.127",
      firstHost: "192.168.10.1",
      lastHost: "192.168.10.126",
      usableHosts: 126,
      fits: true,
    });
    // HR: 50 hosts -> /26 (64 addrs: .128 - .191)
    expect(res.allocations[1]).toMatchObject({
      network: "192.168.10.128",
      prefix: 26,
      broadcast: "192.168.10.191",
      fits: true,
    });
    // IT: 25 hosts -> /27 (32 addrs: .192 - .223)
    expect(res.allocations[2]).toMatchObject({
      network: "192.168.10.192",
      prefix: 27,
      broadcast: "192.168.10.223",
      fits: true,
    });
    // WAN Link: 2 hosts -> /30 (4 addrs: .224 - .227)
    expect(res.allocations[3]).toMatchObject({
      network: "192.168.10.224",
      prefix: 30,
      broadcast: "192.168.10.227",
      fits: true,
    });
    expect(res.allocatedTotal).toBe(128 + 64 + 32 + 4);
    expect(res.remainingAddresses).toBe(256 - 228);
  });

  test("allocateVlsm detects overflow and bad input cleanly", () => {
    const over = allocateVlsm("192.168.1.0/24", [
      { name: "A", hosts: 120 },
      { name: "B", hosts: 120 },
      { name: "C", hosts: 10 },
    ]);
    expect(over.fitsAll).toBe(false);
    expect(over.allocations[0]?.fits).toBe(true);
    expect(over.allocations[1]?.fits).toBe(true);
    expect(over.allocations[2]?.fits).toBe(false);
    expect(over.error).toBeDefined();

    const bad = allocateVlsm("not-a-cidr", [{ name: "A", hosts: 10 }]);
    expect(bad.fitsAll).toBe(false);
    expect(bad.error).toBeDefined();
  });
});
