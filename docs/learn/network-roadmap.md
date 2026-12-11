# Belajar: Network track — plan (Claude, 2026-12-10)

The owner wants a learning page in MyOfis, starting with networking, from zero up to network-engineer job level.
This file is the plan: the page, the way lessons are written, the syllabus, and the animations. Gemini builds it in
tasks 090–095. Claude reviews the code **and checks every lesson for technical mistakes**.

## Goal
- The owner can go from "what is an IP address" to passing **CCNA (200-301)** and talking confidently in a
  network-engineer interview. Levels 7–8 go past CCNA (CCNP ENCOR ideas, automation, cloud).
- Understanding comes first, then memory: every hard idea gets a picture or an animation, an everyday analogy, a
  small lab, and flashcards that come back for review.

## The page (`/learn`, nav label "Belajar", owner only)
1. **Roadmap** (`/learn`): 10 levels shown as a path. Each level card shows its lessons, a progress ring and how
   many cards are due. A "Continue" button opens the next unfinished lesson. A streak counter and "cards due today"
   are shown at the top.
2. **Lesson** (`/learn/network/:lessonId`): built from blocks (see the format below). The lesson has a contents
   list on the side (on phones, at the top), a sticky "Nota aku" panel, and "Done" + next/previous buttons at the end.
3. **Review** (`/learn/review`): flashcards due today, with Leitner boxes (1, 2, 4, 8, 16, 32 days). Buttons:
   "Tak ingat" (back to box 1), "Ingat" (up one box).
4. **Lab tools** (`/learn/tools`): a subnet calculator, a never-ending subnetting drill with a timer and a best
   score, and a binary/hex converter. These are the same components the lessons use.
5. **Cheat sheets** (`/learn/cheats`): well-known ports, the CIDR table (/8–/32: mask, hosts, wildcard), Cisco IOS
   commands by topic, Windows/Linux network commands, the OSI layers with their protocols and devices. Each sheet
   can be printed.
6. **Search** across lesson titles, key terms and the owner's own notes.

Saved per user on the hub, in the `settings` table under the key `learn:<userId>` (no migration): lessons done,
quiz scores, flashcard boxes and due dates, notes per lesson, the streak, and the subnet-drill best score.

## How a lesson is written
- **Language:** explained in Malay, simple and friendly, with the English terms in **bold** the first time they
  appear (the job and the exam are in English). Each lesson ends with an "English untuk interview" box: 2–3
  sentences the owner can say in an interview.
- **Blocks, in this order** (a lesson leaves out the ones it does not need):
  1. `hook`: one question or a real-life problem ("Kenapa WiFi ofis laju tapi website lambat?").
  2. `analogy`: an everyday comparison (IP = house address, MAC = IC number, router = post office, port = room
     number).
  3. `text`: the explanation, in short paragraphs.
  4. `figure`: an animation or interactive diagram (see the list below), with a caption.
  5. `table` / `compare`: for example TCP vs UDP side by side.
  6. `realworld`: "Dalam setup kau": links the idea to the owner's own systems (the office LAN, the iRIV and
     `iriv.local` mDNS, Tailscale, the Cloudflare Tunnel, the AWS server, the WhatsApp/PM2 ports on the PC).
  7. `lab`: hands-on steps (Windows `ipconfig /all`, `tracert`, `nslookup`, Wireshark filters, Cisco Packet Tracer
     .pkt instructions), each with the expected result.
  8. `mistake`: common beginner mistakes and exam traps.
  9. `quiz`: 3–6 questions (single choice, multiple choice, type the answer for subnetting), each with an
     explanation for every answer.
  10. `cards`: 4–10 flashcards (front/back, in English terms with a Malay hint), added to Review when the lesson is done.
  11. `interview`: the "English untuk interview" box.
  12. `sources`: 1–3 links to primary sources (RFCs, Cisco docs, IEEE, vendor docs), used by the review.

## Syllabus
Lesson ids are `L<level>-<n>-<slug>`. Lessons marked ★ have an animation (see the next section).

