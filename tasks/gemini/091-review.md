# Review 091: Belajar · Network Level 1 + Lab tools (Claude, 2026-12-23) — PASS with fixes

Works: every subnetting number in L1-6/L1-7/L1-8 recomputed by hand (worked examples, quiz answers, cards, labs) and
all correct; both VLSM examples reproduced exactly by `allocateVlsm`; 20,000 seeded drill questions checked against an
independent calculation with 0 wrong answers; `prefixForHosts` boundaries (62→/26, 63→/25, 127→/24, 255→/23),
`subnetInfo` at /0, /31, /32 and VLSM alignment/overflow are right. All 13 lessons have every required part and the ★
figures. L1-3, L1-5, L1-6, L1-10, L1-11 and EncapsulationStack / ArpExchange / TracerouteTtl have no fact errors.
Re-run: typecheck clean, `subnet.test.ts` + `learn.test.ts` 13 pass, web build OK.

Do the fixes below, then append "## Fixes after review" to `091-report.md` and run `bun run verify --task 091`.
Scope: only the files 091 created or changed. Do not start 092 until the owner says so.

## High
- **H1. Drill worked steps are wrong when the prefix is a multiple of 8** (`packages/shared/src/subnet.ts:260-266`,
  `magicNumberMeta`). For /24 (in the prefix pools, ~5% of IP questions; seed 18 is one) the learner reads
  "Oktet menarik: oktet ke-4 (nilai mask 0)", "Magic number = 256 − 0 = 1" and "Gandaan 1 terdekat ≤ 54 ialah 0".
  The answer is right, the steps are wrong and contradict L1-6. Fix: when `prefix % 8 === 0` (and prefix > 0), the
  interesting octet is the last full one: `octetIndex = prefix / 8 − 1`, `maskOctet = 255`, `blockSize = 1`, and the
  step text should say the block falls on an octet boundary (network = the address with the host octets zeroed). Add
  tests that check the **step text** for /8, /16, /24 and one normal prefix (e.g. /26), not just `steps.length`.

## Medium
- **M1. L1-12-tcp-udp-ports.ts:66, wrong ports for the owner's own setup.**
  - Cloudflare Tunnel (`cloudflared`) connects out to the Cloudflare edge on **port 7844** (TCP for http2, UDP for
    QUIC), not 443.
  - The owner's hub listens on **8788** (PM2); 8787 is only the `bun run dev` default. Say that.
- **M2. Wrong or mismatched sources.**
  - L1-13:126: RFC 1393 is "Traceroute Using an IP Option" (experimental), not the TTL method. Use RFC 792 (ICMP
    time exceeded) / RFC 1812 §4.3.3, or the Microsoft `tracert` doc.
  - L1-1:145: "Cisco — OSI Model Overview" links to the Cisco design-zone index, not an OSI page. Replace it with a
    real OSI source or remove it.
- **M3. Flashcards below the roadmap minimum of 4:** L1-8 (3 cards) and L1-10 (3 cards). Add at least one each.
- **M4. "Prefix terkecil" says the opposite of what you mean** (L1-7:37, L1-7:97, L1-7:116, and the doc comment at
  `subnet.ts:452`). /0 is the smallest prefix. Say "subnet terkecil (prefix paling panjang)" / "longest prefix".
- **M5. TcpHandshake.vue:45-61: sequence numbers go up by 1 per segment** (101, 102, 103, ACK=104). TCP counts
  bytes. Use byte offsets (e.g. 100-byte segments: Seq=101, 201, 301, ACK=401) and say so in the caption.

## Low
- **L1. Grading rejects some correct answers** (quiz `text` answers via `gradeQuiz`, and `checkDrillAnswer` at
  `subnet.ts:411`). Add these as accepted alternatives (do not loosen the grader for everything):
  - "192.168.10.128 /26" and "192.168.10.128 255.255.255.192" (L1-7 q1, L1-8 q1, and the drill's network answers);
  - "27" for "/27" (L1-7 q3); "300 s" / "300 saat" (L1-4 q3); "port 22" (L1-12 q3); "ip neighbor" (L1-9 q3).
- **L2.** `prefixForHosts(2**32)` returns 0 instead of throwing (`subnet.ts:460-466`); the `prefix < 0` throw is
  unreachable. Throw for host counts above 2^32 − 2. Test.
- **L3.** L1-9-arp.ts:28: Windows ARP entries last ~15–45 s (reachable time), Linux ~30 s plus stale time, not
  "beberapa minit". Cisco 4 hours is right.
- **L4.** L1-9-arp.ts:75: in IPv6 NDP the Neighbor Solicitation is solicited-node multicast but the Neighbor
  Advertisement reply is normally **unicast**.
- **L5.** L1-12:77-78: the lab says step 4 shows the recovery; the resend is step 5. L1-12:27: ephemeral ports are
  picked per **connection**, not per browser tab.
- **L6.** L1-4:21 heading says "3 Operasi Utama" but lists 4 (Learn, Forward, Flood, Filter).
- **L7.** MacLearning.vue aging caption: "meja" → "jadual".
- **L8.** L1-8:70: "sentiasa mula pada Broadcast sebelum + 1" holds only when allocating largest-first; add "dan
  sejajar dengan gandaan saiz blok".
- **L9.** SubnetVisualiser at /31: show "Tiada (point-to-point, RFC 3021)" instead of a broadcast address; /32 the
  same idea (single host).
