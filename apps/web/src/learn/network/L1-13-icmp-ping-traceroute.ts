import type { Lesson } from "../types.ts";

export const L1_13: Lesson = {
  id: "L1-13-icmp-ping-traceroute",
  level: 1,
  title: "ICMP, Ping & Traceroute (TTL Expiry)",
  minutes: 12,
  summary: "Bagaimana ICMP menguji sambungan (Echo Request/Reply), fungsi TTL menghalang routing loop, dan helah pintar di sebalik tracert/traceroute.",
  blocks: [
    {
      type: "hook",
      text: "Bagaimana `tracert 1.1.1.1` boleh senaraikan setiap router di antara PC kau hingga ke pelayan Cloudflare sedangkan router-router itu tidak pernah memberitahu lokasinya terlebih dahulu?",
    },
    {
      type: "analogy",
      title: "Surat dengan Had Bilangan Stesen (TTL)",
      text: "Bayangkan setiap paket IP mempunyai tiket nyawa (**TTL — Time To Live**). Setiap kali melalui satu router, nyawa itu ditolak 1. Apabila nyawa menjadi **0**, router gugurkan paket itu dan menghantar poskad pulang: *'Maaf, surat kau mati di stesen saya (Router X)!'* **Traceroute** sengaja menghantar paket dengan `TTL=1`, kemudian `TTL=2`, `TTL=3`, dan seterusnya untuk memaksa setiap router di sepanjang jalan memperkenalkan dirinya!",
    },
    {
      type: "text",
      heading: "ICMP (RFC 792) — Alat Diagnostik Layer 3",
      md: [
        "**ICMP (Internet Control Message Protocol)** beroperasi di **Layer 3** (terus di atas IPv4, protokol IP nombor 1 — tiada nombor port TCP/UDP!) untuk melaporkan ralat dan menguji ketersambungan:",
        "",
        "- **Ping:** Menghantar **ICMP Type 8 (Echo Request)** dan menunggu **ICMP Type 0 (Echo Reply)**. Mengukur ketersambungan dua hala, **RTT (latency)**, dan **packet loss**.",
        "- **ICMP Type 11 (Time Exceeded):** Dihantar oleh router apabila medan **TTL** paket jatuh kepada `0`. Ini menghalang paket daripada berpusing selama-lamanya dalam *routing loop*, dan inilah mekanisme yang digunakan oleh **`tracert`** (Windows) dan **`traceroute`** (Linux/macOS).",
        "- **ICMP Type 3 (Destination Unreachable):** Router atau host memberitahu bahawa rangkaian, host, atau port tidak dapat dicapai (contoh: *Network Unreachable*, *Host Unreachable*, *Port Unreachable*).",
        "",
        "> **Perbezaan Windows vs Linux/Cisco:** Windows `tracert` menghantar probe **ICMP Echo Request**, manakala Linux/Cisco `traceroute` secara lalai menghantar probe **UDP** ke port tinggi (`33434+`) dan berhenti apabila destinasi membalas *ICMP Port Unreachable*.",
      ].join("\n"),
    },
    {
      type: "figure",
      component: "TracerouteTtl",
      caption: "Ikuti bagaimana probe TTL=1 tamat di R1, TTL=2 di R2, TTL=3 di R3, TTL=4 di R4, dan TTL=5 akhirnya sampai ke 1.1.1.1 — membina output tracert baris demi baris.",
    },
    {
      type: "realworld",
      text: "Apabila pelanggan atau rakan sekerja kata 'internet lambat', `tracert -d 1.1.1.1` terus mendedahkan di **hop mana** latensi mula melambung: jika Hop 1 (router pejabat) sudah 80 ms, masalah di Wi-Fi/LAN kau; jika Hop 1–2 cuma 2 ms tetapi Hop 5 melompat ke 200 ms, masalahnya di rangkaian ISP atau antarabangsa!",
    },
    {
      type: "lab",
      title: "Lab Mini: Jalankan Ping & Tracert Sebenar",
      steps: [
        {
          do: "Buka PowerShell dan jalankan `ping -n 4 1.1.1.1`.",
          expect: "Lihat `time=...ms`, `TTL=...`, dan `Lost = 0 (0% loss)`.",
        },
        {
          do: "Jalankan `tracert -d -h 8 1.1.1.1` (`-d` melangkau carian DNS supaya jauh lebih laju).",
          expect: "Hop 1 ialah Default Gateway kau, diikuti hop ISP hingga ke `1.1.1.1`. Jika nampak `* * *` pada satu hop tetapi hop seterusnya berjaya, router di hop itu cuma menyekat balasan ICMP Time Exceeded — bukan bermakna laluan putus!",
        },
      ],
    },
    {
      type: "mistake",
      items: [
        "Panik apabila melihat `* * * Request timed out` pada satu hop tengah dalam `tracert` — jika hop selepasnya berjaya sampai ke destinasi, itu cuma bermakna router tengah tersebut mempunyai polisi firewall yang menyekat balasan ICMP, **bukan packet loss sebenar**!",
        "Menyangka `ping` gagal bermakna server mati — banyak firewall (termasuk Windows Firewall lalai) menyekat ICMP Echo Request walaupun servis HTTPS (port 443) masih hidup.",
        "Menganggap ICMP berada di Layer 4 — **ICMP ialah protokol Layer 3** dan tidak mempunyai nombor port.",
      ],
    },
    {
      type: "quiz",
      questions: [
        {
          id: "q1",
          kind: "single",
          prompt: "Apakah mesej ICMP yang dihantar oleh router apabila nilai **TTL** sesuatu paket menjadi 0?",
          options: [
            { label: "ICMP Echo Reply (Type 0)", explain: "Echo Reply ialah balasan kepada ping." },
            { label: "ICMP Time Exceeded (Type 11)", explain: "Tepat! Router menggugurkan paket dan menghantar ICMP Type 11 Time Exceeded — asas kepada traceroute." },
            { label: "ICMP Redirect (Type 5)", explain: "Redirect ialah cadangan gateway lebih baik." },
            { label: "TCP RST", explain: "TCP RST ialah Layer 4 TCP, bukan ICMP." },
          ],
          answer: 1,
        },
        {
          id: "q2",
          kind: "single",
          prompt: "Dalam output `tracert 1.1.1.1`, Hop 3 memaparkan `* * *`, tetapi Hop 4 dan Hop 5 (1.1.1.1) membalas dengan 15 ms. Apakah maksudnya?",
          options: [
            { label: "Kabel di Hop 3 putus sepenuhnya", explain: "Jika putus, Hop 4 dan 5 tidak akan menerima paket." },
            { label: "Router di Hop 3 menyekat atau tidak membalas ICMP Time Exceeded, tetapi tetap meneruskan trafik", explain: "Betul! Sangat biasa pada router core ISP." },
            { label: "DNS server PC kau rosak", explain: "Masalah DNS akan menghalang resolusi nama sebelum tracert bermula." },
            { label: "TTL terlalu kecil untuk Hop 3", explain: "Hop 3 menerima TTL=3 yang cukup untuk sampai kepadanya." },
          ],
          answer: 1,
        },
        {
          id: "q3",
          kind: "single",
          prompt: "Apakah tujuan asal medan **TTL (Time To Live)** dalam header IPv4?",
          options: [
            { label: "Mengukur kelajuan internet dalam Mbps", explain: "TTL ialah kiraan hop, bukan kelajuan." },
            { label: "Menghalang paket daripada berpusing tanpa henti dalam routing loop", explain: "Tepat! Setiap router menolak 1 daripada TTL; pada 0, paket digugurkan." },
            { label: "Menyulitkan data paket IP", explain: "TTL tidak berkaitan dengan penyulitan." },
            { label: "Menentukan nombor port destinasi", explain: "Port berada di Layer 4 TCP/UDP." },
          ],
          answer: 1,
        },
      ],
    },
    {
      type: "interview",
      lines: [
        {
          en: "Traceroute discovers each hop by sending probes with incrementing TTL values starting at 1, causing each router along the path to reply with ICMP Time Exceeded.",
          ms: "Traceroute menemui setiap hop dengan menghantar probe bernilai TTL menaik bermula dari 1, menyebabkan setiap router di sepanjang laluan membalas ICMP Time Exceeded.",
        },
        {
          en: "If a single intermediate hop shows asterisks in traceroute while subsequent hops succeed with low latency, that router is simply rate-limiting or blocking ICMP control-plane replies.",
          ms: "Jika satu hop pertengahan memaparkan bintang dalam traceroute manakala hop berikutnya berjaya dengan latensi rendah, router itu cuma mengehadkan atau menyekat balasan ICMP control-plane.",
        },
      ],
    },
  ],
  cards: [
    { id: "L1-13-c1", front: "Ping ICMP message types", back: "Type 8 = Echo Request, Type 0 = Echo Reply (Layer 3, no TCP/UDP port).", hint: "8 tanya, 0 jawab" },
    { id: "L1-13-c2", front: "How does Traceroute work?", back: "Sends probes with TTL=1, 2, 3… so each router decrements TTL to 0 and replies with ICMP Type 11 (Time Exceeded).", hint: "TTL naik satu per satu" },
    { id: "L1-13-c3", front: "What does `* * *` on a middle traceroute hop mean?", back: "That router dropped or rate-limited ICMP replies, but still forwarded traffic (not an outage if later hops respond).", hint: "Firewall / CoPP" },
    { id: "L1-13-c4", front: "Primary purpose of IPv4 TTL", back: "Prevent packets from circulating infinitely in a Layer 3 routing loop (decremented by 1 at every router).", hint: "Elak routing loop" },
  ],
  sources: [
    { label: "RFC 792 — Internet Control Message Protocol (ICMP)", url: "https://datatracker.ietf.org/doc/html/rfc792" },
    { label: "RFC 1812 §4.3.3 — Requirements for IP Version 4 Routers (ICMP)", url: "https://datatracker.ietf.org/doc/html/rfc1812#section-4.3.3" },
    { label: "Microsoft Learn — tracert command reference", url: "https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/tracert" },
  ],
};