### Level 0 — Asas (zero)
0-1 Apa itu network & kenapa penting · 0-2 Bit, byte, binary & hex ★(binary converter) · 0-3 Client/server,
peer-to-peer · 0-4 LAN, WAN, MAN, internet, intranet · 0-5 Peranti: hub, switch, router, AP, firewall, modem, ONT ★(who
does what) · 0-6 Kabel & media: UTP Cat5e/6/6a, fiber SM/MM, connector, PoE, wireless · 0-7 Topologi (star, mesh,
bus, ring, hybrid) · 0-8 Bandwidth, throughput, latency, jitter, packet loss ★(pipe & water animation)

### Level 1 — Model & alamat (the most important level)
1-1 OSI 7 layer ★(encapsulation) · 1-2 TCP/IP model & PDU (bits, frame, packet, segment) · 1-3 Ethernet & MAC
address, frame format · 1-4 Switch belajar MAC ★(MAC table learning, flooding) · 1-5 IPv4 address, class, private vs
public (RFC 1918), special ranges · 1-6 Subnet mask & CIDR ★(subnet visualiser) · 1-7 Subnetting langkah demi langkah
(magic number) ★(drill) · 1-8 VLSM & summarisation · 1-9 ARP ★(ARP request/reply) · 1-10 Default gateway & macam mana PC
hantar packet ke luar · 1-11 IPv6 asas: format, shortening, types, SLAAC, EUI-64 · 1-12 TCP vs UDP, ports
★(3-way handshake, window) · 1-13 ICMP, ping & traceroute ★(TTL expiry)

### Level 2 — Servis network & troubleshooting
2-1 DHCP ★(DORA) · 2-2 DNS ★(resolution walk: resolver → root → TLD → authoritative), record types · 2-3 NAT & PAT
★(translation table) · 2-4 HTTP/HTTPS & TLS ★(TLS handshake) · 2-5 NTP, SNMP, Syslog · 2-6 Email (SMTP, IMAP), FTP/SFTP,
SSH vs Telnet · 2-7 mDNS & service discovery (kenapa `iriv.local` jalan) · 2-8 Kaedah troubleshooting (bottom-up,
top-down, divide & conquer) · 2-9 Tools: ping, tracert, ipconfig, arp -a, nslookup/dig, netstat/ss, curl · 2-10
Wireshark asas: capture, filter, baca handshake ★(packet list explorer) · 2-11 Capstone: "Hidup satu ping"
★(end-to-end: DHCP → ARP → DNS → NAT → reply)

### Level 3 — Switching (CCNA)
3-1 Cisco IOS asas: modes, show/config, save ★(CLI simulator) · 3-2 VLAN · 3-3 Trunk & 802.1Q ★(tag added/removed)
· 3-4 Inter-VLAN routing (router-on-a-stick, SVI) · 3-5 STP: kenapa loop bahaya ★(broadcast storm) · 3-6 STP root
election & port roles ★ · 3-7 RSTP & PortFast/BPDU Guard · 3-8 EtherChannel (LACP) · 3-9 CDP/LLDP · 3-10 Port
security & DHCP snooping, DAI

### Level 4 — Routing (CCNA)
4-1 Routing table: connected, static, dynamic · 4-2 Longest prefix match ★(lookup game) · 4-3 Administrative
distance & metric · 4-4 Static & default route, floating static · 4-5 Dynamic routing: distance vector vs link
state · 4-6 OSPF neighbour & DR/BDR ★(neighbour states) · 4-7 OSPF cost & SPF ★(Dijkstra) · 4-8 OSPF config &
verify · 4-9 FHRP: HSRP/VRRP ★(gateway failover) · 4-10 IPv6 routing asas

### Level 5 — Wireless
5-1 802.11 a/b/g/n/ac/ax/be · 5-2 2.4 vs 5 vs 6 GHz, channels ★(overlap 1/6/11) · 5-3 SSID, BSS, roaming · 5-4
Security: WPA2, WPA3, Enterprise 802.1X · 5-5 Autonomous vs controller (WLC, CAPWAP) · 5-6 Site survey & interference

