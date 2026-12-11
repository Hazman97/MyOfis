import type { Lesson } from "../types.ts";

export const L0_8: Lesson = {
  id: "L0-8-bandwidth-latency-jitter-loss",
  level: 0,
  title: "Bandwidth, throughput, latency, jitter & packet loss",
  minutes: 12,
  summary: "Lima ukuran kualiti pautan rangkaian dan kenapa panggilan video benci jitter sedangkan muat turun fail tidak terlalu terjejas.",
  blocks: [
    {
      type: "hook",
      text: "Kenapa internet 500 Mbps di pejabat masih boleh rasa 'lag' semasa panggilan Zoom atau main permainan dalam talian — sedangkan muat turun fail 1 GB selesai dalam beberapa saat?",
    },
    {
      type: "analogy",
      title: "Paip Air: Lebar, Panjang, Rentak & Bocor",
      text: "Bayangkan sambungan rangkaian macam paip air. **Bandwidth** ialah lebar paip (kapasiti maksimum air yang boleh lalu). **Throughput** ialah jumlah air sebenar yang keluar di hujung. **Latency** ialah panjang paip (masa untuk setitik air sampai dari pangkal ke hujung). **Jitter** ialah air keluar kejap laju kejap perlahan (tidak sekata). **Packet loss** ialah paip bocor — sebahagian titisan hilang di tengah jalan!",
    },
    {
      type: "text",
      heading: "5 Metrik Kualiti Rangkaian",
      md: [
        'Untuk mendiagnosis masalah "internet lambat", jurutera rangkaian memisahkan kelajuan kepada 5 metrik tepat:',
        "",
        "- **Bandwidth (bps / Mbps / Gbps):** Kapasiti teori maksimum satu pautan untuk menghantar data dalam satu saat.",
        "- **Throughput (bps / Mbps / Gbps):** Kadar sebenar data yang berjaya dipindahkan dalam dunia nyata. Throughput **sentiasa ≤ bandwidth** kerana protocol overhead (header Ethernet/IP/TCP), kesesakan, dan ralat. (Goodput pula ialah data aplikasi tulen tanpa header.)",
        "- **Latency / Delay (ms):** Masa yang diambil oleh satu paket dari sumber ke destinasi (atau pergi-balik, dipanggil **RTT — Round-Trip Time** seperti yang ditunjukkan oleh `ping`).",
        "- **Jitter (ms):** Perbezaan/variasi latency antara satu paket dengan paket berikutnya (contoh: paket 1 = 20 ms, paket 2 = 75 ms, paket 3 = 18 ms → jitter tinggi).",
        "- **Packet Loss (%):** Peratusan paket yang gugur di tengah jalan akibat kesesakan buffer router, gangguan Wi-Fi, atau kabel rosak.",
      ].join("\n"),
    },
    {
      type: "figure",
      component: "LinkQuality",
      caption: "Ubah gelangsar Bandwidth, Latency, Jitter, dan Packet Loss untuk melihat kesannya pada paip trafik secara langsung.",
    },
    {
      type: "compare",
      left: "Panggilan Video / VoIP (Real-time)",
      right: "Muat Turun Fail (Download)",
      rows: [
        { topic: "Keperluan Bandwidth", left: "Sederhana (1–4 Mbps sudah memadai)", right: "Lagi tinggi bandwidth, lagi cepat fail siap" },
        { topic: "Sensitiviti Latency", left: "Sangat sensitif (> 150 ms sehala mula rasa cakap bertindih)", right: "Kurang sensitif — tidak kisah mula lambat 100 ms" },
        { topic: "Sensitiviti Jitter", left: "Amat sensitif (> 30 ms menyebabkan suara robot/putus-putus)", right: "Tidak kisah — perisian cuma susun semula di memori" },
        { topic: "Kesan Packet Loss", left: "Bingkai video beku / audio hilang (UDP tidak hantar semula)", right: "TCP hantar semula paket hilang secara automatik (cuma perlahan sedikit)" },
      ],
    },
    {
      type: "realworld",
      text: "Apabila kau capai server **AWS** di Singapura dari Malaysia, RTT latency biasanya sekitar 10–30 ms — cukup rendah untuk SSH dan aplikasi web responsif. Tetapi kalau Wi-Fi pejabat mengalami gangguan dan **jitter** melonjak ke 80 ms atau **packet loss** 3%, panggilan pelanggan akan terus putus-putus walaupun Speedtest masih tunjuk 200 Mbps!",
    },
    {
      type: "lab",
      title: "Lab Mini: Ukur Latency, Jitter & Packet Loss dengan ping",
      steps: [
        {
          do: "Jalankan `ping -n 10 1.1.1.1` dalam PowerShell.",
          expect: "Lihat bahagian `Approximate round trip times`: perbezaan antara `Minimum` dan `Maximum` memberi gambaran kasar jitter, dan `Lost = 0 (0% loss)` mengesahkan tiada paket gugur.",
        },
        {
          do: "Bandingkan keputusan `ping -n 10` ke alamat gateway LAN kau dengan `1.1.1.1`.",
          expect: "Gateway LAN biasanya `1–3 ms` dengan variasi sangat kecil; `1.1.1.1` lebih tinggi sedikit kerana merentasi pautan WAN ISP.",
        },
      ],
    },
    {
      type: "mistake",
      items: [
        "Menaik taraf pelan bandwidth (contoh 100 Mbps → 500 Mbps) untuk selesaikan masalah 'lag' panggilan Zoom sedangkan punca sebenar ialah jitter Wi-Fi atau packet loss.",
        "Menganggap throughput sama dengan bandwidth — walaupun pautan Ethernet ialah 1 Gbps (1000 Mbps), throughput TCP dunia nyata biasanya sekitar ~940 Mbps disebabkan overhead header.",
      ],
    },
    {
      type: "quiz",
      questions: [
        {
          id: "q1",
          kind: "single",
          prompt: "Apakah perbezaan antara Bandwidth dan Throughput?",
          options: [
            { label: "Bandwidth ialah kapasiti maksimum secara teori; Throughput ialah kadar pemindahan data sebenar yang dicapai", explain: "Betul! Throughput sentiasa kurang daripada atau sama dengan bandwidth." },
            { label: "Bandwidth diukur dalam ms; Throughput diukur dalam Mbps", explain: "Salah — kedua-duanya diukur dalam bps/Mbps/Gbps; ms ialah unit latency dan jitter." },
            { label: "Throughput sentiasa lebih tinggi daripada Bandwidth", explain: "Salah — throughput tidak boleh melebihi kapasiti fizikal pautan." },
          ],
          answer: 0,
        },
        {
          id: "q2",
          kind: "single",
          prompt: "Mengapa panggilan suara/video (VoIP) amat sensitif terhadap Jitter, sedangkan muat turun fail tidak terlalu terjejas?",
          options: [
            { label: "Panggilan masa nyata perlukan paket tiba pada rentak sekata untuk dimainkan segera; muat turun boleh menimbal (buffer) dan menyusun semula paket", explain: "Betul! Jika jitter melebihi saiz jitter buffer, paket yang lambat tiba terpaksa dibuang menyebabkan suara tersekat." },
            { label: "Muat turun fail tidak melalui router", explain: "Salah — kedua-duanya melalui rangkaian dan router yang sama." },
          ],
          answer: 0,
        },
        {
          id: "q3",
          kind: "single",
          prompt: "Ujian ping menunjukkan 5 paket tiba dengan masa: 15 ms, 85 ms, 18 ms, 92 ms, 16 ms (0% loss). Apakah masalah utama yang sedang berlaku?",
          options: [
            { label: "Packet loss tinggi", explain: "Salah — 0% loss bermakna tiada paket hilang." },
            { label: "Jitter tinggi", explain: "Betul! Variasi masa ketibaan melompat besar antara 15 ms dan 92 ms." },
            { label: "Bandwidth sifar", explain: "Salah — paket masih berjaya sampai." },
          ],
          answer: 1,
        },
      ],
    },
    {
      type: "interview",
      lines: [
        {
          en: "Bandwidth is the link's theoretical capacity, whereas throughput is the actual data rate achieved after protocol overhead and congestion.",
          ms: "Bandwidth ialah kapasiti teori pautan, manakala throughput ialah kadar data sebenar yang dicapai selepas overhead protokol dan kesesakan.",
        },
        {
          en: "Real-time voice and video are highly sensitive to latency, jitter, and packet loss, so upgrading bandwidth alone will not fix choppy calls caused by Wi-Fi interference or congested queues.",
          ms: "Suara dan video masa nyata amat sensitif kepada latency, jitter, dan packet loss, jadi menaik taraf bandwidth semata-mata tidak menyelesaikan panggilan tersekat akibat gangguan Wi-Fi atau giliran trafik sesak.",
        },
      ],
    },
  ],
  cards: [
    { id: "L0-8-c1", front: "Bandwidth vs Throughput", back: "Bandwidth = theoretical maximum capacity (bps); Throughput = actual measured data transfer rate (always <= bandwidth).", hint: "Kapasiti teori vs kelajuan sebenar" },
    { id: "L0-8-c2", front: "Latency (RTT)", back: "Time for a packet to travel from source to destination (or round-trip time, measured in milliseconds).", hint: "Masa perjalanan paket (ms)" },
    { id: "L0-8-c3", front: "Jitter", back: "Variation in packet arrival delay (ms); high jitter breaks real-time voice/video playback.", hint: "Ketidaksekataan masa ketibaan paket" },
    { id: "L0-8-c4", front: "Packet loss", back: "Percentage of packets dropped before reaching the destination due to congestion, interference, or faulty hardware.", hint: "Peratus paket gugur di tengah jalan" },
  ],
  sources: [
    { label: "Cisco — Quality of Service (QoS) for Voice/Video Targets (Latency, Jitter, Loss)", url: "https://www.cisco.com/c/en/us/td/docs/solutions/Enterprise/WAN_and_MAN/QoS_SRND/QoS-SRND-Book/QoSIntro.html" },
    { label: "RFC 3393 — IP Packet Delay Variation Metric (Jitter)", url: "https://datatracker.ietf.org/doc/html/rfc3393" },
  ],
};
