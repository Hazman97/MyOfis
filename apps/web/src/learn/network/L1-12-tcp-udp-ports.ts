import type { Lesson } from "../types.ts";

export const L1_12: Lesson = {
  id: "L1-12-tcp-udp-ports",
  level: 1,
  title: "TCP vs UDP, 3-Way Handshake & Nombor Port",
  minutes: 15,
  summary: "Perbezaan TCP vs UDP, 3-way handshake (SYN/SYN-ACK/ACK), sliding window & retransmission, FIN close, dan port terkenal CCNA.",
  blocks: [
    {
      type: "hook",
      text: "Kenapa muat turun fail dan laman web guna **TCP**, tetapi panggilan video Zoom dan game online guna **UDP**?",
    },
    {
      type: "analogy",
      title: "Pos Berdaftar vs Poskad Biasa",
      text: "**TCP** ibarat menghantar dokumen kontrak secara **pos berdaftar dengan resit terima**: sebelum hantar, kedua-dua pihak bersalaman (**3-Way Handshake**), setiap sampul bernombor (**Sequence Number**), dan jika satu sampul hilang, ia dihantar semula. **UDP** pula ibarat melontar **poskad** terus-menerus — sangat pantas tanpa menunggu resit, sesuai untuk suara/video masa nyata di mana menunggu paket lama hanya buat suara tersekat!",
    },
    {
      type: "text",
      heading: "Nombor Port (0 – 65535) — Alamat Aplikasi",
      md: [
        "Jika alamat IP mengenal pasti **komputer**, maka **nombor port (16-bit, `0–65535`)** mengenal pasti **aplikasi atau servis** di dalam komputer tersebut (gabungan `IP:Port` dipanggil **socket**):",
        "",
        "- **Well-Known Ports (`0 – 1023`):** Servis piawai seperti HTTP (80), HTTPS (443), SSH (22), DNS (53).",
        "- **Registered Ports (`1024 – 49151`):** Aplikasi seperti RDP (3389), PostgreSQL (5432), MyOfis (8787).",
        "- **Dynamic / Ephemeral Ports (`49152 – 65535`):** Port sumber sementara yang dipilih secara rawak oleh sistem operasi client untuk setiap **sambungan (connection)** keluar!",
      ].join("\n"),
    },
    {
      type: "figure",
      component: "TcpHandshake",
      caption: "Tekan Main untuk lihat TCP 3-Way Handshake, penghantaran semula segment yang hilang dalam sliding window, dan penutupan FIN/ACK. Klik butang 'Tunjuk UDP' untuk perbandingan sebelah-menyebelah.",
    },
    {
      type: "compare",
      left: "TCP (RFC 9293)",
      right: "UDP (RFC 768)",
      rows: [
        { topic: "Sambungan", left: "Connection-oriented (3-Way Handshake SYN/SYN-ACK/ACK)", right: "Connectionless (terus hantar tanpa handshake)" },
        { topic: "Kebolehpercayaan", left: "Terjamin: ACK, Sequence Number & Retransmission", right: "Best-effort: tiada ACK, tiada hantar semula" },
        { topic: "Kawalan aliran", left: "Ada (Sliding Window / Flow & Congestion Control)", right: "Tiada" },
        { topic: "Saiz Header", left: "20 byte (minimum)", right: "8 byte (sangat ringan & pantas)" },
        { topic: "Contoh Kegunaan", left: "HTTP/HTTPS, SSH, SMTP, FTP, SQL", right: "DNS query, DHCP, VoIP, Video call, SNMP, NTP, WireGuard" },
      ],
    },
    {
      type: "table",
      title: "Port Terkenal Wajib Hafal (CCNA & Kerja Harian)",
      head: ["Port", "Protokol L4", "Servis", "Fungsi Ringkas"],
      rows: [
        ["20 / 21", "TCP", "FTP", "Pemindahan fail (21 control, 20 data — tidak disulitkan)"],
        ["22", "TCP", "SSH / SFTP", "Akses CLI & pindah fail yang disulitkan"],
        ["23", "TCP", "Telnet", "Akses CLI teks biasa (elak guna dalam produksi!)"],
        ["25", "TCP", "SMTP", "Menghantar e-mel antara pelayan"],
        ["53", "UDP & TCP", "DNS", "UDP untuk query biasa; TCP untuk zone transfer / balasan besar"],
        ["67 / 68", "UDP", "DHCP", "67 server, 68 client — agihan IP automatik"],
        ["80 / 443", "TCP", "HTTP / HTTPS", "Web biasa (80) & web disulitkan TLS (443)"],
        ["123", "UDP", "NTP", "Penyelarasan jam rangkaian"],
        ["161 / 162", "UDP", "SNMP", "Pemantauan peranti rangkaian (161 poll, 162 trap)"],
        ["3389", "TCP / UDP", "RDP", "Remote Desktop Windows"],
      ],
    },
    {
      type: "realworld",
      text: "Di PC kau, **MyOfis Hub** (PM2 produksi) mendengar pada **TCP 8788** (manakala `8787` hanyalah lalai semasa `bun run dev`), **Tailscale / WireGuard** berjalan atas **UDP 41641** supaya tunnel kekal pantas, dan **Cloudflare Tunnel (`cloudflared`)** membuka sambungan keluar ke edge Cloudflare pada **port 7844** (TCP untuk HTTP/2, UDP untuk QUIC) — sebab itu kau tak perlu buka port forwarding pada router pejabat!",
    },
    {
      type: "lab",
      title: "Lab Mini: Lihat Sambungan TCP Aktif di PC Kau",
      steps: [
        {
          do: "Buka PowerShell dan jalankan `netstat -ano | Select-String ESTABLISHED | Select-Object -First 10`.",
          expect: "Kau akan nampak alamat tempatan dengan port ephemeral tinggi (`49xxx–65xxx`) disambungkan ke port destinasi `443` (HTTPS) pada status `ESTABLISHED`.",
        },
        {
          do: "Cuba klik butang **Tunjuk UDP sebelah-menyebelah** dalam animasi `TcpHandshake` di atas dan gerak ke **Langkah 4 & Langkah 5**.",
          expect: "Di Langkah 4 kelihatan Seg 2 hilang dan server balas ACK=201; di Langkah 5 TCP menghantar semula (retransmit) Seg 2 supaya semua 300 byte lengkap, manakala UDP membiarkannya berlalu demi kelajuan.",
        },
      ],
    },
    {
      type: "mistake",
      items: [
        "Menyangka DNS hanya guna UDP — **DNS guna UDP 53 untuk query biasa**, tetapi menggunakan **TCP 53** untuk *zone transfer* dan respons melebihi had saiz UDP (EDNS).",
        "Keliru urutan 3-Way Handshake: urutan tepat ialah **`SYN` → `SYN-ACK` → `ACK`** (bukan SYN → ACK → FIN).",
        "Menganggap UDP 'buruk' kerana tidak boleh dipercayai — sebenarnya untuk VoIP, gaming, dan VPN (WireGuard), mengelakkan *TCP-over-TCP* dan kelewatan retransmission menjadikan UDP pilihan terbaik!",
      ],
    },
    {
      type: "quiz",
      questions: [
        {
          id: "q1",
          kind: "single",
          prompt: "Apakah urutan mesej yang tepat untuk **TCP 3-Way Handshake**?",
          options: [
            { label: "SYN → ACK → FIN", explain: "FIN ialah untuk menutup sambungan, bukan memulakannya." },
            { label: "SYN → SYN-ACK → ACK", explain: "Betul! Client hantar SYN, Server balas SYN-ACK, Client sahkan dengan ACK." },
            { label: "ACK → SYN → SYN-ACK", explain: "Sambungan sentiasa dimulakan dengan SYN." },
            { label: "HELLO → SYN → OK", explain: "Tiada flag HELLO/OK dalam header TCP." },
          ],
          answer: 1,
        },
        {
          id: "q2",
          kind: "single",
          prompt: "Servis manakah yang menggunakan **UDP** untuk kelajuan dan overhead rendah?",
          options: [
            { label: "SSH (22)", explain: "SSH memerlukan kebolehpercayaan dan susunan tepat → TCP." },
            { label: "HTTPS (443)", explain: "HTTPS (HTTP/1.1 & HTTP/2) berjalan atas TCP (HTTP/3 guna QUIC atas UDP)." },
            { label: "DHCP (67/68) dan NTP (123)", explain: "Tepat! DHCP dan NTP kedua-duanya berjalan di atas UDP." },
            { label: "SMTP (25)", explain: "SMTP berjalan di atas TCP." },
          ],
          answer: 2,
        },
        {
          id: "q3",
          kind: "text",
          prompt: "Apakah nombor port piawai untuk **SSH**?",
          placeholder: "Contoh: 22",
          accept: ["22", "port 22", "tcp 22", "tcp/22"],
          explain: "SSH menggunakan TCP port 22 (Telnet yang tidak disulitkan ialah port 23).",
        },
      ],
    },
    {
      type: "interview",
      lines: [
        {
          en: "TCP establishes a session with a SYN, SYN-ACK, ACK three-way handshake and guarantees ordered delivery through sequence numbers, acknowledgements, and retransmissions.",
          ms: "TCP membina sesi melalui 3-way handshake SYN, SYN-ACK, ACK dan menjamin penghantaran tersusun melalui sequence number, pengesahan ACK, dan penghantaran semula.",
        },
        {
          en: "UDP skips the handshake and retransmissions with an 8-byte header, making it ideal for latency-sensitive traffic like VoIP, DNS lookups, and WireGuard tunnels.",
          ms: "UDP melangkau handshake dan retransmission dengan header 8 byte, menjadikannya ideal untuk trafik sensitif latensi seperti VoIP, carian DNS, dan tunnel WireGuard.",
        },
      ],
    },
  ],
  cards: [
    { id: "L1-12-c1", front: "TCP 3-Way Handshake", back: "1) SYN  →  2) SYN-ACK  →  3) ACK (connection becomes ESTABLISHED).", hint: "3 langkah" },
    { id: "L1-12-c2", front: "TCP vs UDP header size", back: "TCP minimum 20 bytes; UDP fixed 8 bytes.", hint: "20 vs 8" },
    { id: "L1-12-c3", front: "Well-known ports: SSH, Telnet, DNS, HTTP, HTTPS", back: "SSH=22, Telnet=23, DNS=53 (UDP/TCP), HTTP=80, HTTPS=443.", hint: "Wajib hafal" },
    { id: "L1-12-c4", front: "DHCP & NTP ports and L4 protocol", back: "DHCP = UDP 67/68; NTP = UDP 123.", hint: "Kedua-duanya UDP" },
    { id: "L1-12-c5", front: "Ephemeral port range (IANA)", back: "49152 – 65535 (used as temporary client source ports).", hint: "Port sumber client" },
  ],
  sources: [
    { label: "RFC 9293 — Transmission Control Protocol (TCP)", url: "https://datatracker.ietf.org/doc/html/rfc9293" },
    { label: "RFC 768 — User Datagram Protocol (UDP)", url: "https://datatracker.ietf.org/doc/html/rfc768" },
    { label: "IANA — Service Name and Transport Protocol Port Number Registry", url: "https://www.iana.org/assignments/service-names-port-numbers/service-names-port-numbers.xhtml" },
  ],
};
