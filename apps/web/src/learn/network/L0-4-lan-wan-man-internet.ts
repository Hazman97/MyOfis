import type { Lesson } from "../types.ts";

export const L0_4: Lesson = {
  id: "L0-4-lan-wan-man-internet",
  level: 0,
  title: "LAN, WAN, MAN, internet & intranet",
  minutes: 8,
  summary: "Beza rangkaian mengikut skop geografi dan pemilikan: PAN, LAN, WLAN, MAN, WAN, Internet, Intranet & Extranet.",
  blocks: [
    {
      type: "hook",
      text: "Bila kau capai `iriv.local` di pejabat, kenapa ia laju (< 1 ms) dan boleh jalan walaupun internet pejabat terputus — sedangkan pelayan AWS kau perlukan internet?",
    },
    {
      type: "analogy",
      title: "Dalam Rumah vs Bandar vs Lebuh Raya Antarabangsa",
      text: "**LAN** macam bilik-bilik dalam satu bangunan pejabat yang kau urus sendiri. **MAN** macam rangkaian yang menghubungkan beberapa cawangan dalam satu bandar (contohnya seluruh Lembah Klang). **WAN** pula macam rangkaian lebuh raya yang menyambungkan bandar dan negara. **Internet** ialah gabungan seluruh WAN global yang bersambung secara awam.",
    },
    {
      type: "text",
      heading: "Skop Rangkaian: Geografi & Kawalan",
      md: `Dalam peperiksaan CCNA dan perbualan kerja, rangkaian dikelaskan mengikut keluasan kawasan dan siapa yang menguruskannya:

- **PAN (Personal Area Network):** Jarak beberapa meter sekitar satu individu — contohnya Bluetooth fon telinga ke telefon.
- **LAN (Local Area Network):** Rangkaian setempat dalam satu rumah, pejabat, atau kampus yang diuruskan oleh satu organisasi. Laju tinggi (1–10 Gbps) dan lengah masa sangat rendah (< 1 ms). Jika guna Wi-Fi, ia juga dipanggil **WLAN**.
- **MAN (Metropolitan Area Network):** Menghubungkan beberapa LAN merentasi satu bandar atau kawasan metropolitan (contohnya kampus universiti atau cawangan bank di Kuala Lumpur).
- **WAN (Wide Area Network):** Menghubungkan LAN yang berjauhan merentasi negeri atau negara, biasanya melalui penyedia perkhidmatan (**ISP** / telco) menggunakan fiber, MPLS, 5G, atau VPN atas internet.
- **Internet:** Rangkaian awam global ("network of networks") yang menghubungkan jutaan LAN dan WAN menggunakan suite protokol **TCP/IP**.
- **Intranet vs Extranet:** **Intranet** ialah servis dalaman yang hanya boleh dicapai oleh ahli organisasi sendiri. **Extranet** membuka sebahagian akses terkawal kepada rakan kongsi atau pelanggan luar yang diberi kebenaran.`,
    },
    {
      type: "table",
      title: "Perbandingan pantas jenis rangkaian",
      head: ["Jenis", "Skop", "Pemilik / Pengurus", "Contoh"],
      rows: [
        ["LAN / WLAN", "1 bilik / bangunan / kampus", "Pemilik / pasukan IT sendiri", "Rangkaian pejabat kau (PC, switch, iRIV)"],
        ["MAN", "1 bandar / kawasan metro", "ISP atau konsortium bandar", "Fiber menyambung 5 cawangan dalam satu bandar"],
        ["WAN", "Antara bandar / negara", "ISP / Telco (atau overlay VPN)", "Sambungan pejabat KL ke pelayan AWS Singapore"],
        ["Intranet", "Dalaman organisasi sahaja", "Organisasi sendiri", "Dashboard MyOfis di belakang Cloudflare Access"],
      ],
    },
    {
      type: "realworld",
      text: "Pejabat kau bersama iRIV (`iriv.local`) ialah **LAN** — jadi walaupun talian fiber ISP terputus, peranti dalam pejabat masih boleh berhubung sesama sendiri. Apabila PC rumah kau menyambung ke PC pejabat melalui **Tailscale**, atau ke pelayan **AWS**, trafik merentasi **WAN** (melalui Internet). Dashboard MyOfis yang dilindungi Cloudflare Access pula berfungsi seperti **Intranet** peribadi kau.",
    },
    {
      type: "lab",
      title: "Lab Mini: Bandingkan laluan LAN vs WAN",
      steps: [
        {
          do: "Cari alamat Default Gateway kau dengan `ipconfig`, kemudian jalankan `ping -n 4 <gateway>` (contoh router rumah/pejabat).",
          expect: "Masa tindak balas sangat rendah (`< 1ms` hingga `3ms`) kerana ia berada dalam LAN yang sama.",
        },
        {
          do: "Jalankan `tracert -d -h 8 1.1.1.1` untuk melihat laluan keluar ke WAN/Internet.",
          expect: "Hop pertama ialah router LAN kau, diikuti beberapa hop router ISP sebelum sampai ke rangkaian luar.",
        },
      ],
    },
    {
      type: "mistake",
      items: [
        "Menyangka WAN mesti lambat — WAN moden boleh mencecah 10 Gbps atau 100 Gbps, tetapi lengah masa (latency) tetap lebih tinggi daripada LAN kerana jarak fizikal.",
        "Keliru antara Internet dan Intranet — Intranet boleh diakses melalui internet menggunakan VPN atau Zero Trust (seperti Cloudflare Access), tetapi aksesnya tetap dihadkan kepada pengguna yang dibenarkan.",
      ],
    },
    {
      type: "quiz",
      questions: [
        {
          id: "q1",
          kind: "single",
          prompt: "Peranti iRIV dan PC pejabat bersambung ke switch yang sama dalam satu bangunan. Apakah jenis rangkaian ini?",
          options: [
            { label: "WAN", explain: "WAN menghubungkan lokasi yang berjauhan melalui penyedia perkhidmatan." },
            { label: "LAN", explain: "Betul! Local Area Network meliputi kawasan setempat seperti satu pejabat di bawah satu pentadbiran." },
            { label: "MAN", explain: "MAN merentasi kawasan bandar/metropolitan." },
            { label: "PAN", explain: "PAN hanyalah rangkaian jarak peribadi beberapa meter seperti Bluetooth." },
          ],
          answer: 1,
        },
        {
          id: "q2",
          kind: "single",
          prompt: "Apakah perbezaan utama antara Intranet dan Extranet?",
          options: [
            { label: "Intranet hanya untuk pengguna dalaman organisasi; Extranet memberi akses terkawal kepada rakan luar/pembekal", explain: "Betul! Extranet meluaskan sebahagian sumber dalaman secara terkawal kepada pihak luar yang dibenarkan." },
            { label: "Intranet tidak menggunakan alamat IP", explain: "Salah — Intranet menggunakan suite TCP/IP yang sama seperti Internet." },
            { label: "Extranet sentiasa terbuka kepada seluruh orang awam tanpa kata laluan", explain: "Salah — itu ialah laman awam di Internet, bukan Extranet." },
          ],
          answer: 0,
        },
        {
          id: "q3",
          kind: "single",
          prompt: "Jika talian internet ISP ke pejabat terputus, adakah dua PC dalam LAN yang sama masih boleh berhubung melalui switch pejabat?",
          options: [
            { label: "Ya, trafik LAN setempat tidak memerlukan sambungan WAN/Internet", explain: "Betul! Switch pejabat masih boleh meneruskan trafik antara peranti dalam LAN yang sama." },
            { label: "Tidak, semua trafik mesti melalui ISP terlebih dahulu", explain: "Salah — trafik dalam LAN kekal di dalam rangkaian setempat." },
          ],
          answer: 0,
        },
      ],
    },
    {
      type: "interview",
      lines: [
        {
          en: "A LAN covers a single site under one administration with high speed and low latency, while a WAN connects geographically separated LANs over service-provider links.",
          ms: "LAN meliputi satu lokasi di bawah satu pentadbiran dengan kelajuan tinggi dan latency rendah, manakala WAN menghubungkan LAN yang berjauhan melalui pautan penyedia servis.",
        },
        {
          en: "An intranet restricts access to internal users, whereas an extranet grants controlled access to authorized external partners.",
          ms: "Intranet mengehadkan akses kepada pengguna dalaman, manakala extranet memberi akses terkawal kepada rakan luar yang dibenarkan.",
        },
      ],
    },
  ],
  cards: [
    { id: "L0-4-c1", front: "LAN (Local Area Network)", back: "A high-speed, low-latency network covering a single building or campus under one administrative control.", hint: "Rangkaian setempat dalam satu bangunan" },
    { id: "L0-4-c2", front: "WAN (Wide Area Network)", back: "A network that interconnects LANs across cities or countries, usually over ISP/carrier links.", hint: "Hubungkan LAN jarak jauh" },
    { id: "L0-4-c3", front: "MAN (Metropolitan Area Network)", back: "A network spanning a city or metropolitan region connecting multiple sites.", hint: "Skop satu bandar" },
    { id: "L0-4-c4", front: "Intranet vs Extranet", back: "Intranet = private to one organization; Extranet = controlled access extended to trusted external partners.", hint: "Dalaman sahaja vs rakan luar terkawal" },
  ],
  sources: [
    { label: "Cisco — What Is a LAN (Local Area Network)?", url: "https://www.cisco.com/site/us/en/learn/topics/networking/what-is-a-lan.html" },
    { label: "Cloudflare — What is a WAN?", url: "https://www.cloudflare.com/learning/network-layer/what-is-a-wan/" },
  ],
};
