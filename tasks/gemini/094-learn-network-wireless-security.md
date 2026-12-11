# Task 094: Belajar · Network Levels 5–6 (Wireless & Security)

**Needs 093 reviewed first.** Read `docs/learn/network-roadmap.md` (Levels 5–6 and the animation table) and the
earlier code.

## Build
1. **14 lessons** `L5-*.ts` (5-1 … 5-6) and `L6-*.ts` (6-1 … 6-8). Lessons 6-5 (WireGuard & Tailscale) and 6-8
   (Zero Trust & Cloudflare Access) explain the owner's own setup in general terms only: what Tailscale and
   Cloudflare Access do and why. Never his IPs, tailnet names, domains or keys.
2. **Animations** on `AnimStepper`:
   - `WifiChannels`:
     - the 2.4 GHz band, channels 1–13 as 22 MHz-wide humps; pick channels for 3 APs and see the overlap turn red;
       1/6/11 do not overlap;
     - a 5 GHz view shows many 20/40/80 MHz channels.
   - `AclMatch`:
     - an extended ACL of 5 lines and a packet (src, dst, protocol, port);
     - each line lights up in turn until the first match (permit/deny), or the implicit `deny any` at the end;
     - a "build your own" mode: the owner orders the lines, and a pure evaluator (with tests) shows the result for
       a set of test packets.
   - `VpnTunnel`:
     - a packet from site A is wrapped (ESP header, encrypted payload, new outer IP header), crosses the internet
       (an onlooker sees only the outer header), and is unwrapped at site B;
     - a toggle compares it with WireGuard (UDP, one handshake).

## Rules and checks
The same as before. Security facts must be current (WPA3, TLS 1.3, IKEv2) and sourced. Screenshots of each
animation part-way through. `094-report.md`, then `bun run verify --task 094`.

**Prompt for Gemini:**
```
Read tasks/gemini/094-learn-network-wireless-security.md and docs/learn/network-roadmap.md in the MyOfis repo and
do the whole task on top of 090–093. Pure logic with tests. Facts correct and sourced; no owner IPs, domains or
keys in lessons. Typecheck, tests, build, screenshots (desktop + 390, light + dark) outside the repo,
094-report.md, `bun run verify --task 094`. Do not git commit.
```
