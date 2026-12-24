import type { Lesson } from "../types.ts";

export const L1_10: Lesson = {
  id: "L1-10-default-gateway",
  level: 1,
  title: "Default Gateway & Cara PC Hantar Paket ke Luar",
  minutes: 12,
  summary: "Keputusan subnet sama vs luar subnet, peranan Default Gateway, dan peraturan emas: IP kekal hujung-ke-hujung, MAC berubah di setiap hop.",
  blocks: [
    {
      type: "hook",
      text: "Apabila PC kau hantar paket dari pejabat ke pelayan Google (`142.250.199.46`), alamat manakah yang bertukar di setiap router di sepanjang jalan — IP atau MAC?",
    },
    {
      type: "analogy",
      title: "Pintu Keluar Kawasan Perumahan",
      text: "Jika kau mahu hantar kuih kepada jiran di lorong yang sama (**subnet sama**), kau terus jalan ke rumahnya. Jika mahu hantar ke negeri lain (**subnet berbeza**), kau mesti keluar melalui pondok pengawal / pos pejabat kawasan (**Default Gateway**). Sampul pos (IP) sentiasa bertulis nama kau dan penerima akhir, tetapi van penghantar (MAC) bertukar di setiap stesen transit!",
    },
    {
      type: "text",
      heading: "Langkah PC Sebelum Menghantar Sebarang Paket IP",
      md: [
        "Setiap kali PC mahu menghantar paket kepada destinasi IP, ia melakukan semakan pantas menggunakan **subnet mask** miliknya sendiri:",
        "",
        "1. **Bandingkan Network ID (operasi AND):** Adakah destinasi berada dalam **subnet yang sama** dengan aku?",
        "   - **Ya (LAN sama):** Hantar terus ke destinasi. Guna ARP untuk cari **MAC destinasi**.",
        "   - **Tidak (Luar subnet):** Hantar ke **Default Gateway** (IP antara muka router dalam LAN). Guna ARP untuk cari **MAC Default Gateway**.",
        "2. **Bina Frame L2 + Packet L3:**",
        "   - **Header L3 (IP):** Source IP = `PC kau`, Destination IP = **`IP pelayan jauh`** (kekal sama sepanjang perjalanan — kecuali diubah oleh NAT).",
        "   - **Header L2 (Ethernet):** Source MAC = `MAC PC kau`, Destination MAC = **`MAC Default Gateway`**.",
        "3. **Di Setiap Router (Hop):** Router menanggalkan frame Ethernet lama, menyemak jadual routing untuk Destination IP, mengurangkan **TTL sebanyak 1**, dan membungkus paket IP yang sama ke dalam **frame L2 baru** dengan Source MAC = port keluar router dan Destination MAC = hop seterusnya.",
      ].join("\n"),
    },
    {
      type: "table",
      title: "Peraturan Emas Penghantaran Paket Merentas Router",
      head: ["Alamat dalam Paket/Frame", "Berubah di setiap Router?", "Nota Penting"],
      rows: [
        ["Source IP & Destination IP (L3)", "TIDAK (kekal hujung-ke-hujung)", "Kecuali apabila merentasi sempadan NAT/PAT"],
        ["Source MAC & Destination MAC (L2)", "YA (ditulis semula di setiap hop)", "Hanya sah untuk satu pautan fizikal (hop-to-hop)"],
        ["TTL (Time To Live)", "YA (ditolak 1 di setiap router)", "Jika jadi 0, router gugurkan paket & hantar ICMP Time Exceeded"],
      ],
    },
    {
      type: "realworld",
      text: "Kalau PC pejabat kau boleh `ping 192.168.1.50` (printer dalam LAN yang sama) tetapi **gagal** `ping 1.1.1.1` (internet), suspek pertama ialah **Default Gateway** yang salah atau hilang dalam tetapan IPv4 PC tersebut!",
    },
    {
      type: "lab",
      title: "Lab Mini: Semak Default Gateway & Jadual Route PC",
      steps: [
        {
          do: "Jalankan `ipconfig` di PowerShell dan catat alamat `Default Gateway`.",
          expect: "Biasanya `.1` atau `.254` dalam subnet LAN kau (contoh `192.168.1.1`).",
        },
        {
          do: "Jalankan `route print -4` dan cari baris `0.0.0.0   0.0.0.0`.",
          expect: "Baris `0.0.0.0/0` (Default Route) menunjuk tepat kepada IP Default Gateway kau!",
        },
      ],
    },
    {
      type: "mistake",
      items: [
        "Menyangka Destination IP ditukar kepada IP Default Gateway — salah! **Destination IP kekal alamat sasaran akhir**; hanya **Destination MAC** sahaja yang diletakkan MAC Default Gateway.",
        "Meletakkan Default Gateway di luar subnet PC sendiri (contoh PC `192.168.1.10/24` tetapi gateway `192.168.2.1`) — PC tidak akan dapat membuat ARP untuk gateway tersebut dan terputus terus dari luar.",
      ],
    },
    {
      type: "quiz",
      questions: [
        {
          id: "q1",
          kind: "single",
          prompt: "PC A (`192.168.1.10/24`, Gateway `192.168.1.1`) menghantar paket ke pelayan web `10.50.0.20`. Apabila frame keluar dari kad rangkaian PC A, apakah Destination IP dan Destination MAC di dalamnya?",
          options: [
            { label: "Dst IP: 192.168.1.1 · Dst MAC: MAC pelayan 10.50.0.20", explain: "Terbalik! IP untuk destinasi akhir, MAC untuk hop pertama (gateway)." },
            { label: "Dst IP: 10.50.0.20 · Dst MAC: MAC gateway 192.168.1.1", explain: "Tepat! L3 Destination IP ialah pelayan jauh, manakala L2 Destination MAC ialah Default Gateway." },
            { label: "Dst IP: 192.168.1.1 · Dst MAC: MAC gateway 192.168.1.1", explain: "Jika Dst IP ialah 192.168.1.1, router akan sangka paket itu ditujukan untuk dirinya sendiri." },
            { label: "Dst IP: 10.50.0.20 · Dst MAC: FF:FF:FF:FF:FF:FF", explain: "Trafik ke gateway ialah unicast, bukan broadcast." },
          ],
          answer: 1,
        },
        {
          id: "q2",
          kind: "single",
          prompt: "Apakah yang berlaku pada alamat IP dan MAC (tanpa NAT) semasa satu paket melalui 3 buah router?",
          options: [
            { label: "IP bertukar setiap hop; MAC kekal sama", explain: "Terbalik! IP kekal hujung-ke-hujung, MAC bertukar setiap hop." },
            { label: "IP kekal sama hujung-ke-hujung; MAC ditulis semula di setiap hop", explain: "Betul! Ini prinsip asas Layer 3 vs Layer 2." },
            { label: "Kedua-dua IP dan MAC kekal sama", explain: "Setiap router membina frame L2 baru untuk pautan seterusnya." },
            { label: "Kedua-dua IP dan MAC sentiasa bertukar", explain: "Tanpa NAT, header IP sumber & destinasi kekal sama." },
          ],
          answer: 1,
        },
        {
          id: "q3",
          kind: "single",
          prompt: "Sebuah PC boleh mengakses fail pada pelayan dalam LAN yang sama tetapi tidak boleh mengakses mana-mana laman web atau IP luar. Apakah tetapan paling berkemungkinan salah?",
          options: [
            { label: "Alamat MAC kad rangkaian", explain: "Jika MAC rosak, komunikasi dalam LAN juga akan gagal." },
            { label: "Default Gateway tiada atau salah", explain: "Tepat! Komunikasi dalam subnet tidak perlukan gateway, tetapi trafik ke luar bergantung sepenuhnya pada Default Gateway." },
            { label: "Kabel Ethernet putus", explain: "Jika kabel putus, LAN juga tidak boleh dicapai." },
            { label: "MTU terlalu besar", explain: "Isu MTU tidak menyekat semua ping luar sepenuhnya." },
          ],
          answer: 1,
        },
      ],
    },
    {
      type: "interview",
      lines: [
        {
          en: "As a packet traverses routers without NAT, the Layer 3 source and destination IP addresses stay the same end-to-end, while the Layer 2 source and destination MAC addresses are rewritten at every hop.",
          ms: "Semasa paket merentasi router tanpa NAT, alamat IP sumber dan destinasi Layer 3 kekal sama hujung-ke-hujung, manakala alamat MAC Layer 2 ditulis semula di setiap hop.",
        },
        {
          en: "If a host can reach local LAN peers but nothing outside its subnet, the first thing I verify is the default gateway configuration and ARP entry for that gateway.",
          ms: "Jika host boleh capai rakan dalam LAN setempat tetapi tidak di luar subnet, perkara pertama saya semak ialah konfigurasi default gateway dan entri ARP gateway tersebut.",
        },
      ],
    },
  ],
  cards: [
    { id: "L1-10-c1", front: "What changes at every router hop (no NAT)?", back: "Layer 2 Source/Destination MAC (rewritten) and IPv4 TTL (decremented by 1). Layer 3 IPs stay unchanged.", hint: "L2 berubah, L3 kekal" },
    { id: "L1-10-c2", front: "Role of the Default Gateway", back: "The local router interface IP that hosts send packets to whenever the destination IP is outside their own subnet.", hint: "Pintu keluar subnet" },
    { id: "L1-10-c3", front: "Default route in a routing table", back: "0.0.0.0/0 (matches any destination not matched by a more specific route).", hint: "Gateway of last resort" },
    { id: "L1-10-c4", front: "How does a host decide if a destination is local or remote?", back: "It performs a bitwise AND with its own subnet mask on both its own IP and the destination IP; if the network IDs differ, it sends the frame to the Default Gateway.", hint: "Semak subnet sama vs luar" },
  ],
  sources: [
    { label: "RFC 1122 — Requirements for Internet Hosts (IP Layer & Gateways)", url: "https://datatracker.ietf.org/doc/html/rfc1122" },
  ],
};
