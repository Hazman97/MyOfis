import type { Lesson } from "../types.ts";

export const L1_9: Lesson = {
  id: "L1-9-arp",
  level: 1,
  title: "ARP (Address Resolution Protocol)",
  minutes: 11,
  summary: "Bagaimana ARP menukar alamat IPv4 kepada alamat MAC dalam LAN melalui ARP Request broadcast, ARP Reply unicast, dan ARP cache.",
  blocks: [
    {
      type: "hook",
      text: "PC kau tahu alamat IP printer pejabat (`192.168.1.50`), tetapi kad Ethernet memerlukan alamat MAC 48-bit untuk membina frame. Dari mana PC kau dapat MAC itu?",
    },
    {
      type: "analogy",
      title: "Menjerit Nama di Dalam Dewan",
      text: "Bayangkan kau masuk dewan penuh orang dan mahu serahkan bungkusan kepada 'Encik 192.168.1.20', tapi kau tak kenal mukanya. Kau jerit kuat-kuat (**ARP Request — Broadcast**): *'Siapa 192.168.1.20?!'* Semua orang dengar, tapi hanya tuan punya badan angkat tangan dan berbisik terus kepada kau (**ARP Reply — Unicast**): *'Saya, ini kad saya (MAC BB:BB).'*. Kau terus catat dalam buku nota (**ARP Cache**) supaya tak perlu jerit lagi!",
    },
    {
      type: "text",
      heading: "Cara Kerja ARP (RFC 826)",
      md: [
        "**ARP (Address Resolution Protocol)** ialah jambatan antara **Layer 3 (IPv4)** dan **Layer 2 (MAC)** di dalam LAN yang sama:",
        "",
        "1. **Semak ARP Cache dahulu:** Jika IP sasaran sudah ada dalam cache, terus bina frame dan hantar (**Cache Hit**).",
        "2. **ARP Request (Broadcast):** Jika tiada, pengirim menghantar frame Ethernet ke alamat broadcast **`FF:FF:FF:FF:FF:FF`** (EtherType `0x0806`) bertanya *'Who has IP X? Tell IP Y'*.",
        "3. **ARP Reply (Unicast):** Semua peranti dalam broadcast domain menerimanya, tetapi **hanya peranti yang memiliki IP X** membalas secara **unicast** terus ke MAC pengirim dengan alamat MAC-nya.",
        "4. **Simpan dalam ARP Cache:** Kedua-dua pihak menyimpan pasangan IP↔MAC buat sementara (di Windows sekitar **15–45 saat** *reachable time*, di Linux sekitar **30 saat** ditambah tempoh *stale*, dan sehingga **4 jam** secara lalai di Cisco IOS).",
        "",
        "> **Nota penting:** ARP hanya wujud untuk **IPv4**. Di **IPv6**, ARP digantikan oleh **NDP (Neighbor Discovery Protocol)** berasaskan ICMPv6 — *Neighbor Solicitation* menggunakan *solicited-node multicast*, manakala balasan *Neighbor Advertisement* biasanya dihantar secara **unicast**.",
      ].join("\n"),
    },
    {
      type: "figure",
      component: "ArpExchange",
      caption: "Lihat perbezaan antara cubaan pertama (ARP Request broadcast + ARP Reply unicast) dan cubaan kedua (Cache Hit tanpa broadcast).",
    },
    {
      type: "realworld",
      text: "Bila printer photobooth (`192.168.1.50`) atau peranti baru di pejabat tak dapat diping walaupun kabel sudah dicucuk, arahan `arp -a` pada Windows terus menunjukkan sama ada PC kau berjaya mendapat alamat MAC peranti itu di Layer 2.",
    },
    {
      type: "lab",
      title: "Lab Mini: Lihat ARP Cache Sebenar PC Kau",
      steps: [
        {
          do: "Buka PowerShell dan jalankan `arp -a`.",
          expect: "Kau akan lihat jadual memetakan `Internet Address` (IPv4) kepada `Physical Address` (MAC) beserta jenis `dynamic` atau `static`.",
        },
        {
          do: "Cari alamat **Default Gateway** kau (dari `ipconfig`) di dalam senarai `arp -a`.",
          expect: "Alamat MAC router/gateway pejabat kau ada di situ kerana setiap trafik internet mesti dihantar ke MAC gateway dahulu!",
        },
      ],
    },
    {
      type: "mistake",
      items: [
        "Menyangka ARP Reply juga broadcast — salah! **ARP Request = Broadcast**, tetapi **ARP Reply = Unicast** terus kepada pengirim.",
        "Fikir ARP boleh merentas router — salah! Router **tidak pernah** menghantar broadcast Layer 2 ke rangkaian lain. Untuk IP di luar subnet, PC melakukan ARP bagi alamat **Default Gateway**, bukan IP jauh itu.",
        "Menganggap IPv6 guna ARP — salah! IPv6 tiada broadcast dan menggantikan ARP dengan **NDP (ICMPv6)**: *Neighbor Solicitation* guna *solicited-node multicast* dan *Neighbor Advertisement* biasanya balas secara **unicast**.",
      ],
    },
    {
      type: "quiz",
      questions: [
        {
          id: "q1",
          kind: "single",
          prompt: "Bagaimanakah **ARP Request** dan **ARP Reply** dihantar di Layer 2?",
          options: [
            { label: "Kedua-duanya Broadcast", explain: "Hanya ARP Request ialah broadcast." },
            { label: "ARP Request = Broadcast, ARP Reply = Unicast", explain: "Tepat! Request dihantar ke FF:FF:FF:FF:FF:FF, manakala Reply dibalas secara unicast kepada pengirim." },
            { label: "ARP Request = Unicast, ARP Reply = Broadcast", explain: "Terbalik — pengirim belum tahu MAC sasaran, jadi ia terpaksa broadcast dahulu." },
            { label: "Kedua-duanya Multicast", explain: "Itu IPv6 NDP, bukan IPv4 ARP." },
          ],
          answer: 1,
        },
        {
          id: "q2",
          kind: "single",
          prompt: "PC A (`192.168.1.10/24`) mahu menghantar paket kepada `8.8.8.8`. Alamat IP manakah yang dicari oleh PC A melalui ARP?",
          options: [
            { label: "8.8.8.8", explain: "8.8.8.8 berada di luar subnet; ARP tidak boleh merentas router." },
            { label: "Alamat Default Gateway (contoh 192.168.1.1)", explain: "Betul! PC A mencari MAC Default Gateway untuk menghantar frame keluar daripada LAN." },
            { label: "192.168.1.255", explain: "Itu alamat broadcast subnet, bukan gateway." },
            { label: "PC A tidak perlu guna ARP", explain: "Setiap frame Ethernet masih perlukan Destination MAC." },
          ],
          answer: 1,
        },
        {
          id: "q3",
          kind: "text",
          prompt: "Apakah arahan Windows/Linux paling ringkas untuk melihat kandungan ARP cache? (2 perkataan)",
          placeholder: "Contoh: arp -a",
          accept: ["arp -a", "ip neigh", "ip neighbor"],
          explain: "`arp -a` memaparkan semua pasangan IPv4 ↔ MAC yang disimpan dalam ARP cache.",
        },
      ],
    },
    {
      type: "interview",
      lines: [
        {
          en: "ARP resolves an IPv4 address to a Layer 2 MAC address on the local segment using a broadcast ARP Request and a unicast ARP Reply.",
          ms: "ARP menyelesaikan alamat IPv4 kepada alamat MAC Layer 2 pada segmen setempat menggunakan ARP Request secara broadcast dan ARP Reply secara unicast.",
        },
        {
          en: "When a host sends traffic to a remote subnet, it ARPs for its default gateway's MAC address rather than the remote destination's IP.",
          ms: "Apabila host menghantar trafik ke subnet jauh, ia melakukan ARP untuk alamat MAC default gateway dan bukannya IP destinasi jauh.",
        },
      ],
    },
  ],
  cards: [
    { id: "L1-9-c1", front: "ARP Request vs ARP Reply", back: "ARP Request = Layer 2 Broadcast (FF:FF:FF:FF:FF:FF); ARP Reply = Unicast.", hint: "Jerit dulu, bisik balik" },
    { id: "L1-9-c2", front: "What does a PC ARP for when reaching a remote IP?", back: "Its Default Gateway's IP address (not the remote IP).", hint: "ARP tak rentas router" },
    { id: "L1-9-c3", front: "Command to view ARP cache", back: "Windows/macOS: `arp -a` · Cisco IOS: `show ip arp` · Linux: `ip neigh`", hint: "Semak jadual ARP" },
    { id: "L1-9-c4", front: "What replaces ARP in IPv6?", back: "NDP (Neighbor Discovery Protocol) using ICMPv6 multicast.", hint: "IPv6 tiada broadcast" },
  ],
  sources: [
    { label: "RFC 826 — An Ethernet Address Resolution Protocol (ARP)", url: "https://datatracker.ietf.org/doc/html/rfc826" },
  ],
};
