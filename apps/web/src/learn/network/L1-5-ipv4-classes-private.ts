import type { Lesson } from "../types.ts";

export const L1_5: Lesson = {
  id: "L1-5-ipv4-classes-private",
  level: 1,
  title: "Alamat IPv4, Kelas, Private vs Public (RFC 1918) & Julat Khas",
  minutes: 13,
  summary: "Struktur IPv4 32-bit, sejarah kelas A–E, tiga julat IP private RFC 1918, loopback, APIPA, dan CGNAT.",
  blocks: [
    {
      type: "hook",
      text: "Kenapa berjuta-juta rumah di seluruh dunia boleh guna alamat IP yang sama — `192.168.1.10` — tanpa bertembung di internet?",
    },
    {
      type: "analogy",
      title: "Nombor Bilik di Dalam Bangunan Pejabat",
      text: "Setiap syarikat di Kuala Lumpur boleh ada 'Bilik 101' (**Private IP**), asalkan surat dari luar dihantar ke alamat bangunan yang unik (**Public IP**) dan penyambut tetamu (router dengan **NAT**) tahu bilik mana yang minta surat itu.",
    },
    {
      type: "text",
      heading: "Struktur IPv4 & Sejarah Kelas (A–E)",
      md: [
        "**IPv4** ialah alamat Layer 3 sepanjang **32 bit** (4 octet dipisahkan titik, setiap octet `0–255`), memberikan kira-kira **4.29 bilion** alamat (`2^32`).",
        "",
        "Pada awal internet (sebelum CIDR diperkenalkan pada 1993 melalui RFC 1519), alamat IPv4 dibahagikan kepada **5 kelas** berdasarkan octet pertama:",
        "",
        "- **Class A (`1.0.0.0 – 126.255.255.255`):** Mask lalai `/8` (`255.0.0.0`) — rangkaian gergasi.",
        "- **Class B (`128.0.0.0 – 191.255.255.255`):** Mask lalai `/16` (`255.255.0.0`) — organisasi sederhana.",
        "- **Class C (`192.0.0.0 – 223.255.255.255`):** Mask lalai `/24` (`255.255.255.0`) — rangkaian kecil.",
        "- **Class D (`224.0.0.0 – 239.255.255.255`):** **Multicast** (contoh OSPF `224.0.0.5`, mDNS `224.0.0.251`).",
        "- **Class E (`240.0.0.0 – 255.255.255.255`):** Eksperimen / simpanan.",
        "",
        "Walaupun rangkaian moden menggunakan **CIDR (classless)**, peperiksaan CCNA masih menguji julat kelas dan terutamanya **RFC 1918 Private IP**.",
      ].join("\n"),
    },
    {
      type: "table",
      title: "Julat RFC 1918 (Private) & Julat Khas IPv4 yang Wajib Hafal",
      head: ["Nama / RFC", "Julat Alamat", "CIDR", "Kegunaan"],
      rows: [
        ["Private Class A (RFC 1918)", "10.0.0.0 – 10.255.255.255", "10.0.0.0/8", "Korporat, AWS VPC, kilang besar"],
        ["Private Class B (RFC 1918)", "172.16.0.0 – 172.31.255.255", "172.16.0.0/12", "Kampus, Docker bridge, pejabat sederhana"],
        ["Private Class C (RFC 1918)", "192.168.0.0 – 192.168.255.255", "192.168.0.0/16", "Rumah, SOHO, pejabat kecil"],
        ["Loopback (RFC 1122)", "127.0.0.0 – 127.255.255.255", "127.0.0.0/8", "Uji TCP/IP stack sendiri (`127.0.0.1` = localhost)"],
        ["APIPA / Link-Local (RFC 3927)", "169.254.0.0 – 169.254.255.255", "169.254.0.0/16", "IP auto jika DHCP server gagal dihubungi"],
        ["CGNAT / Shared (RFC 6598)", "100.64.0.0 – 100.127.255.255", "100.64.0.0/10", "ISP CGNAT & rangkaian mesh **Tailscale**"],
      ],
    },
    {
      type: "realworld",
      text: "Dalam setup kau sendiri, tiga julat ini memang hidup setiap hari: LAN pejabat guna **RFC 1918** (`192.168.x.x`), server MyOfis lokal di PC guna **Loopback** (`127.0.0.1:8787`), dan rangkaian **Tailscale** kau guna julat **RFC 6598 CGNAT** (`100.64.0.0/10`) supaya tidak pernah bertindih dengan IP pejabat!",
    },
    {
      type: "lab",
      title: "Lab Mini: Kenal Pasti Jenis IP Pada PC Kau",
      steps: [
        {
          do: "Jalankan `ipconfig` di PowerShell dan senaraikan semua IPv4 yang muncul (Wi-Fi/Ethernet, Tailscale, Docker/WSL jika ada).",
          expect: "Kau dapat bezakan IP LAN (`192.168.x.x` atau `10.x.x.x`) dan IP Tailscale (`100.x.x.x`).",
        },
        {
          do: "Jalankan `ping 127.0.0.1`.",
          expect: "Balasan `<1ms` walaupun kabel LAN dicabut — ini membuktikan TCP/IP stack sistem operasi kau berfungsi.",
        },
      ],
    },
    {
      type: "mistake",
      items: [
        "Perangkap exam paling popular: **`172.32.0.1` BUKAN private IP!** Julat private RFC 1918 ialah `172.16.0.0` hingga **`172.31.255.255`** sahaja (`/12`). `172.15.x.x` dan `172.32.x.x` adalah public!",
        "Menyangka `127.0.0.1` sahaja alamat loopback — sebenarnya keseluruhan `127.0.0.0/8` (`127.0.0.1` hingga `127.255.255.254`) ialah loopback.",
        "Nampak PC dapat IP `169.254.x.x` dan fikir itu IP router — sebenarnya itu **APIPA**, tanda paling jelas bahawa **PC gagal menghubungi DHCP server**.",
      ],
    },
    {
      type: "quiz",
      questions: [
        {
          id: "q1",
          kind: "single",
          prompt: "Alamat IPv4 manakah yang merupakan **Public IP** (BUKAN dalam RFC 1918)?",
          options: [
            { label: "10.250.0.1", explain: "Ini berada dalam 10.0.0.0/8 (RFC 1918 Private)." },
            { label: "172.31.255.1", explain: "172.31.x.x ialah octet terakhir yang masih dalam 172.16.0.0/12 (Private)." },
            { label: "172.32.0.1", explain: "Tepat! Private Class B tamat pada 172.31.255.255, jadi 172.32.0.1 ialah Public IP." },
            { label: "192.168.100.5", explain: "Ini berada dalam 192.168.0.0/16 (RFC 1918 Private)." },
          ],
          answer: 2,
        },
        {
          id: "q2",
          kind: "single",
          prompt: "Pengguna mengadu tiada internet dan `ipconfig` menunjukkan IP `169.254.42.19`. Apakah punca paling berkemungkinan?",
          options: [
            { label: "DNS server lambat", explain: "Masalah DNS tidak menukar alamat IP PC kepada 169.254.x.x." },
            { label: "PC gagal menghubungi DHCP server lalu guna APIPA", explain: "Betul! 169.254.0.0/16 (RFC 3927 APIPA) dijana sendiri apabila DHCP gagal." },
            { label: "IP tersebut milik rangkaian Tailscale", explain: "Tailscale guna 100.64.0.0/10 (RFC 6598)." },
            { label: "Router menggunakan Class A", explain: "169.254.x.x ialah julat link-local APIPA." },
          ],
          answer: 1,
        },
        {
          id: "q3",
          kind: "multi",
          prompt: "Pilih SEMUA julat RFC 1918 Private IPv4:",
          options: [
            { label: "10.0.0.0/8", explain: "Ya — RFC 1918 Class A." },
            { label: "172.16.0.0/12", explain: "Ya — RFC 1918 Class B (172.16.0.0 – 172.31.255.255)." },
            { label: "169.254.0.0/16", explain: "Bukan RFC 1918 — ini APIPA (RFC 3927)." },
            { label: "192.168.0.0/16", explain: "Ya — RFC 1918 Class C." },
          ],
          answers: [0, 1, 3],
        },
      ],
    },
    {
      type: "interview",
      lines: [
        {
          en: "RFC 1918 defines three private IPv4 ranges — 10.0.0.0/8, 172.16.0.0/12, and 192.168.0.0/16 — which are not routable on the public internet without NAT.",
          ms: "RFC 1918 menetapkan tiga julat IPv4 private — 10.0.0.0/8, 172.16.0.0/12, dan 192.168.0.0/16 — yang tidak dihalakan di internet awam tanpa NAT.",
        },
        {
          en: "Seeing a 169.254.x.x APIPA address immediately tells me the host could not reach a DHCP server, so I check Layer 1/2 connectivity and VLAN assignment first.",
          ms: "Melihat alamat APIPA 169.254.x.x serta-merta memberitahu saya host gagal menghubungi pelayan DHCP, jadi saya semak sambungan L1/L2 dan penetapan VLAN dahulu.",
        },
      ],
    },
  ],
  cards: [
    { id: "L1-5-c1", front: "RFC 1918 Private IPv4 ranges", back: "10.0.0.0/8, 172.16.0.0/12 (172.16–172.31), 192.168.0.0/16", hint: "3 julat private" },
    { id: "L1-5-c2", front: "APIPA / Link-Local range (RFC 3927)", back: "169.254.0.0/16 — assigned automatically when DHCP fails.", hint: "Tiada DHCP" },
    { id: "L1-5-c3", front: "IPv4 Loopback range", back: "127.0.0.0/8 (commonly 127.0.0.1)", hint: "localhost" },
    { id: "L1-5-c4", front: "CGNAT / Shared Address Space (RFC 6598)", back: "100.64.0.0/10 (used by ISPs and Tailscale)", hint: "Tailscale IP" },
    { id: "L1-5-c5", front: "Class D Multicast range", back: "224.0.0.0 – 239.255.255.255", hint: "OSPF, mDNS" },
  ],
  sources: [
    { label: "RFC 1918 — Address Allocation for Private Internets", url: "https://datatracker.ietf.org/doc/html/rfc1918" },
    { label: "RFC 3927 — Dynamic Configuration of IPv4 Link-Local Addresses (APIPA)", url: "https://datatracker.ietf.org/doc/html/rfc3927" },
    { label: "RFC 6598 — IANA-Reserved IPv4 Prefix for Shared Address Space", url: "https://datatracker.ietf.org/doc/html/rfc6598" },
  ],
};
