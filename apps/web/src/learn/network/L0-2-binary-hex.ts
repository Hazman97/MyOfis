import type { Lesson } from "../types.ts";

export const L0_2: Lesson = {
  id: "L0-2-binary-hex",
  level: 0,
  title: "Bit, byte, binary & hex",
  minutes: 12,
  summary: "Kenapa komputer guna 0 dan 1, cara tukar binary ↔ decimal ↔ hexadecimal, dan perbezaan Mbps vs MB/s.",
  blocks: [
    {
      type: "hook",
      text: "Kenapa langganan internet 100 Mbps hanya muat turun sekitar 12.5 MB/s — dan kenapa alamat MAC nampak pelik macam `A8:5E:45:10:0B:FF`?",
    },
    {
      type: "analogy",
      title: "8 Suis Lampu di Dinding",
      text: "Bayangkan ada 8 suis lampu berbaris. Setiap suis hanya ada dua keadaan: **OFF (0)** atau **ON (1)**. Itulah **bit**. Setiap suis ada nilai berganda dari kanan ke kiri: `1, 2, 4, 8, 16, 32, 64, 128`. Untuk buat nombor apa pun dari 0 hingga 255, kau cuma perlu hidupkan gabungan suis yang jumlahnya sama!",
    },
    {
      type: "text",
      heading: "Bit, Byte, Octet & Hexadecimal",
      md: [
        "Dalam rangkaian, setiap data akhirnya menjadi arus elektrik, cahaya, atau gelombang radio yang mewakili **0** dan **1**:",
        "",
        "- **Bit (b):** Unit terkecil — hanya `0` atau `1`. Kelajuan rangkaian sentiasa diukur dalam **bits per second (bps)** menggunakan awalan perpuluhan SI: `1 Mbps = 1,000,000 bps`, `1 Gbps = 1,000,000,000 bps`.",
        "- **Byte (B) / Octet:** Gabungan **8 bit**. Dalam dokumen RFC rangkaian, istilah **octet** sering digunakan supaya jelas ia tepat 8 bit. Satu octet boleh menyimpan nilai `0` hingga `255` (`2^8 = 256` kemungkinan).",
        "- **Nibble:** Gabungan **4 bit** (`0` hingga `15`), bersamaan tepat **1 digit hexadecimal (base-16)**: `0–9` diikuti `A=10, B=11, C=12, D=13, E=14, F=15`.",
        "",
        "Sebab itulah **1 byte (8 bit) = 2 digit hex** (`00` hingga `FF`). Ini menjadikan **hexadecimal** cara paling ringkas untuk menulis alamat **MAC** (48 bit = 12 digit hex) dan **IPv6** (128 bit = 32 digit hex).",
      ].join("\n"),
    },
    {
      type: "figure",
      component: "BinaryConverter",
      caption: "Cuba klik suis 8 bit di atas, taip nombor decimal atau hex, dan uji mod Cabar untuk mahir tukar binary dengan pantas.",
    },
    {
      type: "table",
      title: "Unit penting dalam rangkaian (wajib hafal untuk CCNA)",
      head: ["Konsep", "Saiz bit", "Format biasa", "Contoh"],
      rows: [
        ["1 Byte / Octet", "8 bit", "Decimal 0–255 / 2 digit hex", "168 = 10101000 = A8"],
        ["IPv4 Address", "32 bit (4 octet)", "Dotted decimal", "192.168.1.10"],
        ["MAC Address", "48 bit (6 octet)", "12 digit hexadecimal", "A8:5E:45:10:0B:FF"],
        ["IPv6 Address", "128 bit", "8 kumpulan × 4 digit hex", "2001:0db8::1"],
        ["Mbps vs MB/s", "1 Byte = 8 bit", "Bahagi 8 untuk tukar ke MB/s", "100 Mbps ÷ 8 = 12.5 MB/s"],
      ],
    },
    {
      type: "realworld",
      text: "Bila kau tengok kelajuan internet rumah atau pejabat dalam Speedtest (contoh 300 Mbps), itu dalam **megabits per second**. Jadi kalau fail video di MyOfis dimuat turun sekitar ~35 MB/s, itu sebenarnya sudah menghampiri kelajuan penuh talian 300 Mbps (`300 ÷ 8 = 37.5 MB/s`).",
    },
    {
      type: "lab",
      title: "Lab Mini: Latihan pantas Binary & Hex",
      steps: [
        {
          do: "Gunakan suis interaktif di atas untuk membentuk nombor `192`, `168`, dan `255`.",
          expect: "`192 = 11000000 (C0)`, `168 = 10101000 (A8)`, `255 = 11111111 (FF)`.",
        },
        {
          do: "Klik butang **Cabar** pada BinaryConverter dan cuba selesaikan 3 nombor rawak berturut-turut tanpa kalkulator.",
          expect: "Kau dapat kenal nilai tempat `128, 64, 32, 16, 8, 4, 2, 1` dengan spontan — ini kunci utama subnetting di Level 1.",
        },
      ],
    },
    {
      type: "mistake",
      items: [
        "Keliru antara **b** kecil (bit) dan **B** besar (Byte) — `100 Mbps` bukan `100 MB/s`, ia 8 kali lebih kecil (`12.5 MB/s`).",
        "Ingat nilai maksimum 8 bit ialah 256 — salah! Ada 256 kemungkinan (`0` hingga `255`), jadi nilai tertinggi ialah **255**.",
        "Lupa huruf hex: `A=10, B=11, C=12, D=13, E=14, F=15` (bukan A=11).",
      ],
    },
    {
      type: "quiz",
      questions: [
        {
          id: "q1",
          kind: "text",
          prompt: "Tukarkan nombor perpuluhan `168` kepada 2 digit hexadecimal (contoh: FF):",
          placeholder: "Contoh: A8",
          accept: ["A8", "0xA8"],
          explain: "168 = 128 + 32 + 8 = 1010 1000 dalam binary. 1010 = 10 (A), 1000 = 8, jadi jawapannya A8.",
        },
        {
          id: "q2",
          kind: "single",
          prompt: "Talian fiber pejabat ialah 800 Mbps. Berapakah kelajuan muat turun maksimum secara teori dalam MB/s?",
          options: [
            { label: "800 MB/s", explain: "Salah — Mbps ialah megabit sesaat, perlu dibahagi 8 untuk dapat megabyte sesaat." },
            { label: "100 MB/s", explain: "Betul! 800 Mbps ÷ 8 bit/byte = 100 MB/s secara teori (tolak sedikit overhead protokol)." },
            { label: "64 MB/s", explain: "Salah — 800 ÷ 8 = 100, bukan 64." },
            { label: "6400 MB/s", explain: "Salah — itu didarab 8, bukan dibahagi 8." },
          ],
          answer: 1,
        },
        {
          id: "q3",
          kind: "single",
          prompt: "Berapakah bilangan bit dalam satu digit hexadecimal?",
          options: [
            { label: "2 bit", explain: "2 bit hanya memberi 4 nilai (0–3)." },
            { label: "4 bit", explain: "Betul! 4 bit (1 nibble) memberi 16 nilai (0–15, iaitu 0–F)." },
            { label: "8 bit", explain: "8 bit ialah 1 byte, bersamaan 2 digit hexadecimal." },
            { label: "16 bit", explain: "16 bit ialah 2 byte (4 digit hexadecimal)." },
          ],
          answer: 1,
        },
        {
          id: "q4",
          kind: "text",
          prompt: "Apakah nilai decimal bagi binary `11000000`?",
          placeholder: "Contoh: 192",
          accept: ["192"],
          explain: "Bit 128 dan bit 64 hidup: 128 + 64 = 192.",
        },
      ],
    },
    {
      type: "interview",
      lines: [
        {
          en: "Network speeds are measured in bits per second, so a 100 Mbps link transfers at most 12.5 megabytes per second before protocol overhead.",
          ms: "Kelajuan rangkaian diukur dalam bit sesaat, jadi pautan 100 Mbps memindahkan maksimum 12.5 megabait sesaat sebelum overhead protokol.",
        },
        {
          en: "One hex digit maps cleanly to four bits, which makes hexadecimal ideal for reading 48-bit MAC addresses and 128-bit IPv6 addresses.",
          ms: "Satu digit hex memetakan tepat kepada empat bit, menjadikan hexadecimal sesuai untuk membaca alamat MAC 48-bit dan IPv6 128-bit.",
        },
      ],
    },
  ],
  cards: [
    { id: "L0-2-c1", front: "1 Byte (Octet)", back: "8 bits; represents decimal 0–255 or hex 00–FF.", hint: "Berapa bit dalam 1 byte?" },
    { id: "L0-2-c2", front: "8-bit place values", back: "128, 64, 32, 16, 8, 4, 2, 1 (sum = 255).", hint: "Nilai tempat 8 bit dari kiri ke kanan" },
    { id: "L0-2-c3", front: "Hexadecimal digits A–F", back: "A=10, B=11, C=12, D=13, E=14, F=15 (each digit = 4 bits / 1 nibble).", hint: "Nilai huruf A hingga F dalam hex" },
    { id: "L0-2-c4", front: "Mbps vs MB/s", back: "Mbps = megabits/sec (network speed); MB/s = megabytes/sec (file transfer). Divide Mbps by 8 to get MB/s.", hint: "Bezakan b kecil dan B besar" },
    { id: "L0-2-c5", front: "Bit lengths: IPv4, MAC, IPv6", back: "IPv4 = 32 bits, MAC = 48 bits, IPv6 = 128 bits.", hint: "Panjang bit alamat rangkaian utama" },
  ],
  sources: [
    { label: "IEEE 802 — Overview and Architecture (Octets & MAC)", url: "https://standards.ieee.org/ieee/802/10256/" },
    { label: "NIST — Prefixes for Binary Multiples (SI vs IEC)", url: "https://physics.nist.gov/cuu/Units/binary.html" },
  ],
};
