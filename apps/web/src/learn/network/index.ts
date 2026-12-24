import type { Flashcard, LearnLevelMeta, LearnTrack, Lesson } from "../types.ts";
import { L0_1 } from "./L0-1-apa-itu-network.ts";
import { L0_2 } from "./L0-2-binary-hex.ts";
import { L0_3 } from "./L0-3-client-server-p2p.ts";
import { L0_4 } from "./L0-4-lan-wan-man-internet.ts";
import { L0_5 } from "./L0-5-peranti-network.ts";
import { L0_6 } from "./L0-6-kabel-media.ts";
import { L0_7 } from "./L0-7-topologi.ts";
import { L0_8 } from "./L0-8-bandwidth-latency-jitter-loss.ts";
import { L1_1 } from "./L1-1-osi-7-layer.ts";
import { L1_2 } from "./L1-2-tcpip-pdu.ts";
import { L1_3 } from "./L1-3-ethernet-mac.ts";
import { L1_4 } from "./L1-4-switch-mac-learning.ts";
import { L1_5 } from "./L1-5-ipv4-classes-private.ts";
import { L1_6 } from "./L1-6-subnet-mask-cidr.ts";
import { L1_7 } from "./L1-7-subnetting-magic-number.ts";
import { L1_8 } from "./L1-8-vlsm-summarisation.ts";
import { L1_9 } from "./L1-9-arp.ts";
import { L1_10 } from "./L1-10-default-gateway.ts";
import { L1_11 } from "./L1-11-ipv6-basics.ts";
import { L1_12 } from "./L1-12-tcp-udp-ports.ts";
import { L1_13 } from "./L1-13-icmp-ping-traceroute.ts";

export const NETWORK_LEVELS: LearnLevelMeta[] = [
  { id: 0, title: "Level 0 — Asas (Zero)", subtitle: "Apa itu network, binary, peranti, kabel, topologi & kualiti link", icon: "Compass" },
  { id: 1, title: "Level 1 — Model & Alamat", subtitle: "OSI, TCP/IP, MAC, IPv4, Subnetting, ARP, IPv6, TCP/UDP & ICMP", icon: "Layers" },
  { id: 2, title: "Level 2 — Servis & Troubleshooting", subtitle: "DHCP, DNS, NAT, HTTP/TLS, mDNS, Wireshark & Hidup Satu Ping", icon: "Wrench" },
  { id: 3, title: "Level 3 — Switching (CCNA)", subtitle: "Cisco IOS, VLAN, 802.1Q Trunk, Inter-VLAN, STP, LACP & Port Security", icon: "Network" },
  { id: 4, title: "Level 4 — Routing (CCNA)", subtitle: "Routing table, Longest Prefix Match, Static, OSPF, FHRP & IPv6 Routing", icon: "GitBranch" },
  { id: 5, title: "Level 5 — Wireless", subtitle: "802.11 a/b/g/n/ac/ax/be, saluran 2.4/5/6 GHz, WPA3 & WLC", icon: "Wifi" },
  { id: 6, title: "Level 6 — Security", subtitle: "CIA, ACL, Stateful Firewall, IPsec VPN, WireGuard/Tailscale & Zero Trust", icon: "ShieldCheck" },
  { id: 7, title: "Level 7 — Advanced", subtitle: "Multi-area OSPF, BGP, QoS, MPLS, Campus/Spine-Leaf & SD-WAN", icon: "Cpu" },
  { id: 8, title: "Level 8 — Automation, Cloud & Monitoring", subtitle: "Python Netmiko/NAPALM, Ansible, REST/NETCONF, AWS VPC & Grafana", icon: "Cloud" },
  { id: 9, title: "Level 9 — Kerjaya", subtitle: "Laluan NOC → Engineer, pelan CCNA 12 minggu, Home Lab & Interview", icon: "Briefcase" },
];

export const NETWORK_LESSONS: Lesson[] = [
  L0_1,
  L0_2,
  L0_3,
  L0_4,
  L0_5,
  L0_6,
  L0_7,
  L0_8,
  L1_1,
  L1_2,
  L1_3,
  L1_4,
  L1_5,
  L1_6,
  L1_7,
  L1_8,
  L1_9,
  L1_10,
  L1_11,
  L1_12,
  L1_13,
];

export const NETWORK_TRACK: LearnTrack = {
  id: "network",
  title: "Network",
  levels: NETWORK_LEVELS,
  lessons: NETWORK_LESSONS,
};

export function findNetworkLesson(lessonId: string): Lesson | undefined {
  return NETWORK_LESSONS.find((l) => l.id === lessonId);
}

export function allNetworkCards(): (Flashcard & { lessonId: string; lessonTitle: string })[] {
  return NETWORK_LESSONS.flatMap((lesson) =>
    lesson.cards.map((card) => ({
      ...card,
      lessonId: lesson.id,
      lessonTitle: lesson.title,
    })),
  );
}
