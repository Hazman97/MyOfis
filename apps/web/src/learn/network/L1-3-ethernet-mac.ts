import type { Lesson } from "../types.ts";

export const L1_3: Lesson = {
  id: "L1-3-ethernet-mac",
  level: 1,
  title: "Ethernet, Alamat MAC & Format Frame",
  minutes: 13,
  summary: "Struktur alamat MAC 48-bit (OUI + NIC), jenis trafik Unicast/Broadcast/Multicast, dan medan dalam frame Ethernet II.",
  blocks: [
    {
      type: "hook",
      text: "Kalau alamat IP boleh berubah setiap kali kau tukar Wi-Fi, macam mana switch pejabat tahu peranti mana yang sebenar-benarnya disambung ke port kabel itu?",
    },
    {
      type: "analogy",
      title: "Nombor Kad Pengenalan (IC) vs Alamat Rumah",
      text: "**Alamat MAC** ibarat nombor IC yang dicetak kekal pada kad rangkaian (**NIC**) sejak keluar kilang — ia mengikut peranti ke mana sahaja. **Alamat IP** pula ibarat alamat rumah sewa yang boleh bertukar bila kau pindah pejabat atau sambung Wi-Fi lain.",
    },
    {
      type: "text",
      heading: "Anatomi Alamat MAC (48-Bit / 6 Byte)",
      md: [
        "**MAC (Media Access Control)** ialah alamat fizikal Layer 2 sepanjang **48 bit** yang ditulis sebagai **12 digit hexadecimal** (contoh: `A8:5E:45:10:0B:FF` atau gaya Cisco `a85e.4510.0bff`):",
        "",
        "- **24 bit pertama (6 digit hex pertama) — OUI (Organizationally Unique Identifier):** Ditetapkan oleh **IEEE** kepada pengeluar (contoh: Cisco, Intel, Apple, Espressif).",
        "- **24 bit terakhir (6 digit hex terakhir) — NIC Specific:** Nombor siri unik yang ditetapkan oleh pengeluar untuk kad rangkaian itu.",
        "",
        "### Jenis Alamat Destinasi Layer 2",
        "- **Unicast:** Dihantar kepada satu peranti sahaja (contoh `BB:BB:BB:BB:BB:BB`).",
        "- **Broadcast:** `FF:FF:FF:FF:FF:FF` — dihantar kepada **semua** peranti dalam broadcast domain (LAN) yang sama.",
        "- **Multicast:** Dihantar kepada sekumpulan peranti yang melanggan (untuk IPv4 multicast, bermula dengan `01:00:5E`).",
      ].join("\n"),
    },
    {
      type: "table",
      title: "Format Frame Ethernet II (IEEE 802.3 — saiz standard 64 hingga 1518 byte)",
      head: ["Medan", "Saiz", "Fungsi"],
      rows: [
        ["Preamble + SFD", "7 + 1 byte", "Menyelaraskan jam penerima; SFD (10101011) menandakan frame bermula (tidak dikira dalam 64–1518 byte)"],
        ["Destination MAC", "6 byte", "Alamat MAC penerima hop seterusnya (atau FF:FF:FF:FF:FF:FF untuk broadcast)"],
        ["Source MAC", "6 byte", "Alamat MAC pengirim frame"],
        ["EtherType", "2 byte", "Protokol L3 di dalam payload: `0x0800` = IPv4, `0x0806` = ARP, `0x86DD` = IPv6"],
        ["Payload (Data)", "46 – 1500 byte", "Paket IP atau ARP (MTU standard Ethernet ialah 1500 byte; jika < 46 byte, padding ditambah)"],
        ["FCS (CRC-32)", "4 byte", "Frame Check Sequence — jika rosak semasa transit, frame terus digugurkan (tiada pemulihan di L2)"],
      ],
    },
    {
      type: "realworld",
      text: "Bila kau tetapkan **DHCP reservation** di router pejabat supaya PC MyOfis atau peranti iRIV sentiasa mendapat IP tetap yang sama, router sebenarnya memadankan **alamat MAC** kad rangkaian peranti tersebut!",
    },
    {
      type: "lab",
      title: "Lab Mini: Semak Alamat MAC PC Kau",
      steps: [
        {
          do: "Buka PowerShell / Command Prompt dan jalankan `ipconfig /all` (atau `getmac /v`).",
          expect: "Cari baris `Physical Address` — kau akan lihat 6 pasang digit hex seperti `A8-5E-45-10-0B-FF`.",
        },
        {
          do: "Ambil 3 pasang pertama (OUI) dan cari siapa pengeluar kad rangkaian PC kau.",
          expect: "OUI tersebut sepadan dengan pengeluar cip Wi-Fi/Ethernet kau (contoh Intel, Realtek, atau MediaTek).",
        },
      ],
    },
    {
      type: "mistake",
      items: [
        "Menyangka saiz minimum frame Ethernet ialah 46 byte — **46 byte** ialah saiz minimum *payload*, manakala saiz minimum keseluruhan frame (Header 14 + Payload 46 + FCS 4) ialah **64 byte**.",
        "Menganggap Ethernet membetulkan frame yang rosak — **FCS hanya mengesan ralat** dan terus menggugurkan frame rosak; pemulihan dilakukan oleh protokol lapisan atas seperti **TCP**.",
        "Lupa nilai **EtherType** utama: `0x0800` (IPv4), `0x0806` (ARP), `0x86DD` (IPv6).",
      ],
    },
    {
      type: "quiz",
      questions: [
        {
          id: "q1",
          kind: "single",
          prompt: "Berapakah panjang alamat MAC dalam bit dan apakah fungsi 24 bit pertamanya?",
          options: [
            { label: "32 bit; mengenal pasti rangkaian", explain: "32 bit ialah panjang IPv4, bukan MAC." },
            { label: "48 bit; OUI mengenal pasti pengeluar perkakasan", explain: "Tepat! Alamat MAC ialah 48 bit: 24 bit OUI (pengeluar) + 24 bit NIC." },
            { label: "64 bit; mengenal pasti port switch", explain: "MAC ialah 48 bit (6 byte)." },
            { label: "128 bit; alamat global internet", explain: "128 bit ialah panjang IPv6." },
          ],
          answer: 1,
        },
        {
          id: "q2",
          kind: "text",
          prompt: "Apakah alamat MAC broadcast Layer 2? (tulis format `FF:FF:FF:FF:FF:FF`)",
          placeholder: "FF:FF:FF:FF:FF:FF",
          accept: ["ff:ff:ff:ff:ff:ff", "ff-ff-ff-ff-ff-ff", "ffff.ffff.ffff"],
          explain: "Semua 48 bit bernilai 1 = FF:FF:FF:FF:FF:FF ialah alamat broadcast Layer 2.",
        },
        {
          id: "q3",
          kind: "single",
          prompt: "Apa yang berlaku apabila switch/NIC mengesan kegagalan semakan FCS (CRC-32) pada frame Ethernet?",
          options: [
            { label: "Switch membetulkan bit yang rosak secara automatik", explain: "Ethernet FCS adalah untuk pengesanan ralat sahaja, bukan pembetulan." },
            { label: "Frame digugurkan secara senyap (dropped)", explain: "Betul! L2 menggugurkan frame rosak; jika perlu, L4 TCP akan menghantar semula." },
            { label: "Switch menghantar ICMP Time Exceeded", explain: "ICMP Time Exceeded ialah L3 berkaitan TTL." },
            { label: "Frame ditukar kepada broadcast", explain: "Frame rosak tidak pernah diflood." },
          ],
          answer: 1,
        },
      ],
    },
    {
      type: "interview",
      lines: [
        {
          en: "A MAC address is a 48-bit Layer 2 hardware identifier split into a 24-bit IEEE OUI and a 24-bit vendor-assigned NIC value.",
          ms: "Alamat MAC ialah pengecam perkakasan Layer 2 sepanjang 48 bit yang terbahagi kepada 24-bit OUI IEEE dan 24-bit nilai NIC daripada pengeluar.",
        },
        {
          en: "Standard Ethernet II frames carry up to a 1500-byte MTU payload and use a 4-byte FCS trailer to drop corrupted frames.",
          ms: "Frame Ethernet II standard membawa payload MTU sehingga 1500 byte dan menggunakan trailer FCS 4 byte untuk menggugurkan frame yang rosak.",
        },
      ],
    },
  ],
  cards: [
    { id: "L1-3-c1", front: "MAC Address length & parts", back: "48 bits (12 hex digits): 24-bit OUI (vendor) + 24-bit NIC specific.", hint: "6 byte" },
    { id: "L1-3-c2", front: "Layer 2 Broadcast MAC", back: "FF:FF:FF:FF:FF:FF", hint: "Semua bit 1" },
    { id: "L1-3-c3", front: "Ethernet II standard MTU", back: "1500 bytes (frame size 64–1518 bytes without 802.1Q tag).", hint: "Payload maksima" },
    { id: "L1-3-c4", front: "EtherType values: IPv4, ARP, IPv6", back: "0x0800 = IPv4, 0x0806 = ARP, 0x86DD = IPv6", hint: "2 byte dalam Ethernet header" },
    { id: "L1-3-c5", front: "What does Ethernet FCS do on error?", back: "Detects corruption (CRC-32) and drops the frame — no L2 retransmission.", hint: "Trailer 4 byte" },
  ],
  sources: [
    { label: "IEEE 802.3 — Ethernet Standard", url: "https://standards.ieee.org/ieee/802.3/10422/" },
    { label: "IANA — IEEE 802 Numbers (EtherType)", url: "https://www.iana.org/assignments/ieee-802-numbers/ieee-802-numbers.xhtml" },
  ],
};
