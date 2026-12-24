import type { Lesson } from "../types.ts";

export const L1_6: Lesson = {
  id: "L1-6-subnet-mask-cidr",
  level: 1,
  title: "Subnet Mask, CIDR & Kaedah Magic Number",
  minutes: 18,
  summary: "Bagaimana subnet mask memisahkan bit network dan bit host, notasi CIDR, serta kaedah Magic Number dengan 3 contoh kerja.",
  blocks: [
    {
      type: "hook",
      text: "Kalau kawan kau bagi alamat `192.168.1.130/26`, macam mana kau boleh tahu dalam masa 10 saat apakah Network ID, Broadcast, dan julat hostnya tanpa kalkulator?",
    },
    {
      type: "analogy",
      title: "Garis Sempadan Poskod dan Nombor Rumah",
      text: "Satu alamat IPv4 sentiasa ada dua bahagian: **bahagian jalan (Network)** di sebelah kiri dan **bahagian nombor rumah (Host)** di sebelah kanan. **Subnet mask** ialah garisan pemisah antara keduanya: setiap bit `1` bermaksud 'jalan (Network)', dan setiap bit `0` bermaksud 'nombor rumah (Host)'. Notasi **CIDR (`/26`)** cuma mengira berapa banyak bit `1` yang ada!",
    },
    {
      type: "text",
      heading: "Kaedah Magic Number (Saiz Blok) — 4 Langkah Pantas",
      md: [
        "Daripada menukar kesemua 32 bit ke binary setiap kali, jurutera rangkaian dan calon CCNA menggunakan **kaedah Magic Number (Block Size)**:",
        "",
        "1. **Cari oktet menarik (interesting octet):** Oktet di mana nilai subnet mask **bukan `255` dan bukan `0`** (jika prefix gandaan 8 seperti `/24`, oktet menarik ialah oktet terakhir yang bernilai 255 dan saiz blok = 1).",
        "2. **Kira Magic Number:** `Magic Number = 256 − nilai oktet menarik dalam mask`.",
        "3. **Cari gandaan Magic Number terdekat ≤ nilai IP pada oktet itu:** Itu ialah **Network Address** (semua oktet di kanannya jadi `0`).",
        "4. **Cari Broadcast:** Tambah `Magic Number − 1` pada oktet menarik (semua oktet di kanannya jadi `255`). **Host pertama** = Network + 1; **Host terakhir** = Broadcast − 1; **Usable hosts** = `2^(32 − prefix) − 2`.",
        "",
        "### Contoh Kerja 1: `192.168.1.130/26`",
        "- Mask `/26` = `255.255.255.192` → oktet menarik ialah **oktet ke-4** (`192`).",
        "- Magic Number = `256 − 192 = 64`. Gandaan 64: `0, 64, 128, 192`.",
        "- Nilai `130` jatuh dalam blok **`128`** (blok seterusnya `192`).",
        "- **Network:** `192.168.1.128` · **Broadcast:** `192.168.1.191` · **Host:** `.129 – .190` · **Usable:** `2^6 − 2 = 62`.",
        "",
        "### Contoh Kerja 2: `172.16.45.200/20`",
        "- Mask `/20` = `255.255.240.0` → oktet menarik ialah **oktet ke-3** (`240`).",
        "- Magic Number = `256 − 240 = 16`. Gandaan 16: `0, 16, 32, 48`.",
        "- Nilai `45` jatuh dalam blok **`32`** (tamat sebelum `48`, iaitu `47`).",
        "- **Network:** `172.16.32.0` · **Broadcast:** `172.16.47.255` · **Host:** `172.16.32.1 – 172.16.47.254` · **Usable:** `2^12 − 2 = 4,094`.",
        "",
        "### Contoh Kerja 3: `10.10.10.75/28`",
        "- Mask `/28` = `255.255.255.240` → oktet menarik ialah **oktet ke-4** (`240`).",
        "- Magic Number = `256 − 240 = 16`. Gandaan 16: `0, 16, 32, 48, 64, 80`.",
        "- Nilai `75` jatuh dalam blok **`64`** (tamat pada `79`).",
        "- **Network:** `10.10.10.64` · **Broadcast:** `10.10.10.79` · **Host:** `.65 – .78` · **Usable:** `2^4 − 2 = 14`.",
      ].join("\n"),
    },
    {
      type: "figure",
      component: "SubnetVisualiser",
      props: { initialIp: "192.168.1.130", initialPrefix: 26 },
      caption: "Seret slider prefix CIDR (/0–/32) atau klik preset untuk melihat garisan pemisah 32-bit antara bit Network (hijau) dan bit Host (biru).",
    },
    {
      type: "table",
      title: "Jadual Nilai Mask 1 Oktet (Hafal 8 Nombor Ini = Hafal Semua Subnetting)",
      head: ["Bit dipinjam", "Binary oktet", "Nilai Mask", "Magic Number (256 − Mask)", "Prefix (/24+)"],
      rows: [
        ["1 bit", "10000000", "128", "128", "/25"],
        ["2 bit", "11000000", "192", "64", "/26"],
        ["3 bit", "11100000", "224", "32", "/27"],
        ["4 bit", "11110000", "240", "16", "/28"],
        ["5 bit", "11111000", "248", "8", "/29"],
        ["6 bit", "11111100", "252", "4", "/30"],
        ["7 bit", "11111110", "254", "2", "/31 (RFC 3021 P2P)"],
        ["8 bit", "11111111", "255", "1", "/32 (Host route)"],
      ],
    },
    {
      type: "realworld",
      text: "Bila kau nampak `/24` di LAN pejabat (`192.168.1.0/24`), maksudnya ada 254 host boleh guna. Bila jurutera sambungkan dua router point-to-point, mereka guna `/30` (2 host boleh guna) atau `/31` (RFC 3021, 2 host tanpa bazir network/broadcast). Di AWS VPC pula, subnet biasa bersaiz `/24` atau `/20`.",
    },
    {
      type: "lab",
      title: "Lab Mini: Uji 3 Contoh Kerja pada SubnetVisualiser",
      steps: [
        {
          do: "Masukkan `172.16.45.200` dan seret slider ke `/20` pada `SubnetVisualiser` di atas.",
          expect: "Network = `172.16.32.0/20`, Broadcast = `172.16.47.255`, Usable Hosts = `4,094`, Wildcard = `0.0.15.255`.",
        },
        {
          do: "Tukar ke `10.10.10.75` dengan `/28`.",
          expect: "Network = `10.10.10.64/28`, Broadcast = `10.10.10.79`, Host pertama `.65`, akhir `.78`.",
        },
      ],
    },
    {
      type: "mistake",
      items: [
        "Lupa tolak 2 untuk usable hosts: `/26` ada 64 jumlah alamat, tetapi hanya **62 usable hosts** (kerana `.0`/`.128` ialah Network ID dan `.63`/`.191` ialah Broadcast).",
        "Mengira `255 − mask` untuk Magic Number — salah! Formula tepat ialah **`256 − mask`** (contoh `256 − 192 = 64`, bukan 63).",
        "Memberikan alamat Network atau Broadcast kepada PC/router — router akan menolak konfigurasi itu sebagai *Bad mask*.",
      ],
    },
    {
      type: "quiz",
      questions: [
        {
          id: "q1",
          kind: "text",
          prompt: "Apakah **network address** bagi `192.168.1.200/26`?",
          placeholder: "Contoh: 192.168.1.192",
          accept: ["192.168.1.192", "192.168.1.192/26"],
          explain: "Mask /26 = 255.255.255.192 → Magic Number = 256 − 192 = 64. Gandaan 64: 0, 64, 128, 192. 200 jatuh dalam blok 192 → Network = 192.168.1.192.",
        },
        {
          id: "q2",
          kind: "text",
          prompt: "Apakah **broadcast address** bagi `10.10.10.75/28`?",
          placeholder: "Contoh: 10.10.10.79",
          accept: ["10.10.10.79"],
          explain: "Mask /28 = 255.255.255.240 → Magic Number = 16. Gandaan 16 terdekat ≤ 75 ialah 64; blok seterusnya 80, jadi broadcast = 10.10.10.79.",
        },
        {
          id: "q3",
          kind: "text",
          prompt: "Apakah subnet mask dalam format dotted decimal bagi `/27`?",
          placeholder: "Contoh: 255.255.255.224",
          accept: ["255.255.255.224", "/27"],
          explain: "/27 = 24 + 3 bit → 128 + 64 + 32 = 224 → 255.255.255.224.",
        },
        {
          id: "q4",
          kind: "text",
          prompt: "Berapa bilangan **usable hosts** dalam satu subnet `/29`?",
          placeholder: "Contoh: 6",
          accept: ["6"],
          explain: "Bit host = 32 − 29 = 3. Jumlah alamat = 2^3 = 8. Tolak 2 (network & broadcast) = 6 usable hosts.",
        },
      ],
    },
    {
      type: "interview",
      lines: [
        {
          en: "CIDR notation like /26 tells us 26 bits identify the network and the remaining 6 bits identify hosts, giving 62 usable addresses.",
          ms: "Notasi CIDR seperti /26 memberitahu kita 26 bit mengenal pasti rangkaian dan baki 6 bit mengenal pasti host, memberikan 62 alamat boleh guna.",
        },
        {
          en: "I use the block-size method — subtracting the interesting mask octet from 256 — to find network and broadcast boundaries in seconds.",
          ms: "Saya guna kaedah saiz blok — menolak oktet mask menarik daripada 256 — untuk mencari sempadan network dan broadcast dalam beberapa saat.",
        },
      ],
    },
  ],
  cards: [
    { id: "L1-6-c1", front: "Magic Number (Block Size) formula", back: "256 − interesting subnet mask octet", hint: "Bukan 255" },
    { id: "L1-6-c2", front: "Usable hosts formula", back: "2^(32 − prefix) − 2 (except /31 RFC 3021 = 2, /32 = 1)", hint: "Tolak Network & Broadcast" },
    { id: "L1-6-c3", front: "/25, /26, /27, /28 masks", back: "/25=.128, /26=.192, /27=.224, /28=.240", hint: "128, 192, 224, 240" },
    { id: "L1-6-c4", front: "/29 and /30 usable hosts", back: "/29 (.248) = 6 usable hosts; /30 (.252) = 2 usable hosts", hint: "Point-to-point link = /30" },
    { id: "L1-6-c5", front: "Wildcard Mask", back: "255.255.255.255 − Subnet Mask (used in Cisco ACLs and OSPF)", hint: "Songsangan mask" },
  ],
  sources: [
    { label: "RFC 4632 — Classless Inter-domain Routing (CIDR)", url: "https://datatracker.ietf.org/doc/html/rfc4632" },
    { label: "RFC 3021 — Using 31-Bit Prefixes on IPv4 Point-to-Point Links", url: "https://datatracker.ietf.org/doc/html/rfc3021" },
  ],
};
