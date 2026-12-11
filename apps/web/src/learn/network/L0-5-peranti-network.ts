import type { Lesson } from "../types.ts";

export const L0_5: Lesson = {
  id: "L0-5-peranti-network",
  level: 0,
  title: "Peranti: hub, switch, router, AP, firewall, modem, ONT",
  minutes: 12,
  summary: "Siapa buat apa dalam rangkaian: perbezaan fungsi Layer 1/2/3 antara hub, switch, router, access point, firewall, modem, dan ONT.",
  blocks: [
    {
      type: "hook",
      text: "Di rumah cuma ada satu kotak putih 'Wi-Fi router' — kenapa di pejabat dan pusat data, tugas itu dipecahkan kepada 5 atau 6 peranti berasingan?",
    },
    {
      type: "analogy",
      title: "Pembesar Suara vs Penyambut Tetamu vs Pos Besar",
      text: "**Hub** macam orang menjerit pakai pembesar suara — semua orang dalam bilik dengar walaupun mesej itu untuk seorang sahaja. **Switch** macam penyambut tetamu yang tahu meja setiap staf (guna alamat MAC) dan serahkan surat terus ke meja yang betul. **Router** pula macam pejabat pos besar yang menghantar surat keluar ke bandar/rangkaian lain (guna alamat IP). **Firewall** ialah pengawal keselamatan di pintu masuk yang menyemak senarai tetamu sebelum membenarkan sesiapa masuk.",
    },
    {
      type: "text",
      heading: "7 Peranti Rangkaian Wajib Kenal",
      md: `Kotak "Wi-Fi router" di rumah sebenarnya menggabungkan **router + switch (4 port) + wireless AP + firewall asas** dalam satu kotak kecil. Dalam rangkaian profesional, setiap peranan dipisahkan:

- **Hub (Layer 1 — legasi):** Mengulang isyarat elektrik ke **semua port lain** tanpa memahami alamat. Semua port berkongsi satu **collision domain** dan berjalan secara **half-duplex**. Sudah digantikan sepenuhnya oleh switch.
- **Switch (Layer 2):** Belajar alamat **MAC** setiap peranti dan meneruskan **frame** hanya ke port destinasi. Setiap port ialah collision domain berasingan dan menyokong **full-duplex** (hantar & terima serentak).
- **Router (Layer 3):** Menghubungkan **rangkaian berbeza** (contohnya LAN pejabat ke WAN/Internet atau antara dua subnet) berdasarkan alamat **IP** dan jadual **routing**. Router memecahkan **broadcast domain**.
- **Access Point / AP (Layer 2):** Menyambungkan peranti tanpa wayar (**Wi-Fi / IEEE 802.11**) ke rangkaian kabel Ethernet (LAN). AP sendiri bukan router — ia cuma jambatan antara udara dan kabel.
- **Firewall:** Menapis trafik masuk dan keluar berdasarkan polisi keselamatan (IP, port, aplikasi, dan status sambungan — **stateful inspection**).
- **Modem:** Menukar isyarat analog/kabel koaksial/DSL daripada telco kepada data digital (modulate/demodulate).
- **ONT (Optical Network Terminal):** Untuk talian fiber seperti Unifi/TIME — menukar isyarat **cahaya optik (GPON)** dari kabel fiber ISP kepada **Ethernet** yang disambung ke port WAN router kau.`,
    },
    {
      type: "figure",
      component: "DeviceRoles",
      caption: "Pilih Hub, Switch, atau Router dan tekan Play untuk lihat perbezaan ke mana frame/paket dihantar.",
    },
    {
      type: "table",
      title: "Ringkasan peranti mengikut lapisan & domain",
      head: ["Peranti", "Lapisan utama", "Keputusan berdasarkan", "Fungsi teras"],
      rows: [
        ["Hub", "Layer 1 (Physical)", "Tiada (ulang ke semua port)", "1 collision domain, half-duplex (usang)"],
        ["Switch", "Layer 2 (Data Link)", "MAC address table", "Teruskan frame ke port tepat, full-duplex"],
        ["Access Point (AP)", "Layer 2 (Data Link)", "MAC / SSID (802.11 ↔ 802.3)", "Sambungkan klien Wi-Fi ke LAN berwayar"],
        ["Router", "Layer 3 (Network)", "IP address & Routing table", "Hubungkan rangkaian berbeza, pisah broadcast domain"],
        ["Firewall", "Layer 3–7", "Polisi, port, state, aplikasi", "Sekat trafik tidak sah antara zon rangkaian"],
        ["ONT / Modem", "Layer 1–2 (Edge)", "Penukaran media ISP ↔ Ethernet", "Tamatkan fiber GPON (ONT) atau kabel/DSL (Modem)"],
      ],
    },
    {
      type: "realworld",
      text: "Di rumah atau pejabat di Malaysia (Unifi/TIME), kabel fiber nipis dari luar masuk ke **ONT** (kotak kecil putih dari ISP), kemudian kabel Ethernet menyambung ONT ke **Router** (atau gabungan Router+AP), dan dari situ ke **Switch** pejabat tempat PC dan iRIV bersambung. Di hadapan MyOfis pula, **Cloudflare Tunnel + Access** bertindak sebagai lapisan keselamatan tambahan tanpa perlu membuka port firewall router kau ke internet awam.",
    },
    {
      type: "mistake",
      items: [
        "Memanggil ONT fiber sebagai 'router' — ONT cuma penukar media optik-ke-Ethernet (walaupun sesetengah ISP membekalkan unit kombo ONT+Router).",
        "Menganggap Switch boleh menggantikan Router antara dua rangkaian berbeza — Switch Layer 2 hanya meneruskan trafik dalam subnet/VLAN yang sama.",
        "Menyangka Access Point mencipta rangkaian IP baharu — AP biasa cuma memanjangkan LAN/VLAN sedia ada ke Wi-Fi.",
      ],
    },
    {
      type: "quiz",
      questions: [
        {
          id: "q1",
          kind: "single",
          prompt: "PC A menghantar frame ke PC B. Peranti manakah yang menyalin frame itu ke SEMUA port lain walaupun ia sudah tahu lokasi PC B?",
          options: [
            { label: "Switch", explain: "Switch hanya hantar ke port PC B selepas belajar alamat MAC PC B." },
            { label: "Hub", explain: "Betul! Hub ialah peranti Layer 1 yang tidak mempunyai jadual MAC dan sentiasa mengulang isyarat ke semua port lain." },
            { label: "Router", explain: "Router menghantar paket berdasarkan alamat IP ke rangkaian destinasi sahaja." },
          ],
          answer: 1,
        },
        {
          id: "q2",
          kind: "single",
          prompt: "Peranti manakah yang bertanggungjawab menghantar trafik daripada LAN pejabat ke rangkaian lain (seperti Internet) menggunakan alamat IP?",
          options: [
            { label: "Access Point", explain: "AP menghubungkan klien Wi-Fi ke LAN berwayar pada Layer 2." },
            { label: "Router", explain: "Betul! Router membuat keputusan laluan antara rangkaian berbeza menggunakan jadual routing IP." },
            { label: "ONT", explain: "ONT menukar isyarat cahaya fiber ISP kepada Ethernet." },
          ],
          answer: 1,
        },
        {
          id: "q3",
          kind: "single",
          prompt: "Apakah fungsi utama ONT (Optical Network Terminal) pada sambungan fiber ISP?",
          options: [
            { label: "Menapis trafik aplikasi HTTP", explain: "Itu tugas firewall / WAF." },
            { label: "Menukar isyarat cahaya gentian optik (GPON) kepada isyarat Ethernet untuk router", explain: "Betul! ONT menamatkan talian fiber optik dari ISP dan menyerahkan sambungan Ethernet ke router." },
            { label: "Memancarkan isyarat Wi-Fi ke bilik mesyuarat", explain: "Itu tugas Wireless Access Point (AP)." },
          ],
          answer: 1,
        },
        {
          id: "q4",
          kind: "multi",
          prompt: "Mengapa Switch jauh lebih baik daripada Hub? (Pilih semua yang betul)",
          options: [
            { label: "Setiap port switch ialah collision domain berasingan", explain: "Betul! Ini menghapuskan pelanggaran frame antara port." },
            { label: "Menyokong full-duplex (hantar dan terima serentak)", explain: "Betul! Hub terhad kepada half-duplex." },
            { label: "Menghantar frame hanya ke port destinasi selepas belajar alamat MAC", explain: "Betul! Ini mengurangkan kesesakan dan meningkatkan privasi trafik setempat." },
          ],
          answers: [0, 1, 2],
        },
      ],
    },
    {
      type: "interview",
      lines: [
        {
          en: "A hub operates at Layer 1 and repeats traffic to every port in a single collision domain, while a Layer 2 switch learns MAC addresses and forwards frames out only the destination port in full-duplex.",
          ms: "Hub beroperasi pada Layer 1 dan mengulang trafik ke semua port dalam satu collision domain, manakala switch Layer 2 belajar alamat MAC dan meneruskan frame hanya ke port destinasi dalam mod full-duplex.",
        },
        {
          en: "A router works at Layer 3 to forward packets between different IP networks and separates broadcast domains.",
          ms: "Router beroperasi pada Layer 3 untuk meneruskan paket antara rangkaian IP berbeza dan memisahkan broadcast domain.",
        },
      ],
    },
  ],
  cards: [
    { id: "L0-5-c1", front: "Hub (Layer 1)", back: "Repeats electrical signals to all other ports; single collision domain, half-duplex (legacy).", hint: "Peranti L1 yang jerit ke semua port" },
    { id: "L0-5-c2", front: "Switch (Layer 2)", back: "Forwards Ethernet frames using a MAC address table; per-port collision domain, full-duplex.", hint: "Peranti L2 guna jadual MAC" },
    { id: "L0-5-c3", front: "Router (Layer 3)", back: "Forwards packets between different IP networks using a routing table; separates broadcast domains.", hint: "Peranti L3 hubung rangkaian berbeza" },
    { id: "L0-5-c4", front: "Wireless Access Point (AP)", back: "Bridges IEEE 802.11 Wi-Fi clients onto a wired Ethernet LAN at Layer 2.", hint: "Jambatan Wi-Fi ke kabel LAN" },
    { id: "L0-5-c5", front: "Firewall", back: "Security device that permits or denies traffic between zones based on rules and connection state.", hint: "Pengawal penapis trafik" },
    { id: "L0-5-c6", front: "ONT (Optical Network Terminal)", back: "Terminates ISP fiber (GPON) and converts optical signals to Ethernet for the router.", hint: "Kotak penukar cahaya fiber ke Ethernet" },
  ],
  sources: [
    { label: "Cisco — Router vs. Switch: What's the Difference?", url: "https://www.cisco.com/site/us/en/learn/topics/networking/what-is-a-network-switch.html" },
    { label: "IEEE 802.3 — Ethernet Standard", url: "https://standards.ieee.org/ieee/802.3/10422/" },
  ],
};
