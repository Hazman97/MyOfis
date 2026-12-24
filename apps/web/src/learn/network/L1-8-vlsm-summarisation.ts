import type { Lesson } from "../types.ts";

export const L1_8: Lesson = {
  id: "L1-8-vlsm-summarisation",
  level: 1,
  title: "VLSM & Route Summarisation",
  minutes: 18,
  summary: "Membahagi rangkaian mengikut saiz sebenar jabatan (VLSM — terbesar dahulu) dan menggabungkan laluan berturutan (route summarisation).",
  blocks: [
    {
      type: "hook",
      text: "Kalau satu pejabat ada Jabatan Sales (100 PC), HR (50 PC), IT (25 PC), dan satu pautan WAN antara dua router (2 IP), bukankah membazir jika semuanya diberi `/25`?",
    },
    {
      type: "analogy",
      title: "Membungkus Bagasi: Barang Terbesar Masuk Dahulu",
      text: "**VLSM (Variable Length Subnet Mask)** membenarkan kita memotong subnet dengan saiz berbeza daripada satu blok induk. Peraturan emasnya sama seperti mengemas beg: **masukkan subnet terbesar dahulu**, diikuti yang kedua terbesar, hingga pautan WAN `/30` di hujung — supaya sempadan blok sentiasa sejajar tanpa ruang tersangkut!",
    },
    {
      type: "text",
      heading: "VLSM & Summarisation — 3 Contoh Kerja",
      md: [
        "### Contoh Kerja 1 (VLSM): Agihkan `192.168.10.0/24` untuk Sales (100), HR (50), IT (25), WAN (2)",
        "Susun terbesar dahulu, kemudian cari subnet terkecil (prefix paling panjang: `2^h − 2 ≥ host`) dan gunakan Magic Number:",
        "1. **Sales (100 host):** perlu 7 bit host (`126` usable) → **`/25`** (blok 128) → `192.168.10.0/25` (`.0 – .127`).",
        "2. **HR (50 host):** perlu 6 bit host (`62` usable) → **`/26`** (blok 64) → mula di `.128` → `192.168.10.128/26` (`.128 – .191`).",
        "3. **IT (25 host):** perlu 5 bit host (`30` usable) → **`/27`** (blok 32) → mula di `.192` → `192.168.10.192/27` (`.192 – .223`).",
        "4. **WAN (2 host):** perlu 2 bit host (`2` usable) → **`/30`** (blok 4) → mula di `.224` → `192.168.10.224/30` (`.224 – .227`). Baki `.228 – .255` masih bebas!",
        "",
        "### Contoh Kerja 2 (VLSM Oktet ke-3): Agihkan `10.20.0.0/22` untuk 500, 200, dan 50 host",
        "1. **500 host:** perlu 9 bit (`510` usable) → **`/23`** → `10.20.0.0/23` (`10.20.0.0 – 10.20.1.255`).",
        "2. **200 host:** perlu 8 bit (`254` usable) → **`/24`** → `10.20.2.0/24` (`10.20.2.0 – 10.20.2.255`).",
        "3. **50 host:** perlu 6 bit (`62` usable) → **`/26`** → `10.20.3.0/26` (`10.20.3.0 – 10.20.3.63`).",
        "",
        "### Contoh Kerja 3 (Route Summarisation / Supernetting): Gabungkan `192.168.8.0/24`, `.9.0/24`, `.10.0/24`, `.11.0/24`",
        "1. Tulis oktet yang berubah dalam binary: `8 = 00001000`, `9 = 00001001`, `10 = 00001010`, `11 = 00001011`.",
        "2. Kira berapa bit dari kiri yang **sama** pada semua 4 rangkaian: 16 bit pertama (`192.168`) + 6 bit sama di oktet ke-3 (`000010`) = **`/22`**.",
        "3. Kekalkan bit sama, jadikan selebihnya `0` → ringkasan tepat ialah **`192.168.8.0/22`** (mask `255.255.252.0`). Router kini hanya simpan 1 baris laluan, bukan 4!",
      ].join("\n"),
    },
    {
      type: "figure",
      component: "SubnetVisualiser",
      props: { initialIp: "192.168.8.0", initialPrefix: 22 },
      caption: "Lihat bagaimana 192.168.8.0/22 merangkumi tepat 4 rangkaian /24 berturutan (192.168.8.0 hingga 192.168.11.255).",
    },
    {
      type: "realworld",
      text: "Dalam reka bentuk rangkaian cawangan sebenar atau AWS VPC, jurutera guna **VLSM** supaya subnet kecil (pautan router, VLAN pengurusan) tidak membazir IP, dan guna **Route Summarisation** supaya jadual routing router teras kekal kecil dan pantas. Kau boleh cuba **Perancang VLSM** interaktif di halaman `/learn/tools`!",
    },
    {
      type: "lab",
      title: "Lab Mini: Uji Pelan VLSM di Lab Tools",
      steps: [
        {
          do: "Buka halaman `/learn/tools` (butang **Lab Tools** di halaman utama Belajar) dan lihat bahagian **Perancang VLSM**.",
          expect: "Masukkan `192.168.10.0/24` dengan 100, 50, 25, dan 2 host — jadual memaparkan tepat `.0/25`, `.128/26`, `.192/27`, `.224/30` dengan baki 28 alamat.",
        },
        {
          do: "Cuba tukar rangkaian induk kepada `10.20.0.0/22` dengan 500, 200, dan 50 host.",
          expect: "Keputusan sepadan dengan Contoh Kerja 2 di atas (`10.20.0.0/23`, `10.20.2.0/24`, `10.20.3.0/26`).",
        },
      ],
    },
    {
      type: "mistake",
      items: [
        "Mengagihkan subnet terkecil dahulu dalam VLSM — ini menyebabkan subnet besar tidak sejajar dengan gandaan Magic Number dan mencipta lubang alamat (fragmentasi).",
        "Meringkaskan rangkaian yang **tidak bermula pada gandaan blok**: contohnya `192.168.9.0/24` + `192.168.10.0/24` TIDAK boleh diringkaskan menjadi `192.168.9.0/23` kerana `9` bukan gandaan 2!",
        "Bertindih subnet (overlapping subnets): apabila mengagihkan terbesar dahulu, sentiasa pastikan subnet baru bermula pada `Broadcast sebelum + 1` dan sejajar dengan gandaan saiz blok.",
      ],
    },
    {
      type: "quiz",
      questions: [
        {
          id: "q1",
          kind: "text",
          prompt: "Menggunakan VLSM daripada `192.168.10.0/24`, jika Sales (100 host) mengambil `192.168.10.0/25`, apakah rangkaian untuk HR (50 host)? (format `x.x.x.x/p`)",
          placeholder: "Contoh: 192.168.10.128/26",
          accept: ["192.168.10.128/26", "192.168.10.128 /26", "192.168.10.128 255.255.255.192"],
          explain: "Sales tamat di .127, jadi HR bermula di .128. Untuk 50 host perlu /26 (62 usable) → 192.168.10.128/26.",
        },
        {
          id: "q2",
          kind: "text",
          prompt: "Ringkaskan (summarise) empat rangkaian ini kepada satu laluan tepat: `192.168.16.0/24`, `192.168.17.0/24`, `192.168.18.0/24`, `192.168.19.0/24`.",
          placeholder: "Contoh: 192.168.16.0/22",
          accept: ["192.168.16.0/22"],
          explain: "16..19 ialah 4 rangkaian /24 yang bermula pada gandaan 4 (16). 24 − 2 = /22 → 192.168.16.0/22.",
        },
        {
          id: "q3",
          kind: "single",
          prompt: "Mengapakah VLSM sentiasa mengagihkan subnet dengan keperluan host **terbesar dahulu**?",
          options: [
            { label: "Supaya router lebih laju menghantar paket", explain: "Urutan agihan tidak mempengaruhi kelajuan CPU router." },
            { label: "Supaya setiap blok kekal sejajar dengan sempadan kuasa-2 tanpa ruang terbazir", explain: "Betul! Bermula dari blok terbesar menjamin penjajaran sempadan semula jadi dan mengelakkan fragmentasi." },
            { label: "Kerana protokol IPv4 melarang /30 di permulaan", explain: "IPv4 membenarkan /30 di mana-mana gandaan 4, cuma ia menyukarkan penjajaran blok besar selepasnya." },
            { label: "Supaya semua subnet guna mask yang sama", explain: "Tujuan VLSM ialah menggunakan mask berbeza panjang." },
          ],
          answer: 1,
        },
      ],
    },
    {
      type: "interview",
      lines: [
        {
          en: "With VLSM, I always sort subnet requirements from largest to smallest so every allocation aligns cleanly on power-of-two boundaries without wasting address space.",
          ms: "Dengan VLSM, saya sentiasa menyusun keperluan subnet dari terbesar ke terkecil supaya setiap agihan sejajar kemas pada sempadan kuasa-2 tanpa membazirkan alamat.",
        },
        {
          en: "Route summarisation combines contiguous prefixes into one shorter prefix, shrinking routing tables and isolating topology flaps.",
          ms: "Route summarisation menggabungkan prefix berturutan menjadi satu prefix lebih pendek, mengecilkan jadual routing dan mengasingkan gangguan topologi.",
        },
      ],
    },
  ],
  cards: [
    { id: "L1-8-c1", front: "VLSM golden rule", back: "Always allocate the largest host requirement first, then work down to the smallest (/30 links last).", hint: "Terbesar dahulu" },
    { id: "L1-8-c2", front: "Summary route for 192.168.8.0/24 – 192.168.11.0/24", back: "192.168.8.0/22 (4 contiguous /24s starting on a multiple of 4).", hint: "24 − 2 = /22" },
    { id: "L1-8-c3", front: "Why does route summarisation matter?", back: "Reduces routing table size, CPU/memory usage, and limits routing update propagation.", hint: "Jadual routing kecil" },
    { id: "L1-8-c4", front: "Alignment rule for route summarisation", back: "The starting network must be a multiple of the summary block size (e.g. a /22 must start on a multiple of 4 in the 3rd octet).", hint: "Gandaan saiz blok" },
  ],
  sources: [
    { label: "RFC 4632 — Classless Inter-domain Routing (VLSM & Aggregation)", url: "https://datatracker.ietf.org/doc/html/rfc4632" },
  ],
};
