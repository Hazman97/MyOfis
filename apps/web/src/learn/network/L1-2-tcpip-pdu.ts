import type { Lesson } from "../types.ts";

export const L1_2: Lesson = {
  id: "L1-2-tcpip-pdu",
  level: 1,
  title: "TCP/IP Model & PDU (Bits, Frame, Packet, Segment)",
  minutes: 10,
  summary: "Bagaimana model praktikal TCP/IP 4 lapisan memeta kepada OSI 7 lapisan, dan nama PDU yang tepat pada setiap lapisan.",
  blocks: [
    {
      type: "hook",
      text: "Kalau internet sebenar dibina menggunakan model TCP/IP (4 lapisan), kenapa semua buku dan peperiksaan CCNA masih bercakap tentang OSI 7 lapisan?",
    },
    {
      type: "analogy",
      title: "Peta Ringkas vs Peta Terperinci",
      text: "**Model TCP/IP** ialah enjin sebenar yang berjalan di seluruh internet hari ini — ringkas dengan 4 lapisan (Application, Transport, Internet, Network Access). **Model OSI** pula seperti pelan jurutera yang memecahkan bahagian atas dan bawah dengan lebih terperinci supaya senang kita sebut 'Layer 2' atau 'Layer 3' tanpa kekeliruan.",
    },
    {
      type: "text",
      heading: "Pemetaan TCP/IP ↔ OSI dan Nama PDU",
      md: [
        "Dalam **RFC 1122**, suite protokol internet **TCP/IP** dibahagikan kepada **4 lapisan** (ada buku moden seperti Cisco OCG menggunakan model 5 lapisan yang memecahkan Network Access kepada Data Link + Physical):",
        "",
        "- **Application (TCP/IP)** = OSI **L7 + L6 + L5** → PDU: **Data**",
        "- **Transport (TCP/IP)** = OSI **L4** → PDU: **Segment** (TCP) atau **Datagram** (UDP)",
        "- **Internet (TCP/IP)** = OSI **L3** → PDU: **Packet**",
        "- **Network Access / Link (TCP/IP)** = OSI **L2 + L1** → PDU: **Frame** (L2) dan **Bits** (L1)",
        "",
        "**PDU (Protocol Data Unit)** ialah istilah rasmi untuk bentuk data pada setiap lapisan. Dalam temuduga, memanggil frame Ethernet sebagai 'frame' dan bukannya 'packet' menunjukkan penguasaan asas yang kemas.",
      ].join("\n"),
    },
    {
      type: "figure",
      component: "EncapsulationStack",
      caption: "Perhatikan bagaimana nama PDU berubah pada setiap lapisan: Data → Segment → Packet → Frame → Bits.",
    },
    {
      type: "compare",
      left: "Model OSI (7 Lapisan)",
      right: "Model TCP/IP (4 Lapisan — RFC 1122)",
      rows: [
        { topic: "Tujuan utama", left: "Model rujukan teori & bahasa troubleshooting", right: "Seni bina protokol sebenar internet" },
        { topic: "Lapisan atas", left: "L7 Application, L6 Presentation, L5 Session", right: "Digabung menjadi 1 lapisan: Application" },
        { topic: "Lapisan tengah", left: "L4 Transport, L3 Network", right: "Transport, Internet" },
        { topic: "Lapisan bawah", left: "L2 Data Link, L1 Physical", right: "Digabung menjadi Network Access (Link)" },
      ],
    },
    {
      type: "realworld",
      text: "Bila kau buka **Wireshark** pada PC Windows untuk semak trafik MyOfis, panel tengah memaparkan 4–5 baris yang tepat mengikut lapisan TCP/IP: `Frame` (L1/meta), `Ethernet II` (L2), `Internet Protocol Version 4` (L3), `Transmission Control Protocol` (L4), dan `Hypertext Transfer Protocol` (L7).",
    },
    {
      type: "lab",
      title: "Lab Mini: Hafalan Pantas Urutan PDU",
      steps: [
        {
          do: "Ulang urutan dari atas ke bawah: **Data → Segment → Packet → Frame → Bits** (mnemonik: *Don't Some People Fear Birthdays*).",
          expect: "Kau boleh sebut serta-merta: L4 = Segment, L3 = Packet, L2 = Frame, L1 = Bits.",
        },
        {
          do: "Buka animasi `EncapsulationStack` dan berhenti di Langkah 2, 3, dan 4. Namakan PDU sebelum membaca kapsyen.",
          expect: "Langkah 2 = Segment (TCP), Langkah 3 = Packet (IP), Langkah 4 = Frame (Ethernet + FCS).",
        },
      ],
    },
    {
      type: "mistake",
      items: [
        "Menyamakan **Segment** dan **Datagram**: kedua-duanya L4, tetapi **Segment** ialah PDU untuk **TCP**, manakala **Datagram** ialah PDU untuk **UDP**.",
        "Keliru nama lapisan L3: dalam OSI ia dipanggil **Network**, tetapi dalam TCP/IP RFC 1122 ia dipanggil **Internet**.",
      ],
    },
    {
      type: "quiz",
      questions: [
        {
          id: "q1",
          kind: "single",
          prompt: "Apakah urutan PDU yang betul dari Layer 4 turun ke Layer 1?",
          options: [
            { label: "Packet → Segment → Frame → Bits", explain: "Terbalik antara L4 dan L3: Segment ialah L4, Packet ialah L3." },
            { label: "Segment → Packet → Frame → Bits", explain: "Betul! L4 Segment → L3 Packet → L2 Frame → L1 Bits." },
            { label: "Frame → Packet → Segment → Bits", explain: "Frame berada di L2, bukan L4." },
            { label: "Data → Frame → Packet → Bits", explain: "Tertinggal Segment dan tertukar L2/L3." },
          ],
          answer: 1,
        },
        {
          id: "q2",
          kind: "single",
          prompt: "Dalam model TCP/IP (4 lapisan), tiga lapisan OSI manakah yang digabungkan menjadi lapisan Application?",
          options: [
            { label: "Physical, Data Link, Network", explain: "Itu bahagian bawah, bukan Application." },
            { label: "Transport, Network, Data Link", explain: "Transport dan Internet kekal berasingan dalam TCP/IP." },
            { label: "Session, Presentation, Application", explain: "Tepat! OSI L5, L6, dan L7 digabung ke dalam TCP/IP Application." },
            { label: "Transport, Session, Presentation", explain: "Transport kekal sebagai lapisan tersendiri." },
          ],
          answer: 2,
        },
        {
          id: "q3",
          kind: "text",
          prompt: "Apakah nama PDU pada Layer 2 (Data Link)? (1 perkataan Inggeris)",
          placeholder: "Contoh: Frame",
          accept: ["frame", "frames"],
          explain: "PDU pada Layer 2 (Data Link) ialah Frame.",
        },
      ],
    },
    {
      type: "interview",
      lines: [
        {
          en: "TCP/IP is the real-world 4-layer protocol suite defined in RFC 1122, while OSI gives us a 7-layer vocabulary for troubleshooting.",
          ms: "TCP/IP ialah suite protokol 4 lapisan sebenar dalam RFC 1122, manakala OSI memberi kita kosa kata 7 lapisan untuk troubleshooting.",
        },
        {
          en: "Using exact PDU terms — segments at Layer 4, packets at Layer 3, and frames at Layer 2 — keeps incident reports unambiguous.",
          ms: "Menggunakan istilah PDU yang tepat — segment di L4, packet di L3, dan frame di L2 — memastikan laporan insiden jelas tanpa kekeliruan.",
        },
      ],
    },
  ],
  cards: [
    { id: "L1-2-c1", front: "TCP/IP 4 Layers (RFC 1122)", back: "Application, Transport, Internet, Network Access (Link)", hint: "4 lapisan sebenar" },
    { id: "L1-2-c2", front: "PDU at Layer 4 (Transport)", back: "Segment (TCP) / Datagram (UDP)", hint: "L4" },
    { id: "L1-2-c3", front: "PDU at Layer 3 (Network / Internet)", back: "Packet", hint: "L3" },
    { id: "L1-2-c4", front: "PDU at Layer 2 (Data Link)", back: "Frame", hint: "L2" },
    { id: "L1-2-c5", front: "PDU at Layer 1 (Physical)", back: "Bits", hint: "L1" },
  ],
  sources: [
    { label: "RFC 1122 — Requirements for Internet Hosts (Communication Layers)", url: "https://datatracker.ietf.org/doc/html/rfc1122" },
  ],
};
