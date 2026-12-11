import type { Lesson } from "../types.ts";

export const L0_3: Lesson = {
  id: "L0-3-client-server-p2p",
  level: 0,
  title: "Client/server & peer-to-peer",
  minutes: 8,
  summary: "Dua model komunikasi utama: bila guna seni bina Client-Server berpusat dan bila guna Peer-to-Peer (P2P).",
  blocks: [
    {
      type: "hook",
      text: "Bila kau buka halaman MyOfis di pelayar, siapa yang mula bercakap dulu — pelayar kau atau server MyOfis? Bagaimana pula bila dua PC bersambung terus melalui Tailscale?",
    },
    {
      type: "analogy",
      title: "Restoran vs Kongsi Nota dengan Kawan",
      text: "**Client-Server** macam restoran: pelanggan (**client**) buat pesanan, dapur (**server**) sentiasa bersedia menerima pesanan dan menghantar makanan. **Peer-to-Peer (P2P)** pula macam kawan-kawan duduk semeja berkongsi nota terus antara satu sama lain — setiap orang boleh memberi dan menerima tanpa pelayan berpusat.",
    },
    {
      type: "text",
      heading: "Client-Server vs Peer-to-Peer (P2P)",
      md: `Dalam model **Client-Server**, tugas dibahagikan dengan jelas:

- **Client:** Perisian atau peranti yang memulakan permintaan (**request**) — contohnya Chrome meminta laman web, atau aplikasi telefon meminta mesej baharu.
- **Server:** Perisian atau mesin yang sentiasa mendengar (**listening**) pada satu port tertentu dan menghantar balasan (**response**). Penting: satu mesin fizikal boleh menjalankan banyak server serentak (contohnya web server + database server) dan pada masa sama bertindak sebagai client apabila ia memanggil API luar!

Dalam model **Peer-to-Peer (P2P)**, setiap nod (**peer**) mempunyai peranan setara — ia boleh menjadi pemberi dan penerima secara langsung tanpa bergantung kepada satu server pusat untuk menghantar semua data.`,
    },
    {
      type: "compare",
      left: "Client-Server",
      right: "Peer-to-Peer (P2P)",
      rows: [
        { topic: "Pengurusan & Keselamatan", left: "Berpusat — mudah kawal akses, log, dan sandaran (backup)", right: "Teragih — setiap peranti kawal akses sendiri" },
        { topic: "Skala & Kos", left: "Perlukan server berkuasa apabila pengguna ramai", right: "Kos rendah; kapasiti bertambah bila lebih ramai peer menyertai" },
        { topic: "Titik Kegagalan", left: "Jika server jatuh, semua client terkesan (kecuali ada redundancy)", right: "Tiada satu server pusat yang menjatuhkan semua" },
        { topic: "Contoh nyata", left: "Web (HTTP/HTTPS), DNS, DHCP, Email, SQL Database", right: "BitTorrent, AirDrop, sambungan terus mesh Tailscale/WireGuard" },
      ],
    },
    {
      type: "realworld",
      text: "Setup kau menggabungkan kedua-dua model! MyOfis menggunakan **Client-Server** (pelayar kau ialah client, aplikasi PM2 pada port `8788` ialah server; begitu juga pelayan AWS kau). Tetapi apabila PC rumah dan PC pejabat berhubung melalui **Tailscale**, selepas server koordinasi memperkenalkan kedua-duanya, trafik data berjalan terus **Peer-to-Peer** (WireGuard mesh) tanpa perlu melalui server tengah!",
    },
    {
      type: "lab",
      title: "Lab Mini: Lihat servis yang sedang 'listening' pada PC kau",
      steps: [
        {
          do: "Buka PowerShell dan jalankan `netstat -ano | findstr LISTENING`.",
          expect: "Senarai alamat lokal dan port (contohnya `:8788` jika MyOfis sedang berjalan) dengan status `LISTENING` — itu ialah proses server yang menunggu sambungan client.",
        },
        {
          do: "Buka satu laman web di pelayar, kemudian jalankan `netstat -ano | findstr ESTABLISHED`.",
          expect: "Kau akan nampak sambungan aktif dari port sementara PC kau (client) ke port `443` server web jauh.",
        },
      ],
    },
    {
      type: "mistake",
      items: [
        "Menyangka 'Server' mesti komputer besar di bilik data — sebenarnya 'server' ialah peranan perisian. Raspberry Pi (iRIV) pun boleh jadi server.",
        "Fikir satu mesin cuma boleh jadi client ATAU server — hakikatnya MyOfis hub ialah server kepada pelayar kau, dan pada masa sama menjadi client apabila ia memanggil API Telegram atau LLM.",
      ],
    },
    {
      type: "quiz",
      questions: [
        {
          id: "q1",
          kind: "single",
          prompt: "Dalam model Client-Server, pihak manakah yang biasanya memulakan sambungan dan menghantar permintaan (request)?",
          options: [
            { label: "Server", explain: "Server biasanya dalam keadaan listening (menunggu permintaan masuk)." },
            { label: "Client", explain: "Betul! Client memulakan sambungan ke alamat dan port yang didengari oleh server." },
            { label: "Switch", explain: "Switch hanya meneruskan frame Ethernet di antara peranti." },
          ],
          answer: 1,
        },
        {
          id: "q2",
          kind: "single",
          prompt: "Mengapa kebanyakan syarikat memilih seni bina Client-Server untuk sistem perakaunan dan fail pekerja?",
          options: [
            { label: "Kerana ia tidak memerlukan kabel rangkaian", explain: "Salah — kedua-dua model menggunakan media rangkaian yang sama." },
            { label: "Kerana kawalan keselamatan, kebenaran pengguna, dan backup dapat diurus secara berpusat", explain: "Betul! Pengurusan berpusat memudahkan audit, akses berasaskan peranan, dan sandaran harian." },
            { label: "Kerana client tidak memerlukan alamat IP", explain: "Salah — kedua-dua client dan server memerlukan alamat IP untuk berkomunikasi." },
          ],
          answer: 1,
        },
        {
          id: "q3",
          kind: "multi",
          prompt: "Pilih pernyataan yang BENAR tentang Peer-to-Peer (P2P):",
          options: [
            { label: "Setiap nod boleh bertindak sebagai pemberi dan penerima data secara langsung", explain: "Betul! Itulah ciri utama seni bina peer-to-peer." },
            { label: "Tailscale menggunakan sambungan P2P terenkripsi antara peranti apabila laluan terus wujud", explain: "Betul! WireGuard peer-to-peer mengurangkan latency berbanding melalui relay." },
            { label: "P2P lebih mudah diaudit secara berpusat berbanding server tunggal", explain: "Salah — sifat teragih menjadikan pengurusan dan kawalan akses berpusat lebih sukar." },
          ],
          answers: [0, 1],
        },
      ],
    },
    {
      type: "interview",
      lines: [
        {
          en: "In a client-server architecture, servers listen for requests and centralize security and backups, whereas peer-to-peer lets nodes exchange data directly.",
          ms: "Dalam seni bina client-server, server menunggu permintaan dan memusatkan keselamatan serta sandaran, manakala peer-to-peer membolehkan nod bertukar data secara langsung.",
        },
        {
          en: "Client and server are software roles rather than hardware types—one host can serve a web UI while acting as a client to upstream APIs.",
          ms: "Client dan server ialah peranan perisian bukannya jenis perkakasan — satu host boleh menghidangkan UI web sambil bertindak sebagai client kepada API luar.",
        },
      ],
    },
  ],
  cards: [
    { id: "L0-3-c1", front: "Client", back: "Software or host that initiates a network request to a service.", hint: "Pihak yang mula buat permintaan" },
    { id: "L0-3-c2", front: "Server", back: "Software or host that listens on a port and responds to client requests.", hint: "Pihak yang mendengar & membalas" },
    { id: "L0-3-c3", front: "Peer-to-Peer (P2P)", back: "Decentralized model where each node acts as both client and server directly.", hint: "Nod setara tanpa server pusat" },
    { id: "L0-3-c4", front: "Main benefit of Client-Server", back: "Centralized security, authentication, logging, and backups.", hint: "Kelebihan utama model berpusat" },
  ],
  sources: [
    { label: "MDN — Client-Server Overview", url: "https://developer.mozilla.org/en-US/docs/Learn_web_development/Extensions/Server-side/First_steps/Client-Server_overview" },
    { label: "Tailscale — How Tailscale Works (P2P Mesh)", url: "https://tailscale.com/blog/how-tailscale-works" },
  ],
};
