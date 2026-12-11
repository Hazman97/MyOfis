import type { Lesson } from "../types.ts";

export const L0_6: Lesson = {
  id: "L0-6-kabel-media",
  level: 0,
  title: "Kabel & media: UTP Cat5e/6/6a, fiber SM/MM, connector, PoE, wireless",
  minutes: 12,
  summary: "Had jarak 100 m tembaga, beza Cat5e/6/6a, gentian Single-Mode vs Multi-Mode, penyambung RJ45/LC/SC, dan piawaian PoE IEEE 802.3.",
  blocks: [
    {
      type: "hook",
      text: "Kenapa juruteknik pejabat tak boleh tarik satu kabel Ethernet biasa sejauh 150 meter ke gudang sebelah — dan bila masa kau wajib pilih kabel fiber?",
    },
    {
      type: "analogy",
      title: "Paip Tembaga vs Laser dalam Terowong Kaca",
      text: "Kabel **UTP (tembaga)** macam menghantar isyarat melalui wayar elektrik — murah dan boleh bawa kuasa (**PoE**), tetapi isyaratnya melemah selepas 100 meter dan mudah diganggu medan elektrik (**EMI**). **Fiber optic** pula menghantar denyutan cahaya di dalam kaca halus — kalis gangguan elektrik dan boleh pergi beratus meter hingga berpuluh kilometer!",
    },
    {
      type: "text",
      heading: "1. Kabel Tembaga UTP (ANSI/TIA-568 & IEEE 802.3)",
      md: `**UTP (Unshielded Twisted Pair)** mempunyai 4 pasangan wayar tembaga yang dipintal bagi mengurangkan gangguan (**crosstalk** dan **EMI**). Di bawah piawaian **ANSI/TIA-568**, panjang maksimum saluran Ethernet tembaga ialah **100 meter** (90 m kabel kekal + 10 m kabel tampal/patch cord).

- **Cat5e (100 MHz):** Menyokong **1 Gbps (1000BASE-T)** sehingga 100 m (serta 2.5GBASE-T di bawah IEEE 802.3bz). Masih meluas di pejabat sedia ada.
- **Cat6 (250 MHz):** Menyokong 1 Gbps sehingga 100 m, dan **10 Gbps (10GBASE-T)** hanya sehingga **55 m** (37–55 m bergantung pada gangguan kabel bersebelahan / alien crosstalk).
- **Cat6a (500 MHz):** "Augmented" Cat6 — menyokong **10 Gbps (10GBASE-T)** penuh sehingga **100 m**. Pilihan standard pemasangan baharu.

Penyambung piawai tembaga ialah **RJ45 (8P8C)** dengan susunan pin **T568A** atau **T568B** (kabel *straight-through* guna piawaian sama di kedua-dua hujung; peranti Gigabit moden menyokong **Auto-MDI/MDI-X** jadi jarang perlukan kabel *crossover*).`,
    },
    {
      type: "table",
      title: "Perbandingan Kabel Tembaga UTP (TIA-568 / IEEE 802.3)",
      head: ["Kategori", "Kelajuan biasa", "Jarak maks", "Frekuensi"],
      rows: [
        ["Cat5e", "1 Gbps (2.5 Gbps 802.3bz)", "100 m", "100 MHz"],
        ["Cat6", "1 Gbps / 10 Gbps", "100 m (1G) / 55 m (10G)", "250 MHz"],
        ["Cat6a", "10 Gbps (10GBASE-T)", "100 m", "500 MHz"],
      ],
    },
    {
      type: "text",
      heading: "2. Gentian Optik (Fiber): Single-Mode vs Multi-Mode",
      md: `Apabila jarak melebihi 100 m, menghubungkan antara bangunan/tingkat, atau berada di kawasan bervoltan tinggi (EMI), kita gunakan **fiber optic**:

- **Multi-Mode Fiber (MMF — OM3 / OM4):** Teras kaca lebih lebar (**50 µm**; legasi OM1 62.5 µm), guna sumber cahaya **LED / VCSEL**. Kos modul SFP lebih murah. Sesuai dalam bangunan/pusat data: **10GBASE-SR** mencapai **300 m** (OM3) hingga **400 m** (OM4). Jaket biasanya berwarna **aqua** (OM3/OM4).
- **Single-Mode Fiber (SMF — OS2):** Teras sangat halus (**9 µm**), guna **laser**. Satu laluan cahaya sahaja jadi hampir tiada penyebaran isyarat (**modal dispersion**). **10GBASE-LR** mencapai **10 km** (dan ER/ZR sehingga 40–80 km+). Jaket biasanya berwarna **kuning**.
- **Penyambung fiber biasa:** **LC** (kecil, klik-selak — paling popular pada modul SFP/SFP+ switch) dan **SC** (segi empat tolak-tarik — biasa pada kabel fiber ISP/ONT di rumah).`,
    },
    {
      type: "text",
      heading: "3. PoE (Power over Ethernet) & Wireless",
      md: `**PoE (IEEE 802.3)** menghantar data **dan** kuasa elektrik DC serentak melalui kabel UTP yang sama — sangat berguna untuk Wi-Fi AP di siling, kamera CCTV IP, dan telefon VoIP tanpa perlu soket elektrik berasingan:

- **IEEE 802.3af (PoE / Type 1):** Hingga **15.4 W** daripada switch (PSE), **12.95 W** diterima peranti (PD).
- **IEEE 802.3at (PoE+ / Type 2):** Hingga **30 W** (PSE), **25.5 W** (PD) — paling biasa untuk Wi-Fi AP moden dan kamera PTZ.
- **IEEE 802.3bt (Type 3 / Type 4):** **60 W** (Type 3, 51 W PD) dan **90 W** (Type 4, 71.3 W PD) — untuk AP Wi-Fi 6E/7 berkuasa tinggi atau peranti besar.

**Wireless (IEEE 802.11 / Wi-Fi):** Menggunakan gelombang radio (2.4 GHz, 5 GHz, 6 GHz) — sangat mudah untuk mobiliti, tetapi berkongsi medium udara (**half-duplex**) dan mudah terjejas oleh dinding konkrit serta gangguan peranti lain.`,
    },
    {
      type: "realworld",
      text: "Di pejabat kau, iRIV (Raspberry Pi CM5) dan PC pejabat yang bersambung dengan kabel UTP Cat5e/Cat6 ke switch dapat pautan 1 Gbps penuh yang stabil dan tidak berebut saluran radio seperti Wi-Fi. Jika suatu hari pejabat pasang Wi-Fi AP di siling atau CCTV, switch **PoE+ (802.3at)** membolehkan satu kabel Cat6 menghantar kedua-dua data dan kuasa.",
    },
    {
      type: "mistake",
      items: [
        "Menarik kabel UTP melebihi 100 m — isyarat akan merosot (attenuation) menyebabkan ralat CRC, link jatuh ke 100 Mbps, atau langsung tiada pautan.",
        "Tertukar SMF dan MMF: jangan sambung modul SFP Single-Mode ke kabel Multi-Mode (dan sebaliknya) — teras 9 µm vs 50 µm tidak sepadan dan menyebabkan kehilangan isyarat tinggi.",
        "Lupa perbezaan kuasa PSE vs PD pada PoE — sebahagian kuasa hilang sebagai haba di sepanjang kabel tembaga (contoh 802.3at: 30 W keluar switch, 25.5 W sampai ke peranti).",
      ],
    },
    {
      type: "quiz",
      questions: [
        {
          id: "q1",
          kind: "single",
          prompt: "Menurut piawaian ANSI/TIA-568, berapakah jarak saluran maksimum untuk kabel Ethernet tembaga (Cat5e/Cat6/Cat6a) pada 1 Gbps?",
          options: [
            { label: "55 meter", explain: "55 m ialah had 10 Gbps pada Cat6, bukan had standard 1 Gbps." },
            { label: "100 meter", explain: "Betul! Had saluran tembaga ialah 100 m (90 m pautan kekal + 10 m patch cord)." },
            { label: "300 meter", explain: "300 m ialah jarak 10GBASE-SR pada gentian Multi-Mode OM3." },
            { label: "10 kilometer", explain: "10 km ialah jarak 10GBASE-LR pada gentian Single-Mode." },
          ],
          answer: 1,
        },
        {
          id: "q2",
          kind: "single",
          prompt: "Kau perlu menyambung dua bangunan pejabat sejauh 600 meter dengan kelajuan 10 Gbps. Media manakah yang paling tepat?",
          options: [
            { label: "UTP Cat6a", explain: "Salah — Cat6a terhad kepada 100 m." },
            { label: "Single-Mode Fiber (SMF / OS2)", explain: "Betul! SMF menyokong 10GBASE-LR sehingga 10 km dan kalis gangguan kilat/EMI antara bangunan." },
            { label: "Multi-Mode Fiber OM3 (10GBASE-SR)", explain: "Salah — 10GBASE-SR pada OM3 hanya mencapai 300 m (OM4 400 m)." },
          ],
          answer: 1,
        },
        {
          id: "q3",
          kind: "single",
          prompt: "Sebuah Wi-Fi Access Point memerlukan kuasa 22 W melalui kabel Ethernet. Piawaian PoE minimum manakah yang diperlukan pada switch?",
          options: [
            { label: "IEEE 802.3af (PoE — maks 12.95 W PD)", explain: "Tidak cukup — 12.95 W di bawah keperluan 22 W." },
            { label: "IEEE 802.3at (PoE+ — maks 25.5 W PD)", explain: "Betul! PoE+ (802.3at) membekalkan sehingga 30 W dari switch (25.5 W di peranti)." },
            { label: "Fiber LC duplex", explain: "Salah — kabel gentian kaca tidak membawa kuasa elektrik." },
          ],
          answer: 1,
        },
        {
          id: "q4",
          kind: "single",
          prompt: "Apakah perbezaan fizikal utama antara teras (core) Single-Mode Fiber dan Multi-Mode Fiber?",
          options: [
            { label: "Single-Mode mempunyai teras ~9 µm (laser); Multi-Mode mempunyai teras 50 µm (LED/VCSEL)", explain: "Betul! Teras halus 9 µm hanya membenarkan satu mod cahaya untuk jarak jauh." },
            { label: "Single-Mode guna tembaga; Multi-Mode guna kaca", explain: "Salah — kedua-duanya menggunakan gentian kaca optik." },
          ],
          answer: 0,
        },
      ],
    },
    {
      type: "interview",
      lines: [
        {
          en: "Copper Ethernet is limited to 100 meters per TIA-568—Cat6a handles 10 Gbps to 100 meters, while Cat6 drops to 55 meters at 10 Gbps.",
          ms: "Ethernet tembaga terhad kepada 100 meter mengikut TIA-568 — Cat6a menyokong 10 Gbps hingga 100 meter, manakala Cat6 terhad kepada 55 meter pada 10 Gbps.",
        },
        {
          en: "I use multi-mode fiber (OM3/OM4) for short data-center runs up to 300–400 meters, and single-mode fiber (OS2) for long inter-building or WAN links.",
          ms: "Saya guna multi-mode fiber (OM3/OM4) untuk pautan pendek pusat data hingga 300–400 meter, dan single-mode fiber (OS2) untuk pautan jauh antara bangunan atau WAN.",
        },
      ],
    },
  ],
  cards: [
    { id: "L0-6-c1", front: "Max UTP Ethernet channel length (TIA-568)", back: "100 meters (90 m permanent link + 10 m patch cords).", hint: "Had jarak kabel tembaga Ethernet" },
    { id: "L0-6-c2", front: "Cat5e vs Cat6 vs Cat6a", back: "Cat5e: 1G@100m (100 MHz); Cat6: 10G@55m (250 MHz); Cat6a: 10G@100m (500 MHz).", hint: "Beza kelajuan & jarak 3 kabel UTP" },
    { id: "L0-6-c3", front: "Single-Mode (SMF) vs Multi-Mode (MMF)", back: "SMF: 9 µm core, laser, yellow jacket, 10 km+ (LR). MMF: 50 µm core, LED/VCSEL, aqua jacket, 300–400 m (OM3/OM4 SR).", hint: "Teras 9 µm vs 50 µm" },
    { id: "L0-6-c4", front: "PoE standards (802.3af / at / bt)", back: "802.3af: 15.4 W (12.95 W PD); 802.3at (PoE+): 30 W (25.5 W PD); 802.3bt: 60 W / 90 W PSE.", hint: "Kuasa PoE ikut piawaian IEEE" },
    { id: "L0-6-c5", front: "Common connectors: RJ45, LC, SC", back: "RJ45 (8P8C) = copper Ethernet; LC = small latch fiber for SFP/SFP+; SC = square push-pull fiber common on ISP ONTs.", hint: "Penyambung kabel tembaga & fiber" },
  ],
  sources: [
    { label: "IEEE 802.3 — Ethernet & PoE Standards", url: "https://standards.ieee.org/ieee/802.3/10422/" },
    { label: "TIA — ANSI/TIA-568 Commercial Building Telecommunications Cabling Standard", url: "https://tiaonline.org/standards/" },
    { label: "Cisco — Gigabit & 10G Ethernet Transceiver Optics Compatibility", url: "https://www.cisco.com/c/en/us/support/interfaces-modules/transceiver-modules/products-device-support-tables-list.html" },
  ],
};
