# Task 098: Belajar · Level 10 "Dunia sebenar Malaysia": other vendors, Linux, ISP, jobs

**Needs 095 reviewed first.** Read `docs/learn/network-roadmap.md` (section "Additions 2026-12-10").

The syllabus so far follows Cisco. In Malaysian SMEs, ISPs and telcos the owner will also meet MikroTik,
Fortinet, Huawei and Ubiquiti, plus a lot of Linux. This level covers that, and the local job market.

## Build
1. **A new Level 10** in the track index: "Dunia sebenar (Malaysia)". Lessons, same format as the others:
   - 10-1 MikroTik RouterOS:
     - Winbox vs CLI;
     - bridge, VLAN, DHCP server, NAT masquerade, firewall filter chains;
     - the MTCNA outline.
   - 10-2 Fortinet FortiGate:
     - policies, VDOM idea, SD-WAN, SSL-VPN vs IPsec;
     - NSE certification path (check the current names on Fortinet's site, which changed in 2024–2025, and cite it).
   - 10-3 Huawei VRP:
     - `system-view`, `display`, how its commands map to Cisco;
     - HCIA-Datacom.
   - 10-4 Ubiquiti UniFi: controller-based Wi-Fi and switching, common in offices.
   - 10-5 Linux networking 1:
     - `ip addr/route/link`, `ss`, `ping`/`tracepath`, `dig`;
     - `/etc/hosts`, `resolv.conf`/systemd-resolved;
     - NetworkManager vs netplan.
   - 10-6 Linux networking 2:
     - `nftables`/`iptables` basics;
     - `tcpdump`;
     - bridges and VLAN interfaces;
     - the iRIV as an example (an mDNS name, a service listening on a port).
   - 10-7 ISP & fibre di Malaysia:
     - GPON/ONT;
     - PPPoE;
     - internet on a tagged VLAN (TM Unifi uses VLAN 500 for internet — cite a source);
     - static IP vs dynamic, CGNAT;
     - why port forwarding may not work, and why tunnels (Cloudflare, Tailscale) get around it.
   - 10-8 Pasaran kerja:
     - roles (helpdesk → NOC L1/L2 → network engineer → senior/architect);
     - where the jobs are (telcos, ISPs, data centres, system integrators, banks);
     - which certs are asked for (CCNA, NSE, MTCNA, HCIA, then CCNP);
     - how to read a job ad.

     Salaries only as ranges, with a cited, dated source; otherwise leave them out.
2. Each vendor lesson has a "Cisco ↔ vendor" command table (a `compare` block), and the cheat sheets gain a
   "Vendor lain" section built from those tables.
3. Add 10-x cards and quiz questions; tag mock-bank questions as non-CCNA so `buildExam` leaves them out.

## Rules and checks
The same as before. Vendor commands must be real for current versions (RouterOS 7, FortiOS 7.x, VRP 8) and sourced
from the vendors' docs. Screenshots of two lessons and the vendor cheat sheet. `098-report.md`, then
`bun run verify --task 098`.

**Prompt for Gemini:**
```
Read tasks/gemini/098-learn-malaysia-vendors-linux.md and docs/learn/network-roadmap.md in the MyOfis repo and do
the whole task. Vendor commands real for current versions and sourced; salaries only with a dated source.
Typecheck, tests, build, screenshots (desktop + 390, light + dark) outside the repo, 098-report.md,
`bun run verify --task 098`. Do not git commit.
```