### Level 6 — Security
6-1 CIA, threats & attacks (DoS, spoofing, MITM, phishing) · 6-2 ACL standard & extended ★(top-down match) · 6-3
Firewall stateful & zone · 6-4 VPN: site-to-site & remote access, IPsec ★(tunnel encapsulation) · 6-5 WireGuard &
Tailscale (setup kau sendiri) · 6-6 AAA, RADIUS, TACACS+, 802.1X · 6-7 Device hardening (SSH, passwords, banners,
unused ports) · 6-8 Zero Trust & Cloudflare Access (setup kau sendiri)

### Level 7 — Advanced (beyond CCNA)
7-1 OSPF multi-area & LSA types · 7-2 BGP asas: AS, eBGP/iBGP, path attributes ★(AS path) · 7-3 QoS: marking,
queuing, policing · 7-4 MPLS & L3VPN concept · 7-5 Campus design: core/distribution/access, spine-leaf · 7-6
Redundancy & high availability · 7-7 SD-WAN · 7-8 IPv6 transition (dual stack, tunnelling, NAT64)

### Level 8 — Automation, cloud & monitoring
8-1 Kenapa automation · 8-2 Python untuk network: Netmiko/NAPALM · 8-3 Ansible untuk network · 8-4 REST API, JSON,
YANG, NETCONF/RESTCONF · 8-5 SDN & controller · 8-6 Cloud networking: AWS VPC, subnets, route tables, security
groups (server AWS kau) · 8-7 Monitoring: SNMP, NetFlow, Grafana, alerts

### Level 9 — Kerjaya
9-1 Jalan kerjaya: NOC → network engineer → senior/architect, and what each does daily · 9-2 Pelan CCNA: 12 weeks,
the exam topics and their weights · 9-3 Home lab: Packet Tracer (free), GNS3/EVE-NG, cheap MikroTik/used Cisco ·
9-4 Projek portfolio (document the office network, a VLAN plan, a Tailscale site-to-site) · 9-5 Soalan interview
lazim + model answers · 9-6 CV & LinkedIn for network roles

## Animations and interactive figures
Built as Vue components with SVG and CSS/JS animation (no new packages; Mermaid is already in the app for static
diagrams). Each has play/pause, step forward/back, a speed control, and one caption per step, so the owner can go
through it slowly. They must work on phones (390 px) and in light and dark mode, and respect
`prefers-reduced-motion` (show the steps without movement).

| Component | What it shows | Lessons |
|---|---|---|
| `BinaryConverter` | 8 bit switches ↔ decimal ↔ hex, place values lit | 0-2, 1-6 |
| `DeviceRoles` | Hub vs switch vs router: who gets the frame | 0-5, 1-4 |
| `LinkQuality` | Bandwidth as a pipe, latency as length, jitter, loss | 0-8 |
| `EncapsulationStack` | Data goes down the stack gaining headers, crosses the wire, goes up losing them | 1-1, 1-2 |
| `MacLearning` | Frames arrive, the MAC table fills, unknown unicast floods | 1-4 |
| `SubnetVisualiser` | 32 bits, a mask slider: network/host bits, network, broadcast, first/last, hosts | 1-6, 1-8, tools |
| `SubnetDrill` | Random questions (network, broadcast, hosts, which subnet), a timer, a score | 1-7, tools |
| `ArpExchange` | Broadcast "who has", unicast reply, ARP cache | 1-9, 2-11 |
| `TcpHandshake` | SYN, SYN-ACK, ACK, then data with a sliding window, then FIN | 1-12 |
| `TracerouteTtl` | TTL counting down, each hop sending "time exceeded" | 1-13 |
| `DhcpDora` | Discover, Offer, Request, Ack, with the lease shown | 2-1, 2-11 |
| `DnsWalk` | Resolver → root → TLD → authoritative, with caching | 2-2, 2-11 |
| `NatTable` | Inside local/global, ports rewritten, the reply mapped back | 2-3, 2-11 |
| `TlsHandshake` | Hello, certificate, key exchange, encrypted data | 2-4 |
| `PacketList` | A small Wireshark-like list: click a packet to see its layers | 2-10 |
| `LifeOfAPing` | The capstone: every step from turning the PC on to the ping reply | 2-11 |
| `IosCli` | A small Cisco IOS simulator: modes, `?`, a fixed set of show/config commands | 3-1, 3-2, 4-8 |
| `VlanTagging` | A frame gaining and losing its 802.1Q tag on a trunk | 3-3 |
| `BroadcastStorm` / `StpElection` | A loop multiplying frames; then root bridge, port roles, a blocked port | 3-5, 3-6 |
| `LongestPrefix` | A routing table and a destination: pick the route, then the answer is shown | 4-2 |
| `OspfNeighbours` / `SpfDijkstra` | Down → Full states; a graph where the shortest path is worked out step by step | 4-6, 4-7 |
| `GatewayFailover` | Active router fails, standby takes over the virtual IP | 4-9 |
| `WifiChannels` | 2.4 GHz channels overlapping; 1/6/11 not overlapping | 5-2 |
| `AclMatch` | A packet checked against ACL lines top-down, first match wins, implicit deny | 6-2 |
| `VpnTunnel` | The original packet wrapped in an encrypted outer packet | 6-4 |
| `BgpPath` | Routes passing between ASes, AS path growing, the best path chosen | 7-2 |

