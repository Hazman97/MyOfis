import type { Lesson } from "../types.ts";

export const L1_7: Lesson = {
  id: "L1-7-subnetting-magic-number",
  level: 1,
  title: "Subnetting Langkah Demi Langkah (Magic Number)",
  minutes: 20,
  summary: "Tiga jenis soalan subnetting CCNA (pecah subnet, cari subnet host, pilih prefix ikut host) dengan 3 contoh kerja & drill masa nyata.",
  blocks: [
    {
      type: "hook",
      text: "Dalam peperiksaan CCNA, kau ada purata kurang daripada 90 saat untuk setiap soalan. Boleh tak kau selesaikan soalan subnetting dalam 20 saat dengan 100% tepat?",
    },
    {
      type: "analogy",
      title: "Memotong Kek Mengikut Bilangan Tetamu",
      text: "**Subnetting** ibarat memotong satu kek besar (`192.168.50.0/24`) kepada potongan lebih kecil mengikut keperluan setiap jabatan. Setiap kali kau pinjam **1 bit** dari bahagian host, bilangan potongan **berganda dua** (`2, 4, 8, 16…`), tetapi saiz setiap potongan menjadi **separuh**.",
    },
    {
      type: "text",
      heading: "3 Corak Soalan Subnetting & Contoh Kerja",
      md: [
        "Hampir 100% soalan subnetting dalam CCNA dan temuduga kerja jatuh ke dalam **3 corak** ini:",
        "",
        "### Contoh Kerja 1 (Pecahkan Rangkaian): Bahagikan `192.168.50.0/24` kepada 4 subnet sama besar",
        "1. Berapa bit perlu dipinjam untuk ≥ 4 subnet? `2^2 = 4` → pinjam **2 bit**.",
        "2. Prefix baru: `/24 + 2 = /26` (mask `255.255.255.192`).",
        "3. Magic Number: `256 − 192 = 64` pada oktet ke-4.",
        "4. Senarai 4 subnet: `.0/26` (`.0–.63`), `.64/26` (`.64–.127`), `.128/26` (`.128–.191`), `.192/26` (`.192–.255`). Setiap satu ada `64 − 2 = 62` usable hosts.",
        "",
        "### Contoh Kerja 2 (Host Ini Dalam Subnet Mana?): `172.20.133.40/21`",
        "1. `/21` = 16 + 5 bit → mask oktet ke-3 ialah `128+64+32+16+8 = 248` (`255.255.248.0`).",
        "2. Magic Number: `256 − 248 = 8` pada oktet ke-3.",
        "3. Gandaan 8 terdekat ≤ 133: `8 × 16 = 128` (blok seterusnya `136`).",
        "4. Jadi **Network** = `172.20.128.0/21`, **Broadcast** = `172.20.135.255`, **Host** = `172.20.128.1 – 172.20.135.254` (`2^11 − 2 = 2,046` usable hosts).",
        "",
        "### Contoh Kerja 3 (Pilih Subnet Ikut Bilangan Host): Jabatan perlukan 50 host — subnet terkecil (prefix paling panjang)?",
        "1. Cari `2^h − 2 ≥ 50`: `h=5 → 30` (tak cukup), `h=6 → 62` (**cukup!**).",
        "2. Prefix = `32 − 6 = /26` (`255.255.255.192`).",
        "3. Baki 12 alamat host (`62 − 50`) memberi ruang pertumbuhan tanpa membazirkan satu `/24` penuh.",
      ].join("\n"),
    },
    {
      type: "figure",
      component: "SubnetDrill",
      props: { initialSeed: 2026 },
      caption: "Latih kelajuan kau di sini! Setiap jawapan salah akan memaparkan langkah kiraan Magic Number. Rekod terbaik (streak) disimpan automatik.",
    },
    {
      type: "realworld",
      text: "Bila kau semak log firewall atau jadual routing di pejabat, kau akan nampak entri seperti `10.10.32.0/20`. Dengan refleks Magic Number (`256 − 240 = 16`), kau serta-merta tahu ia merangkumi `10.10.32.0` hingga `10.10.47.255` tanpa perlu buka Google.",
    },
    {
      type: "lab",
      title: "Lab Mini: Capai Streak 5 dalam SubnetDrill",
      steps: [
        {
          do: "Gunakan widget `SubnetDrill` di atas dan cuba jawab **5 soalan berturut-turut** menggunakan kertas kosong + kaedah Magic Number.",
          expect: "Rekod streak kau meningkat dan disimpan ke profil Belajar (`drillBest`).",
        },
        {
          do: "Jika ada jawapan salah, baca langkah kiraan yang dipaparkan dan kenal pasti sama ada silap pada oktet menarik atau gandaan Magic Number.",
          expect: "Selepas 10–15 latihan, masa purata setiap soalan akan turun bawah 25 saat.",
        },
      ],
    },
    {
      type: "mistake",
      items: [
        "Guna oktet yang salah untuk `/17–/23`: prefix antara `/17` dan `/23` sentiasa mengubah **oktet ke-3**, manakala `/25–/30` mengubah **oktet ke-4**.",
        "Lupa jadikan oktet di sebelah kanan sebagai `0` (untuk Network) dan `255` (untuk Broadcast) apabila oktet menarik bukan oktet ke-4.",
        "Tersilap antara 'berapa subnet' (`2^s`) dengan 'berapa usable hosts' (`2^h − 2`). Subnet tidak perlu tolak 2 dalam rangkaian moden (`ip subnet-zero` aktif secara lalai).",
      ],
    },
    {
      type: "quiz",
      questions: [
        {
          id: "q1",
          kind: "text",
          prompt: "Host `172.20.133.40/21` berada dalam subnet yang mana? (format `x.x.x.x/21`)",
          placeholder: "Contoh: 172.20.128.0/21",
          accept: ["172.20.128.0/21", "172.20.128.0 /21", "172.20.128.0 255.255.248.0", "172.20.128.0"],
          explain: "Mask /21 = 255.255.248.0 → Magic Number = 8 di oktet ke-3. Gandaan 8 ≤ 133 ialah 128 → 172.20.128.0/21.",
        },
        {
          id: "q2",
          kind: "text",
          prompt: "Berapa banyak subnet `/27` muat di dalam satu rangkaian `/24`?",
          placeholder: "Contoh: 8",
          accept: ["8"],
          explain: "Beza bit = 27 − 24 = 3 bit dipinjam → 2^3 = 8 subnet /27.",
        },
        {
          id: "q3",
          kind: "text",
          prompt: "Apakah **subnet terkecil (prefix CIDR paling panjang)** yang boleh menampung **28 usable hosts**? (contoh: `/27`)",
          placeholder: "Contoh: /27",
          accept: ["/27", "27", "255.255.255.224"],
          explain: "2^5 − 2 = 30 usable hosts (cukup untuk 28; 2^4 − 2 = 14 tak cukup). 32 − 5 = /27.",
        },
        {
          id: "q4",
          kind: "text",
          prompt: "Apakah **broadcast address** bagi `192.168.50.100/26`?",
          placeholder: "Contoh: 192.168.50.127",
          accept: ["192.168.50.127"],
          explain: "Magic Number /26 = 64. 100 berada dalam blok 64..127 → Broadcast = 192.168.50.127.",
        },
      ],
    },
    {
      type: "interview",
      lines: [
        {
          en: "To find the smallest subnet (longest prefix) for N hosts, I pick the smallest host-bit power where 2^h minus 2 is at least N, then subtract h from 32.",
          ms: "Untuk mencari subnet terkecil (prefix paling panjang) bagi N host, saya pilih kuasa bit host terkecil di mana 2^h tolak 2 sekurang-kurangnya N, kemudian tolak h daripada 32.",
        },
        {
          en: "Splitting a /24 into /26 borrows 2 bits, creating four equal subnets of 62 usable hosts each.",
          ms: "Memecahkan /24 kepada /26 meminjam 2 bit, menghasilkan empat subnet sama besar dengan 62 usable hosts setiap satu.",
        },
      ],
    },
  ],
  cards: [
    { id: "L1-7-c1", front: "How many /26 subnets fit in a /24?", back: "4 subnets (2^(26−24) = 2^2 = 4), each with 62 usable hosts.", hint: "Beza 2 bit" },
    { id: "L1-7-c2", front: "Smallest prefix for 50 hosts", back: "/26 (255.255.255.192) — 6 host bits → 62 usable hosts.", hint: "2^6 − 2 = 62" },
    { id: "L1-7-c3", front: "Smallest prefix for 12 hosts", back: "/28 (255.255.255.240) — 4 host bits → 14 usable hosts.", hint: "2^4 − 2 = 14" },
    { id: "L1-7-c4", front: "Interesting octet for /17–/23", back: "3rd octet (for /25–/30 it is the 4th octet).", hint: "8 + 8 = 16" },
  ],
  sources: [
    { label: "RFC 4632 — Classless Inter-domain Routing (CIDR)", url: "https://datatracker.ietf.org/doc/html/rfc4632" },
    { label: "Cisco — IP Addressing and Subnetting for New Users", url: "https://www.cisco.com/c/en/us/support/docs/ip/routing-information-protocol-rip/13788-3.html" },
  ],
};
