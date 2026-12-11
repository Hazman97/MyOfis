import type { Lesson } from "../types.ts";

export const L0_7: Lesson = {
  id: "L0-7-topologi",
  level: 0,
  title: "Topologi: star, mesh, bus, ring & hybrid",
  minutes: 8,
  summary: "Perbezaan topologi fizikal vs logikal, kelebihan/kelemahan star, full/partial mesh, bus, ring, dan hybrid.",
  blocks: [
    {
      type: "hook",
      text: "Jika satu kabel Ethernet di meja staf tercabut, kenapa seluruh pejabat tidak mati — tetapi jika switch utama terputus bekalan elektrik, semua orang terus hilang sambungan?",
    },
    {
      type: "analogy",
      title: "Peta Laluan MRT vs Peta Jalan Sebenar",
      text: "**Physical topology** (topologi fizikal) ialah bagaimana kabel dan peranti disusun secara nyata di dalam bangunan. **Logical topology** (topologi logikal) pula ialah bagaimana data sebenarnya mengalir melalui rangkaian tersebut (contohnya melalui VLAN atau laluan VPN). Kedua-duanya tidak semestinya sama bentuk!",
    },
    {
      type: "text",
      heading: "5 Topologi Utama & Formula Mesh",
      md: [
        "Dalam reka bentuk rangkaian, susun atur sambungan menentukan kos, kelajuan mengesan kerosakan, dan daya tahan (**redundancy**):",
        "",
        "- **Star (Bintang):** Semua peranti bersambung ke satu peranti pusat (biasanya **switch**). Paling popular untuk LAN pejabat kerana mudah ditambah dan satu kabel rosak hanya menjejaskan satu peranti. Kelemahan: switch pusat ialah **single point of failure**.",
        "- **Full Mesh (Jaringan Penuh):** Setiap nod bersambung terus ke setiap nod lain. Bilangan pautan yang diperlukan ialah **n(n − 1) / 2** (contoh: 5 router perlukan 5 × 4 / 2 = 10 pautan). Sangat tahan kerosakan, tetapi kos kabel dan port naik mendadak.",
        "- **Partial Mesh (Jaringan Separa):** Hanya nod kritikal (seperti router teras) bersambung penuh; cawangan lain ada 1–2 pautan. Keseimbangan terbaik antara kos dan ketahanan untuk WAN/pusat data.",
        "- **Bus (Legasi):** Semua peranti berkongsi satu kabel tulang belakang tunggal (seperti koaksial 10BASE2 dahulu) dengan terminator di kedua-dua hujung. Satu putusan kabel melumpuhkan seluruh segmen.",
        "- **Ring (Gelang):** Setiap nod bersambung ke dua jiran membentuk bulatan (contoh: Token Ring dahulu, atau gelang fiber SONET/SDH moden dengan dua arah untuk failover).",
        "- **Hybrid (Gabungan):** Rangkaian dunia sebenar hampir semuanya **hybrid** — contohnya star-of-stars (beberapa switch tingkat bersambung ke switch teras dalam partial mesh).",
      ].join("\n"),
    },
    {
      type: "table",
      title: "Perbandingan pantas 5 topologi",
      head: ["Topologi", "Ketahanan kerosakan", "Kos & Kabel", "Kegunaan utama"],
      rows: [
        ["Star", "Sederhana (1 kabel putus OK; pusat jatuh = semua jatuh)", "Sederhana", "LAN pejabat & rumah (switch pusat)"],
        ["Full Mesh", "Sangat tinggi (banyak laluan sandaran)", "Sangat tinggi: n(n−1)/2", "Teras (core) kritikal kecil, overlay Tailscale"],
        ["Partial Mesh", "Tinggi pada laluan kritikal", "Seimbang", "WAN korporat & cawangan"],
        ["Bus", "Rendah (1 putus = semua terhenti)", "Rendah", "Legasi (hampir pupus untuk LAN)"],
        ["Ring", "Rendah (gelang tunggal) / Tinggi (dual ring)", "Sederhana", "Fiber metro SONET/SDH (dual-ring)"],
      ],
    },
    {
      type: "realworld",
      text: "Pejabat kau menggunakan topologi fizikal **Star** (semua PC dan iRIV masuk ke switch/router pejabat). Tetapi pada lapisan **logical**, rangkaian **Tailscale** kau membentuk **Mesh** — mana-mana peranti yang dibenarkan (PC rumah, PC pejabat, server AWS) boleh berhubung terus antara satu sama lain tanpa semua trafik perlu berpusing melalui satu pusat!",
    },
    {
      type: "mistake",
      items: [
        "Lupa formula Full Mesh `n(n - 1) / 2` — ini soalan klasik temuduga dan CCNA (contoh: 6 router dalam full mesh perlukan `6 × 5 / 2 = 15` pautan).",
        "Keliru antara physical topology dan logical topology — satu switch Star fizikal boleh menjadi berbilang rangkaian logikal berasingan apabila VLAN digunakan.",
      ],
    },
    {
      type: "quiz",
      questions: [
        {
          id: "q1",
          kind: "text",
          prompt: "Jika 6 router disambungkan dalam topologi Full Mesh, berapakah jumlah pautan (links) yang diperlukan?",
          placeholder: "Masukkan nombor sahaja",
          accept: ["15"],
          explain: "Guna formula n(n − 1) / 2 = 6 × 5 / 2 = 15 pautan.",
        },
        {
          id: "q2",
          kind: "single",
          prompt: "Apakah kelemahan utama topologi Star yang menggunakan hanya satu switch pusat?",
          options: [
            { label: "Sukar menambah komputer baharu", explain: "Salah — menambah komputer baharu sangat mudah pada topologi Star, cuma cucuk ke port kosong." },
            { label: "Switch pusat menjadi single point of failure", explain: "Betul! Jika switch pusat rosak atau hilang kuasa, semua peranti yang bersambung kepadanya terputus." },
            { label: "Jika satu kabel meja putus, seluruh pejabat terputus", explain: "Salah — itu kelemahan topologi Bus, bukan Star." },
          ],
          answer: 1,
        },
        {
          id: "q3",
          kind: "single",
          prompt: "Mengapa kebanyakan WAN perusahaan memilih Partial Mesh berbanding Full Mesh?",
          options: [
            { label: "Partial Mesh memberi redundansi untuk tapak kritikal pada kos jauh lebih terkawal", explain: "Betul! Full Mesh terlalu mahal apabila bilangan tapak bertambah besar." },
            { label: "Full Mesh tidak menyokong alamat IPv4", explain: "Salah — protokol IP berfungsi pada semua topologi." },
          ],
          answer: 0,
        },
      ],
    },
    {
      type: "interview",
      lines: [
        {
          en: "Enterprise LANs typically use a star or hybrid star-of-stars topology for easy troubleshooting, adding redundant core switches to remove the single point of failure.",
          ms: "LAN perusahaan biasanya guna topologi star atau hybrid star-of-stars supaya mudah troubleshooting, dengan menambah switch teras berganda untuk membuang single point of failure.",
        },
        {
          en: "A full mesh of n nodes needs n(n-1)/2 links, so WAN designs usually use a partial mesh to balance redundancy and cost.",
          ms: "Full mesh bagi n nod perlukan n(n-1)/2 pautan, jadi reka bentuk WAN biasanya guna partial mesh untuk mengimbangi ketahanan dan kos.",
        },
      ],
    },
  ],
  cards: [
    { id: "L0-7-c1", front: "Physical vs Logical topology", back: "Physical = actual cables and device placement; Logical = how data/traffic flows across the network.", hint: "Susunan kabel fizikal vs aliran data" },
    { id: "L0-7-c2", front: "Star topology", back: "All hosts connect to a central switch; easy to troubleshoot, single cable break affects one host, central switch is a single point of failure.", hint: "Semua sambung ke switch tengah" },
    { id: "L0-7-c3", front: "Full Mesh link formula", back: "n(n - 1) / 2 links for n nodes (e.g., 5 nodes = 10 links, 6 nodes = 15 links).", hint: "Formula kira jumlah kabel full mesh" },
    { id: "L0-7-c4", front: "Partial Mesh", back: "Critical nodes have redundant links while edge sites have fewer connections; balances cost and fault tolerance.", hint: "Seimbang kos & ketahanan" },
  ],
  sources: [
    { label: "Cisco — Campus LAN and Wireless LAN Design Guide", url: "https://www.cisco.com/c/en/us/td/docs/solutions/CVD/Campus/cisco-campus-lan-wlan-design-guide.html" },
  ],
};
