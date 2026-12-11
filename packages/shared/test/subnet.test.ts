import { describe, expect, test } from "bun:test";
import {
  bitsToByte,
  byteToBits,
  byteToHex,
  intToIp,
  ipToInt,
  isPrivateIp,
  maskToPrefix,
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