## Order of the tasks
| Task | What | Size |
|---|---|---|
| 090 | Foundation: route, nav, storage API, lesson format and renderer, progress, notes, quiz, flashcards (Leitner), roadmap, review, search; pure logic with tests; **Level 0** content and its 3 animations | big |
| 091 | **Level 1** content + `EncapsulationStack`, `MacLearning`, `SubnetVisualiser`, `SubnetDrill`, `ArpExchange`, `TcpHandshake`, `TracerouteTtl`; Lab tools page | big |
| 092 | **Level 2** content + the Level 2 animations + `LifeOfAPing`; Cheat sheets page | big |
| 093 | **Levels 3–4** content + `IosCli` and the switching/routing animations | big |
| 094 | **Levels 5–6** content + the Wi-Fi/ACL/VPN animations | medium |
| 095 | **Levels 7–9** content + `BgpPath`; final pass on search, print and phone layout | medium |

Each task stops for Claude's review before the next one starts. The owner can study Level 0 as soon as 090 is in.

## Additions 2026-12-10 (owner: "proceed semua")
| Task | What |
|---|---|
| 096 | **Tiket NOC**: troubleshooting simulator — a user's report, run Windows/IOS commands on a small topology, find the root cause, stars vs par, the ideal senior path afterwards. 15 tickets. |
| 097 | **Placement test** (skip what is known), **CCNA mock exam** (100 q / 120 min, weighted by the 200-301 domains, original questions only), **weak spots** from every wrong answer. |
| 098 | **Level 10 "Dunia sebenar (Malaysia)"**: MikroTik RouterOS, Fortinet FortiGate, Huawei VRP, UniFi, Linux networking ×2, ISP/fibre/PPPoE/VLAN 500/CGNAT, the local job market and certs (CCNA, NSE, MTCNA, HCIA). |
| 099 | **Daily reminder**: exam countdown, daily minutes goal, study heatmap, a learning line in Ketua's morning briefing, a Telegram nudge at a set time. |
| 100 | **Tanya Cikgu**: AI tutor in each lesson (ask, explain again, ELI5, quiz me), using the workspace LLM (resolver shared with Kutipan), owner only, rate limited, answers labelled as AI. |
| 101 | **Glossary** tooltips (250+ terms), one-page **level posters** for printing, **HeaderExplorer** (Ethernet/IPv4/IPv6/TCP/UDP fields), documentation-skill lessons 9-7…9-10 (diagrams, IP plan, MOP, RCA). |
| 102 | **Video block** + "Buat video" per level through Video Infografik (the owner starts each one), and the **"Lab sebenar"** hardware track H-1…H-6 with office-network safety rules. |

Queue order (each stops for review): 090 → 091 → 092 → 096 → 099 → 100 → 093 → 094 → 095 → 097 → 098 → 101 → 102.
