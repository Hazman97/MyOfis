# Task 092: Belajar · Network Level 2 (Servis & troubleshooting) + Cheat sheets

**Needs 091 reviewed first.** Read `docs/learn/network-roadmap.md` (Level 2 syllabus and animation table) and the
090/091 code.

## Build
1. **11 lessons** `L2-*.ts` (2-1 … 2-11). Lesson 2-7 (mDNS) uses the owner's `iriv.local` as the example. Lesson
   2-8 teaches a troubleshooting method the owner can follow, as a checklist, from layer 1 up.
2. **Animations** on `AnimStepper`:
   - `DhcpDora`: a client, a switch and a DHCP server. Discover (broadcast) → Offer → Request → Ack, with the lease
     card (IP, mask, gateway, DNS, lease time) filling; then renewal at 50 %.
   - `DnsWalk`: browser → stub resolver → recursive resolver → root → `.com` TLD → authoritative → answer back,
     cached with a TTL. A second lookup answers from the cache.
   - `NatTable`: 3 inside PCs share one public IP. Each outgoing packet's source IP:port is rewritten and a PAT table
     row is added; the reply is mapped back to the right PC.
   - `TlsHandshake` (TLS 1.3): ClientHello, ServerHello + certificate, key share, Finished, then a lock with the
     encrypted data. One caption on why the certificate matters (Cloudflare in front of MyOfis).
   - `PacketList`:
     - a fixed, made-up capture (DNS query/answer, TCP handshake, HTTP GET, an ARP) shown like Wireshark: number,
       time, source, destination, protocol, info;
     - click a row to see its layers as a tree;
     - a filter box that supports a few display filters (`dns`, `tcp`, `arp`, `ip.addr == x`), parsed by a pure
       function with tests.
   - `LifeOfAPing` (capstone): a PC boots → DHCP → `ping google.com` → DNS → ARP for the gateway → NAT at the
     router → across the internet → the reply back through NAT → the reply on screen. It reuses the visuals of the
     smaller animations; about 15 steps.
3. **Cheat sheets** `/learn/cheats`. Data in `apps/web/src/learn/network/cheats.ts`, with a print style (one sheet
   per page, no nav):
   - well-known ports (20/21, 22, 23, 25, 53, 67/68, 69, 80, 110, 123, 143, 161/162, 179, 389, 443, 445, 514, 587,
     636, 993, 995, 1812/1813, 3389), TCP/UDP each;
   - the CIDR table /8–/32 (generated from `subnet.ts`, not typed by hand);
   - Windows and Linux network commands;
   - the OSI layers with their PDU, devices and protocols.

## Rules and checks
The same as 090/091. Every port number and protocol fact must be right (Claude checks against IANA and RFCs).
Screenshots: each animation part-way through, `LifeOfAPing` at 3 points, a cheat sheet and its print preview.
`092-report.md`, then `bun run verify --task 092`.

**Prompt for Gemini:**
```
Read tasks/gemini/092-learn-network-level2.md and docs/learn/network-roadmap.md in the MyOfis repo and do the whole
task on top of 090–091. Pure logic with tests. Facts correct and sourced. Typecheck, tests, build, screenshots
(desktop + 390, light + dark) outside the repo, 092-report.md, `bun run verify --task 092`. Do not git commit.
```
