import type { Lesson } from "../types.ts";

export const L1_11: Lesson = {
  id: "L1-11-ipv6-basics",
  level: 1,
  title: "IPv6 Asas: Format, Pemendekan, Jenis Alamat, SLAAC & EUI-64",
  minutes: 16,
  summary: "Struktur IPv6 128-bit, dua peraturan pemendekan RFC 5952, jenis alamat (GUA, ULA, Link-Local, Multicast), SLAAC, dan EUI-64.",
  blocks: [
    {
      type: "hook",
      text: "IPv4 hanya ada 4.29 bilion alamat — sudah habis! Bagaimana IPv6 selesaikan masalah ini, dan kenapa alamat seperti `2001:db8::1` nampak begitu pendek walaupun panjangnya 128 bit?",
    },
    {
      type: "analogy",
      title: "Nombor Telefon Global Tanpa Kongsi",
      text: "IPv6 mempunyai **128 bit** (`3.4 × 10^38` alamat — cukup untuk memberikan trilion alamat kepada setiap butir pasir di bumi!). Oleh itu peranti boleh mendapat alamat global sendiri tanpa perlu bergantung pada NAT, dan ia menggunakan dua helah pemendekan supaya manusia mudah membacanya.",
    },
    {
      type: "text",
      heading: "Format 128-Bit & 2 Peraturan Pemendekan (RFC 5952)",
      md: [
        "Alamat IPv6 ditulis sebagai **8 kumpulan (hextet)** yang dipisahkan tanda kolon `:`, di mana setiap kumpulan mempunyai **4 digit hexadecimal (16 bit)**: `8 × 16 = 128 bit`.",
        "",
        "### 2 Peraturan Pemendekan IPv6:",
        "1. **Buang sifar di depan (leading zeros) dalam setiap kumpulan:** `0db8` → `db8`, `0000` → `0`, `001a` → `1a`. (**Jangan** buang sifar di belakang — `0100` jadi `100`, bukan `1`!)",
        "2. **Ganti satu blok `0` berturutan terpanjang dengan `::` (HANYA SEKALI dalam satu alamat):**",
        "   - Penuh: `2001:0db8:0000:0000:0000:0000:0000:0001`",
        "   - Selepas Peraturan 1: `2001:db8:0:0:0:0:0:1`",
        "   - Selepas Peraturan 2: **`2001:db8::1`**",
        "",
        "### SLAAC & EUI-64 (Pengalamatan Automatik)",
        "- **SLAAC (Stateless Address Autoconfiguration — RFC 4862):** Router menghantar **Router Advertisement (RA)** yang mengandungi prefix `/64` rangkaian. Host menjana sendiri **64-bit Interface ID** tanpa perlu DHCPv6 server!",
        "- **EUI-64:** Salah satu cara menjana 64-bit Interface ID daripada 48-bit MAC: (1) belah MAC di tengah dan selitkan **`FFFE`**, (2) **songsangkan bit ke-7** (Universal/Local bit — contoh `00` menjadi `02`). OS moden biasanya guna alamat rawak privasi (RFC 8981) untuk trafik keluar, manakala Cisco IOS sering guna EUI-64.",
      ].join("\n"),
    },
    {
      type: "table",
      title: "Jenis Alamat IPv6 yang Wajib Hafal untuk CCNA",
      head: ["Jenis Alamat", "Prefix", "Padanan IPv4 / Kegunaan"],
      rows: [
        ["Global Unicast (GUA)", "2000::/3 (kini 2xxx / 3xxx)", "Public IPv4 — boleh dihalakan di internet global"],
        ["Unique Local (ULA)", "fc00::/7 (biasa fd00::/8)", "Private IPv4 (RFC 1918) — kegunaan dalaman organisasi"],
        ["Link-Local", "fe80::/10", "Wajib ada pada setiap interface IPv6; hanya sah dalam 1 pautan (tidak rentas router)"],
        ["Multicast", "ff00::/8", "Menggantikan Broadcast! `ff02::1` = semua node, `ff02::2` = semua router"],
        ["Loopback", "::1/128", "Padanan `127.0.0.1`"],
        ["Unspecified", "::/128", "Padanan `0.0.0.0` (semasa boot / DAD)"],
      ],
    },
    {
      type: "realworld",
      text: "ISP fiber Malaysia seperti Unifi dan TIME semakin aktif mengedarkan **IPv6 GUA** (`2001:e68:...` atau `2400:...`) secara **dual-stack** bersama IPv4. Bila kau jalankan `ipconfig` di PC Windows, perhatikan alamat yang bermula dengan `fe80::` — itu **Link-Local** yang dijana automatik walaupun ISP tiada IPv6!",
    },
    {
      type: "lab",
      title: "Lab Mini: Semak Alamat IPv6 & Uji Loopback `::1`",
      steps: [
        {
          do: "Jalankan `ipconfig` di PowerShell dan cari baris `Link-local IPv6 Address`.",
          expect: "Ia sentiasa bermula dengan `fe80::` — setiap interface IPv6 aktif mesti mempunyai alamat link-local.",
        },
        {
          do: "Jalankan `ping ::1`.",
          expect: "Balasan `<1ms` daripada loopback IPv6 (`::1`).",
        },
      ],
    },
    {
      type: "mistake",
      items: [
        "Menggunakan `::` **dua kali** dalam satu alamat (contoh `2001::db8::1`) — **TIDAK SAH!** Kerana penerima tak tahu berapa banyak kumpulan sifar di setiap `::`.",
        "Membuang **trailing zeros** (sifar di hujung): `2001:0db8:0100::1` → `2001:db8:100::1`, **BUKAN** `2001:db8:1::1`!",
        "Menyangka IPv6 mempunyai alamat Broadcast — **IPv6 TIADA broadcast**; semua fungsi seperti ARP menggunakan **Multicast** (`ff02::...`).",
      ],
    },
    {
      type: "quiz",
      questions: [
        {
          id: "q1",
          kind: "text",
          prompt: "Pendekkan alamat IPv6 ini mengikut peraturan RFC 5952: `2001:0db8:0000:0000:0000:0000:0000:0042`",
          placeholder: "Contoh: 2001:db8::42",
          accept: ["2001:db8::42"],
          explain: "Buang leading zeros (`0db8` → `db8`, `0042` → `42`) dan gantikan lima kumpulan `0000` berturutan dengan `::` → `2001:db8::42`.",
        },
        {
          id: "q2",
          kind: "single",
          prompt: "Prefix manakah yang menandakan alamat **IPv6 Link-Local**?",
          options: [
            { label: "2000::/3", explain: "Itu Global Unicast Address (GUA)." },
            { label: "fc00::/7", explain: "Itu Unique Local Address (ULA)." },
            { label: "fe80::/10", explain: "Tepat! Setiap interface IPv6 menjana alamat Link-Local dalam fe80::/10." },
            { label: "ff00::/8", explain: "Itu julat Multicast IPv6." },
          ],
          answer: 2,
        },
        {
          id: "q3",
          kind: "single",
          prompt: "Dalam penjanaan Interface ID **EUI-64** daripada MAC `00:11:22:33:44:55`, apakah dua langkah yang dilakukan?",
          options: [
            { label: "Tambah 0000 di hujung dan tukar ke decimal", explain: "Salah — EUI-64 menyelitkan FFFE di tengah." },
            { label: "Selitkan FFFE di tengah dan songsangkan bit ke-7 (00 → 02)", explain: "Betul! Hasilnya menjadi `0211:22ff:fe33:4455`." },
            { label: "Gunakan alamat IPv4 sebagai 32 bit terakhir", explain: "Itu bukan EUI-64." },
            { label: "Ulang MAC dua kali menjadi 96 bit", explain: "EUI-64 menghasilkan tepat 64 bit." },
          ],
          answer: 1,
        },
      ],
    },
    {
      type: "interview",
      lines: [
        {
          en: "IPv6 uses 128-bit hexadecimal addresses, eliminates broadcast in favour of multicast, and replaces ARP with ICMPv6 Neighbor Discovery.",
          ms: "IPv6 menggunakan alamat hexadecimal 128-bit, menghapuskan broadcast dan menggantikannya dengan multicast, serta menggantikan ARP dengan ICMPv6 Neighbor Discovery.",
        },
        {
          en: "With SLAAC, hosts learn the /64 network prefix from a router advertisement and self-generate their 64-bit interface ID without requiring a DHCPv6 server.",
          ms: "Dengan SLAAC, host mempelajari prefix /64 daripada router advertisement dan menjana sendiri 64-bit interface ID tanpa memerlukan pelayan DHCPv6.",
        },
      ],
    },
  ],
  cards: [
    { id: "L1-11-c1", front: "IPv6 shortening rules (RFC 5952)", back: "1) Drop leading zeros per hextet. 2) Replace the longest run of all-zero hextets with `::` (at most ONCE).", hint: ":: sekali sahaja" },
    { id: "L1-11-c2", front: "IPv6 Global Unicast (GUA) prefix", back: "2000::/3 (publicly routable)", hint: "2xxx / 3xxx" },
    { id: "L1-11-c3", front: "IPv6 Link-Local prefix", back: "fe80::/10 (mandatory on every IPv6 interface, local link only)", hint: "fe80::" },
    { id: "L1-11-c4", front: "IPv6 Unique Local (ULA) & Multicast prefixes", back: "ULA: fc00::/7 (fd00::/8) · Multicast: ff00::/8 (ff02::1 all nodes, ff02::2 all routers)", hint: "ULA vs Multicast" },
    { id: "L1-11-c5", front: "EUI-64 transformation", back: "Split 48-bit MAC in half, insert FFFE in the middle, and flip the 7th bit (U/L bit).", hint: "FFFE + flip bit ke-7" },
  ],
  sources: [
    { label: "RFC 4291 — IP Version 6 Addressing Architecture", url: "https://datatracker.ietf.org/doc/html/rfc4291" },
    { label: "RFC 5952 — A Recommendation for IPv6 Address Text Representation", url: "https://datatracker.ietf.org/doc/html/rfc5952" },
    { label: "RFC 4862 — IPv6 Stateless Address Autoconfiguration (SLAAC)", url: "https://datatracker.ietf.org/doc/html/rfc4862" },
  ],
};
