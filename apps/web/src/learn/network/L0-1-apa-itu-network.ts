import type { Lesson } from "../types.ts";

export const L0_1: Lesson = {
  id: "L0-1-apa-itu-network",
  level: 0,
  title: "Apa itu network & kenapa penting",
  minutes: 8,
  summary: "Asas rangkaian komputer: nod, pautan, protokol, dan bagaimana data bergerak dari satu peranti ke peranti lain.",
  blocks: [
    {
      type: "hook",
      text: "Bila kau hantar mesej WhatsApp dari telefon di rumah dan sampai ke telefon kawan dalam 0.2 saat — apa sebenarnya yang berlaku di belakang tabir?",
    },
    {
      type: "analogy",
      title: "Sistem Pos & Jalan Raya",
      text: "Bayangkan **network** (rangkaian) macam sistem pos moden. Setiap rumah ialah sebuah peranti (**host** / **node**). Jalan raya dan lebuh raya ialah kabel dan gelombang Wi-Fi (**media**). Peraturan cara menulis alamat sampul surat supaya posmen faham ialah **protocol** (protokol). Tanpa protokol yang sama, surat tak akan sampai.",
    },
    {
      type: "text",
      heading: "Tiga bahan utama dalam setiap rangkaian",
      md: `Secara ringkas, **computer network** ialah dua atau lebih peranti yang disambungkan supaya dapat berkongsi data dan sumber (fail, pencetak, internet, atau servis aplikasi).

Setiap rangkaian dibina daripada tiga komponen asas:

- **End devices (Host):** Peranti yang mencipta atau menerima data — contohnya PC, laptop, telefon, pelayan (**server**), dan Raspberry Pi.
- **Intermediary devices:** Peranti yang mengurus dan menghantar trafik di tengah jalan — seperti **switch**, **router**, **access point (AP)**, dan **firewall**.
- **Network media & Protocols:** Saluran fizikal atau tanpa wayar (kabel tembaga, gentian optik, Wi-Fi) serta peraturan komunikasi bersama seperti **Ethernet**, **IP**, **TCP**, dan **HTTP**.

Data besar (contohnya gambar 5 MB) tidak dihantar sekaligus dalam satu ketulan. Ia dipecahkan kepada kepingan kecil yang dipanggil **packet** (paket) supaya boleh berkongsi jalan dengan pengguna lain dan dihantar semula jika ada yang hilang.`,
    },
    {
      type: "table",
      title: "Kenapa organisasi perlukan Network Engineer?",
      head: ["Keperluan", "Maksud mudah", "Contoh harian"],
      rows: [
        ["Connectivity (Sambungan)", "Semua peranti boleh berhubung dengan stabil", "PC ofis dapat capai server, printer, dan cloud"],
        ["Availability (Ketersediaan)", "Sistem kekal hidup walaupun satu talian putus", "Talian internet sandaran (failover) untuk pejabat"],
        ["Security (Keselamatan)", "Hanya orang dan trafik yang sah dibenarkan", "Firewall, VPN, dan pengasingan rangkaian tetamu"],
        ["Performance (Prestasi)", "Laju, lengah masa rendah, tiada sangkut", "Mesyuarat Zoom/Meet lancar tanpa suara putus-putus"],
      ],
    },
    {
      type: "realworld",
      text: "Dalam setup kau sendiri, rangkaian sudah pun bekerja setiap saat: PC rumah berhubung dengan PC pejabat melalui **Tailscale**, aplikasi MyOfis pada port `8788` didedahkan ke internet melalui **Cloudflare Tunnel**, dan peranti iRIV (Raspberry Pi CM5) di pejabat boleh dicapai melalui nama `iriv.local`. Semua ini ialah contoh nyata konsep rangkaian.",
    },
    {
      type: "lab",
      title: "Lab Mini: Semak sambungan rangkaian PC Windows kau",
      steps: [
        {
          do: "Buka PowerShell atau Command Prompt, kemudian taip `ipconfig` dan tekan Enter.",
          expect: "Kau akan nampak senarai adapter (Wi-Fi atau Ethernet) bersama IPv4 Address, Subnet Mask, dan Default Gateway.",
        },
        {
          do: "Taip `ping -n 4 1.1.1.1` untuk uji sambungan terus ke pelayan DNS Cloudflare.",
          expect: "4 baris `Reply from 1.1.1.1: bytes=32 time=...ms TTL=...` dengan `0% loss`.",
        },
      ],
    },
    {
      type: "mistake",
      items: [
        "Menyangka Wi-Fi sama dengan Internet — Wi-Fi cuma pautan tanpa wayar setempat ke router; internet ialah rangkaian global di luar router.",
        "Fikir data dihantar sebagai satu fail besar — sebenarnya data dipecahkan kepada paket kecil yang boleh melalui laluan berbeza.",
        "Abaikan protokol: dua peranti yang bersambung dengan kabel fizikal tetap gagal berkomunikasi jika tidak menggunakan protokol yang serasi.",
      ],
    },
    {
      type: "quiz",
      questions: [
        {
          id: "q1",
          kind: "single",
          prompt: "Apakah nama peraturan bersama yang membolehkan dua peranti berlainan jenama memahami data antara satu sama lain?",
          options: [
            { label: "Topology", explain: "Topologi merujuk kepada susun atur fizikal atau logikal rangkaian, bukan peraturan format data." },
            { label: "Protocol", explain: "Betul! Protocol (seperti Ethernet, IP, TCP, HTTP) menetapkan format mesej, alamat, dan cara balasan." },
            { label: "Media", explain: "Media ialah saluran fizikal atau tanpa wayar seperti kabel UTP, fiber, atau Wi-Fi." },
            { label: "Bandwidth", explain: "Bandwidth ialah kapasiti maksimum saluran dalam bit sesaat." },
          ],
          answer: 1,
        },
        {
          id: "q2",
          kind: "single",
          prompt: "Antara berikut, yang manakah dikelaskan sebagai end device (host)?",
          options: [
            { label: "Switch pejabat", explain: "Switch ialah intermediary device yang meneruskan trafik antara host." },
            { label: "Router", explain: "Router ialah intermediary device yang menghubungkan rangkaian berbeza." },
            { label: "Raspberry Pi (iRIV) yang menjalankan servis", explain: "Betul! Peranti yang mencipta atau menerima trafik aplikasi ialah end device (host)." },
            { label: "Kabel Cat6", explain: "Kabel Cat6 ialah network media." },
          ],
          answer: 2,
        },
        {
          id: "q3",
          kind: "multi",
          prompt: "Kenapa data dipecahkan kepada paket kecil sebelum dihantar melalui rangkaian? (Pilih semua yang betul)",
          options: [
            { label: "Membolehkan ramai pengguna berkongsi saluran yang sama secara serentak", explain: "Betul! Packet switching membenarkan multiplexing trafik ramai pengguna pada satu pautan." },
            { label: "Jika satu paket rosak atau hilang, cuma paket itu perlu dihantar semula", explain: "Betul! Ini jauh lebih cekap berbanding menghantar semula keseluruhan fail." },
            { label: "Supaya kabel Ethernet tidak menjadi panas", explain: "Salah — pemecahan paket adalah untuk perkongsian pautan dan kebolehpercayaan, bukan suhu kabel." },
          ],
          answers: [0, 1],
        },
      ],
    },
    {
      type: "interview",
      lines: [
        {
          en: "A computer network connects end devices through intermediary devices and media using shared protocols like Ethernet, IP, and TCP.",
          ms: "Rangkaian komputer menghubungkan peranti hujung melalui peranti perantara dan media menggunakan protokol bersama seperti Ethernet, IP, dan TCP.",
        },
        {
          en: "Data is broken into small packets so multiple users can share links efficiently and only lost packets need to be retransmitted.",
          ms: "Data dipecahkan kepada paket kecil supaya ramai pengguna boleh berkongsi pautan dengan cekap dan hanya paket yang hilang perlu dihantar semula.",
        },
      ],
    },
  ],
  cards: [
    { id: "L0-1-c1", front: "End device (Host)", back: "A device that originates or receives network data (PC, phone, server, Raspberry Pi).", hint: "Peranti hujung yang guna data" },
    { id: "L0-1-c2", front: "Intermediary device", back: "A device that connects hosts and forwards traffic (switch, router, AP, firewall).", hint: "Peranti tengah yang urus lalu lintas" },
    { id: "L0-1-c3", front: "Protocol", back: "A formal set of rules defining message format, addressing, timing, and error handling between communicating devices.", hint: "Peraturan bahasa bersama dalam rangkaian" },
    { id: "L0-1-c4", front: "Packet switching", back: "Breaking data into small packets that share network links and are reassembled at the destination.", hint: "Pecah data kepada paket kecil" },
  ],
  sources: [
    { label: "Cisco — What Is Computer Networking?", url: "https://www.cisco.com/site/us/en/learn/topics/networking/what-is-computer-networking.html" },
    { label: "RFC 1122 — Requirements for Internet Hosts", url: "https://datatracker.ietf.org/doc/html/rfc1122" },
  ],
};
