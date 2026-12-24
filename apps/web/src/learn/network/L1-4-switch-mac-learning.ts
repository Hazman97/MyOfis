import type { Lesson } from "../types.ts";

export const L1_4: Lesson = {
  id: "L1-4-switch-mac-learning",
  level: 1,
  title: "Switch Belajar MAC (MAC Table & Flooding)",
  minutes: 12,
  summary: "Bagaimana switch membina MAC address table daripada Source MAC, bila ia flood vs forward unicast, dan aging timer.",
  blocks: [
    {
      type: "hook",
      text: "Bila kau cucuk switch baru keluar kotak tanpa sebarang konfigurasi, macam mana ia tahu port mana bersambung ke PC mana?",
    },
    {
      type: "analogy",
      title: "Penyambut Tetamu Pejabat yang Catat Nama",
      text: "Bayangkan penyambut tetamu baru belum kenal sesiapa. Bila Ali (dari Bilik 1) hantar nota kepada Siti, penyambut tetamu terus catat: **'Ali = Bilik 1'**. Kerana dia belum tahu bilik Siti, dia umumkan nota itu ke semua bilik lain (**flood**). Sebaik Siti membalas dari Bilik 2, penyambut tetamu catat **'Siti = Bilik 2'**. Selepas itu, semua surat antara Ali dan Siti terus dihantar ke bilik yang tepat!",
    },
    {
      type: "text",
      heading: "4 Operasi Utama Layer 2 Switch",
      md: [
        "Switch menyimpan jadual **MAC Address Table** (juga dipanggil **CAM table**) yang memetakan alamat MAC kepada nombor port fizikal:",
        "",
        "1. **Learn (Belajar):** Setiap kali frame masuk ke satu port, switch membaca **Source MAC** dan mencatatnya bersama port masuk (dan VLAN). Jika rekod sudah ada, **aging timer** diset semula (lalai **300 saat / 5 minit** pada Cisco IOS).",
        "2. **Forward (Hantar Unicast):** Switch semak **Destination MAC** dalam jadual. Jika dijumpai pada port lain, frame dihantar keluar melalui **satu port itu sahaja**.",
        "3. **Flood (Banjirkan):** Switch menghantar salinan frame ke **semua port aktif dalam VLAN yang sama KECUALI port asal** apabila destinasi ialah:",
        "   - **Unknown Unicast** (MAC destinasi belum ada dalam jadual),",
        "   - **Broadcast** (`FF:FF:FF:FF:FF:FF`), atau",
        "   - **Multicast** (tanpa IGMP snooping).",
        "4. **Filter:** Jika Destination MAC berada pada **port yang sama** dengan port masuk (contohnya dua PC di belakang hub lama), switch menggugurkan frame tersebut supaya tidak berulang.",
      ].join("\n"),
    },
    {
      type: "figure",
      component: "MacLearning",
      caption: "Ikuti langkah demi langkah: A→B mencetuskan unknown unicast flooding, B→A dan C→A dihantar terus secara unicast, dan entri lama tamat tempoh selepas 300 saat.",
    },
    {
      type: "realworld",
      text: "Pada switch pejabat, setiap port ialah satu **collision domain** yang berasingan (full-duplex, tiada pelanggaran frame), tetapi semua port dalam VLAN yang sama masih berkongsi satu **broadcast domain**. Sebab itulah di Level 3 nanti kita belajar **VLAN** untuk memecahkan broadcast domain yang terlalu besar.",
    },
    {
      type: "lab",
      title: "Lab Mini: Baca Keputusan Switch",
      steps: [
        {
          do: "Mainkan animasi `MacLearning` di atas dan perhatikan Langkah 2 (PC A → PC B).",
          expect: "Switch belajar `AA:AA → Fa0/1` (daripada Source MAC) tetapi belum tahu `BB:BB`, jadi frame diflood ke Fa0/2, Fa0/3, dan Fa0/4 (TIDAK kembali ke Fa0/1).",
        },
        {
          do: "Pada Cisco IOS (Packet Tracer), arahan untuk melihat jadual ini ialah `show mac address-table`.",
          expect: "Ia memaparkan kolum VLAN, Mac Address, Type (`DYNAMIC` / `STATIC`), dan Ports.",
        },
      ],
    },
    {
      type: "mistake",
      items: [
        "Menyangka switch belajar daripada **Destination MAC** — salah! Switch **sentiasa belajar daripada Source MAC** dan membuat keputusan forwarding menggunakan **Destination MAC**.",
        "Ingat switch flood ke *semua* port termasuk port masuk — salah! Switch **tidak pernah** menghantar frame keluar semula melalui port tempat ia masuk.",
        "Menganggap satu port switch boleh menyimpan hanya satu MAC — sebenarnya satu port uplink (yang bersambung ke switch lain atau AP Wi-Fi) boleh mempunyai **puluhan atau ratusan alamat MAC** dalam jadual!",
      ],
    },
    {
      type: "quiz",
      questions: [
        {
          id: "q1",
          kind: "single",
          prompt: "Medan manakah dalam frame Ethernet yang digunakan oleh switch untuk MEMPELAJARI alamat MAC baru ke dalam CAM table?",
          options: [
            { label: "Destination MAC", explain: "Destination MAC digunakan untuk keputusan forward/flood, bukan untuk belajar." },
            { label: "Source MAC", explain: "Betul! Switch sentiasa belajar daripada Source MAC frame yang masuk." },
            { label: "Source IP", explain: "Switch L2 tidak membaca header L3 IP untuk membina MAC table." },
            { label: "EtherType", explain: "EtherType hanya menyatakan jenis protokol L3." },
          ],
          answer: 1,
        },
        {
          id: "q2",
          kind: "single",
          prompt: "Frame unicast masuk di port Fa0/1 tetapi Destination MAC tiada dalam MAC address table. Apakah tindakan switch?",
          options: [
            { label: "Gugurkan frame (drop)", explain: "Switch tidak menggugurkan unknown unicast." },
            { label: "Flood ke semua port dalam VLAN sama KECUALI Fa0/1", explain: "Tepat! Unknown unicast diflood ke semua port lain dalam VLAN yang sama." },
            { label: "Hantar ARP Request kepada semua PC", explain: "Switch L2 tidak menjana paket ARP untuk trafik pengguna." },
            { label: "Hantar semula keluar melalui Fa0/1", explain: "Switch tidak pernah menghantar frame balik ke port masuk." },
          ],
          answer: 1,
        },
        {
          id: "q3",
          kind: "text",
          prompt: "Apakah tempoh lalai (dalam saat) MAC address aging timer pada switch Cisco IOS?",
          placeholder: "Contoh: 300",
          accept: ["300", "300s", "300 s", "300 saat"],
          explain: "Lalai Cisco IOS ialah 300 saat (5 minit) tanpa trafik daripada MAC tersebut.",
        },
      ],
    },
    {
      type: "interview",
      lines: [
        {
          en: "A Layer 2 switch builds its MAC table by reading the source MAC of incoming frames and forwards based on the destination MAC.",
          ms: "Switch Layer 2 membina jadual MAC dengan membaca Source MAC frame yang masuk dan menghantar berdasarkan Destination MAC.",
        },
        {
          en: "If the destination MAC is unknown, the switch floods the frame out all other ports in the same VLAN except the ingress port.",
          ms: "Jika Destination MAC tidak diketahui, switch akan flood frame itu ke semua port lain dalam VLAN yang sama kecuali port masuk.",
        },
      ],
    },
  ],
  cards: [
    { id: "L1-4-c1", front: "How does a switch learn MAC addresses?", back: "By inspecting the Source MAC address of every incoming frame and mapping it to the ingress port.", hint: "Source, bukan Destination" },
    { id: "L1-4-c2", front: "Unknown Unicast Flooding", back: "When a destination MAC is not in the CAM table, the switch floods the frame out all other ports in the same VLAN.", hint: "Kecuali port masuk" },
    { id: "L1-4-c3", front: "Default Cisco MAC aging timer", back: "300 seconds (5 minutes).", hint: "5 minit" },
    { id: "L1-4-c4", front: "Can one switch port have multiple MAC addresses?", back: "Yes — e.g., an uplink port connected to another switch, a wireless AP, or a hypervisor host.", hint: "Uplink / AP" },
  ],
  sources: [
    { label: "IEEE 802.1D / 802.1Q — MAC Bridges & Learning Process", url: "https://standards.ieee.org/ieee/802.1Q/10323/" },
    { label: "Cisco — Configuring the MAC Address Table", url: "https://www.cisco.com/c/en/us/td/docs/switches/lan/catalyst2960/software/release/12-2_55_se/configuration/guide/scg_2960/swadmin.html" },
  ],
};
