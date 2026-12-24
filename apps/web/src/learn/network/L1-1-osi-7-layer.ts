import type { Lesson } from "../types.ts";

export const L1_1: Lesson = {
  id: "L1-1-osi-7-layer",
  level: 1,
  title: "OSI 7 Layer & Encapsulation",
  minutes: 14,
  summary: "Tujuh lapisan model OSI dari Physical hingga Application, fungsi setiap lapisan, dan proses encapsulation.",
  blocks: [
    {
      type: "hook",
      text: "Kenapa jurutera rangkaian selalu cakap 'Ini masalah Layer 1' atau 'Semak Layer 3' bila internet pejabat terputus?",
    },
    {
      type: "analogy",
      title: "Menghantar Surat Berdaftar Bertingkat",
      text: "Bayangkan kau tulis surat (**L7 Application**), terjemah dan kunci dalam sampul khas (**L6 Presentation**), catat nombor rujukan perbualan (**L5 Session**), pecahkan kepada 3 helaian bernombor supaya tak hilang (**L4 Transport**), tulis alamat pos lengkap (**L3 Network**), masukkan ke beg kurier kawasan (**L2 Data Link**), dan bawa naik van di jalan raya (**L1 Physical**). Di rumah penerima, proses itu dibuka semula dari bawah ke atas!",
    },
    {
      type: "text",
      heading: "7 Lapisan Model OSI (ISO/IEC 7498-1)",
      md: [
        "**OSI (Open Systems Interconnection)** ialah model rujukan 7 lapisan untuk memecahkan komunikasi rangkaian kepada tugas kecil yang bebas. Ini memudahkan **troubleshooting** dan membolehkan perkakasan berlainan jenama bekerjasama.",
        "",
        "- **L7 Application:** Antara muka protokol aplikasi pengguna (**HTTP/HTTPS, DNS, SMTP, SSH**). Bukan aplikasi Chrome itu sendiri, tetapi protokol yang ia guna.",
        "- **L6 Presentation:** Format data, mampatan, dan penyulitan (**TLS/SSL, UTF-8, JPEG**).",
        "- **L5 Session:** Membina, menyelenggara, dan menamatkan sesi komunikasi (**RPC, NetBIOS**).",
        "- **L4 Transport:** Penghantaran hujung-ke-hujung antara aplikasi menggunakan nombor port (**TCP, UDP**).",
        "- **L3 Network:** Pengalamatan logikal (**IPv4/IPv6**) dan pemilihan laluan (**routing**) merentas rangkaian berbeza.",
        "- **L2 Data Link:** Penghantaran hop-ke-hop dalam rangkaian setempat menggunakan alamat **MAC** (**Ethernet 802.3, Wi-Fi 802.11**), serta pengesanan ralat **FCS**.",
        "- **L1 Physical:** Isyarat elektrik, cahaya, atau radio di atas kabel/udara (**bit 0 dan 1, UTP, Fiber, RJ-45**).",
        "",
        "Proses menambah header setiap kali data turun dari L7 ke L1 dipanggil **encapsulation**. Di pihak penerima, menanggalkan header dari L1 ke L7 dipanggil **de-encapsulation**.",
      ].join("\n"),
    },
    {
      type: "figure",
      component: "EncapsulationStack",
      caption: "Ikuti perjalanan permintaan HTTP: header TCP, IP, dan Ethernet+FCS ditambah semasa turun (encapsulation), merentasi kabel sebagai bit, kemudian ditanggalkan di penerima.",
    },
    {
      type: "table",
      title: "Ringkasan 7 Lapisan OSI (wajib hafal: Please Do Not Throw Sausage Pizza Away)",
      head: ["Lapisan", "Nama", "PDU", "Contoh Protokol / Peranti"],
      rows: [
        ["L7", "Application", "Data", "HTTP, HTTPS, DNS, DHCP, SSH"],
        ["L6", "Presentation", "Data", "TLS, ASCII, UTF-8, JPEG"],
        ["L5", "Session", "Data", "Session control, RPC"],
        ["L4", "Transport", "Segment (TCP) / Datagram (UDP)", "TCP, UDP, Port 80/443"],
        ["L3", "Network", "Packet", "IPv4, IPv6, ICMP, Router"],
        ["L2", "Data Link", "Frame", "Ethernet, Wi-Fi, MAC, Switch"],
        ["L1", "Physical", "Bits", "Cat6, Fiber, Hub, Repeater"],
      ],
    },
    {
      type: "realworld",
      text: "Bila MyOfis tak boleh dicapai dari telefon, jurutera guna bahasa OSI: kabel LAN tercabut ialah **isu Layer 1**; salah VLAN di switch ialah **Layer 2**; salah alamat IP atau default gateway ialah **Layer 3**; port 8787 disekat firewall ialah **Layer 4**; ralat sijil HTTPS atau API 500 ialah **Layer 6/7**.",
    },
    {
      type: "lab",
      title: "Lab Mini: Pemetaan Masalah ke Lapisan OSI",
      steps: [
        {
          do: "Mainkan animasi `EncapsulationStack` di atas dari Langkah 1 hingga Langkah 9 dan perhatikan warna header yang ditambah dan ditanggalkan.",
          expect: "Kau nampak L2 menambah kedua-dua header (Ethernet) dan trailer (**FCS**) — satu-satunya lapisan yang menambah trailer.",
        },
        {
          do: "Buka PowerShell dan jalankan `Get-NetAdapter | Select Name, Status, LinkSpeed`.",
          expect: "Status `Up` dan `LinkSpeed` (contoh `1 Gbps`) mengesahkan **Layer 1 (Physical)** berada dalam keadaan baik.",
        },
      ],
    },
    {
      type: "mistake",
      items: [
        "Menyangka pelayar web (Chrome) ialah Layer 7 — sebenarnya **protokol** seperti HTTP/HTTPS ialah Layer 7; aplikasi pelayar berada di atas model OSI.",
        "Keliru kedudukan **Switch** dan **Router**: Switch biasa beroperasi di **Layer 2** (baca MAC), manakala Router di **Layer 3** (baca IP).",
        "Lupa bahawa hanya **Layer 2** yang menambah **trailer (FCS)** selain header.",
      ],
    },
    {
      type: "quiz",
      questions: [
        {
          id: "q1",
          kind: "single",
          prompt: "Lapisan OSI manakah yang bertanggungjawab untuk penghantaran merentas rangkaian berbeza menggunakan alamat IP (routing)?",
          options: [
            { label: "Layer 2 — Data Link", explain: "Layer 2 menggunakan alamat MAC untuk penghantaran dalam LAN yang sama." },
            { label: "Layer 3 — Network", explain: "Tepat! Layer 3 menguruskan alamat logikal IPv4/IPv6 dan pemilihan laluan (routing)." },
            { label: "Layer 4 — Transport", explain: "Layer 4 menguruskan port dan kebolehpercayaan (TCP/UDP), bukan routing IP." },
            { label: "Layer 1 — Physical", explain: "Layer 1 hanya menghantar bit mentah melalui kabel atau gelombang radio." },
          ],
          answer: 1,
        },
        {
          id: "q2",
          kind: "single",
          prompt: "Apakah satu-satunya lapisan OSI yang menambah kedua-dua header DAN trailer (FCS) semasa encapsulation?",
          options: [
            { label: "Layer 4 — Transport", explain: "Layer 4 hanya menambah header TCP atau UDP." },
            { label: "Layer 3 — Network", explain: "Layer 3 hanya menambah header IP." },
            { label: "Layer 2 — Data Link", explain: "Betul! Ethernet (L2) menambah header (Src/Dst MAC, EtherType) dan trailer FCS di hujung frame." },
            { label: "Layer 7 — Application", explain: "Layer 7 menghasilkan payload data aplikasi tanpa trailer rangkaian." },
          ],
          answer: 2,
        },
        {
          id: "q3",
          kind: "multi",
          prompt: "Pilih SEMUA contoh masalah Layer 1 (Physical):",
          options: [
            { label: "Kabel Cat6 longgar atau putus", explain: "Ya — media fizikal ialah Layer 1." },
            { label: "Salah alamat IP gateway", explain: "Bukan — alamat IP ialah Layer 3." },
            { label: "Port switch tiada kuasa / lampu link padam", explain: "Ya — isyarat fizikal link ialah Layer 1." },
            { label: "Firewall menyekat port TCP 443", explain: "Bukan — port TCP ialah Layer 4." },
          ],
          answers: [0, 2],
        },
      ],
    },
    {
      type: "interview",
      lines: [
        {
          en: "I use the OSI model as a structured troubleshooting checklist, usually working bottom-up from Layer 1 physical link to Layer 7 application.",
          ms: "Saya guna model OSI sebagai senarai semak troubleshooting yang tersusun, biasanya dari bawah ke atas bermula Layer 1 fizikal hingga Layer 7 aplikasi.",
        },
        {
          en: "During encapsulation, each layer wraps the upper-layer PDU with its own header, and Layer 2 also appends an FCS trailer for error detection.",
          ms: "Semasa encapsulation, setiap lapisan membalut PDU lapisan atas dengan headernya sendiri, dan Layer 2 turut menambah trailer FCS untuk pengesanan ralat.",
        },
      ],
    },
  ],
  cards: [
    { id: "L1-1-c1", front: "OSI 7 Layers (L1 → L7)", back: "1 Physical, 2 Data Link, 3 Network, 4 Transport, 5 Session, 6 Presentation, 7 Application", hint: "Please Do Not Throw Sausage Pizza Away" },
    { id: "L1-1-c2", front: "Encapsulation", back: "Proses menambah header (dan trailer FCS di L2) semasa data turun dari L7 ke L1.", hint: "Bungkus berlapis" },
    { id: "L1-1-c3", front: "De-encapsulation", back: "Proses menanggalkan header satu per satu di penerima dari L1 naik ke L7.", hint: "Buka bungkusan" },
    { id: "L1-1-c4", front: "Which OSI layer adds a trailer (FCS)?", back: "Layer 2 — Data Link (Ethernet Frame Check Sequence).", hint: "Satu-satunya lapisan ada trailer" },
    { id: "L1-1-c5", front: "Layer 3 vs Layer 2 addressing", back: "Layer 3 guna alamat logikal (IP) untuk routing; Layer 2 guna alamat fizikal (MAC) untuk LAN setempat.", hint: "IP vs MAC" },
  ],
  sources: [
    { label: "ISO/IEC 7498-1 — OSI Basic Reference Model", url: "https://www.iso.org/standard/20269.html" },
    { label: "Cloudflare Learning — What is the OSI Model?", url: "https://www.cloudflare.com/learning/ddos/glossary/open-systems-interconnection-model-osi/" },
  ],
};
