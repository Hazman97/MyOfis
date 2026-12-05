import { describe, expect, test } from "bun:test";
import {
  aiSoundingProblems,
  BANNED_AI_CAPTION_PHRASES,
  dHash,
  groupNearDuplicates,
  hamming,
  outputName,
  parseVisionSheetJson,
  pickStory,
  sharedWordCopyProblem,
  technicalScore,
} from "../src/index.ts";

describe("dHash & hamming", () => {
  test("computes deterministic 64-bit hash on fixed 9x8 arrays and exact hamming distance", () => {
    // Strictly increasing left-to-right every row -> all 64 bits set
    const inc = new Uint8Array(72);
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 9; x++) inc[y * 9 + x] = x * 20;
    }
    const hInc = dHash(inc);
    expect(hInc).toBe((1n << 64n) - 1n);

    // Flat image -> 0n
    const flat = new Uint8Array(72).fill(128);
    const hFlat = dHash(flat);
    expect(hFlat).toBe(0n);
    expect(hamming(hInc, hFlat)).toBe(64);
    expect(hamming(hInc, hInc)).toBe(0);

    // Flip 3 bits
    const near = hInc ^ 0b1011n;
    expect(hamming(hInc, near)).toBe(3);

    expect(() => dHash(new Uint8Array(10))).toThrow(/72 bytes/);
  });
});

describe("groupNearDuplicates", () => {
  test("groups near-duplicates within maxDistance and keeps the sharpest (lowest blur)", () => {
    const items = [
      { id: "a-blurry", hash: 0b11110000n, blur: 6.5 },
      { id: "a-sharp", hash: 0b11110001n, blur: 1.2 }, // distance 1 from a-blurry
      { id: "a-mid", hash: 0b11110011n, blur: 3.0 }, // distance 1 from a-sharp
      { id: "b-distinct", hash: 0xffff00000000n, blur: 2.0 },
    ];
    const { kept, dropped, groups } = groupNearDuplicates(items, 6);
    expect(kept.map((x) => x.id)).toEqual(["a-sharp", "b-distinct"]);
    expect(dropped.map((x) => x.id)).toEqual(["a-mid", "a-blurry"]);
    expect(groups).toHaveLength(2);
    expect(groups[0]!.map((x) => x.id)).toEqual(["a-sharp", "a-mid", "a-blurry"]);
  });
});

describe("technicalScore", () => {
  test("rewards sharp well-exposed images and penalizes blur, dark (<40), and blown-out (>220)", () => {
    const sharpGood = technicalScore({ blur: 1.0, yavg: 128 });
    const blurry = technicalScore({ blur: 10.0, yavg: 128 });
    const tooDark = technicalScore({ blur: 1.0, yavg: 15 });
    const blownOut = technicalScore({ blur: 1.0, yavg: 245 });

    expect(sharpGood).toBeGreaterThan(blurry);
    expect(sharpGood).toBeGreaterThan(tooDark);
    expect(sharpGood).toBeGreaterThan(blownOut);
    expect(tooDark).toBeLessThan(sharpGood - 20);
    expect(blownOut).toBeLessThan(sharpGood - 20);
  });
});

describe("pickStory", () => {
  test("spreads across moments, keeps story order then score, and respects count & min 2", () => {
    const rated = [
      { id: "1", name: "a.jpg", moment: "sanding", score: 95 },
      { id: "2", name: "b.jpg", moment: "sanding", score: 92 },
      { id: "3", name: "c.jpg", moment: "sanding", score: 90 },
      { id: "4", name: "d.jpg", moment: "persiapan", score: 80 },
      { id: "5", name: "e.jpg", moment: "akad/nikah", score: 88 },
      { id: "6", name: "f.jpg", moment: "keluarga", score: 85 },
      { id: "7", name: "g.jpg", moment: "kawan", score: 82 },
      { id: "8", name: "h.jpg", moment: "detail", score: 78 },
    ];

    const picks = pickStory(rated, 6);
    expect(picks).toHaveLength(6);
    // All 6 distinct moments should be represented in story order
    expect(picks.map((p) => p.moment)).toEqual([
      "persiapan",
      "akad/nikah",
      "sanding",
      "keluarga",
      "kawan",
      "detail",
    ]);

    // Never returns fewer than 2 when >= 2 exist, even if count = 1
    expect(pickStory(rated, 1)).toHaveLength(2);
    // Never returns more than count
    expect(pickStory(rated, 5)).toHaveLength(5);
  });
});

describe("outputName", () => {
  test("strips unsafe characters, normalizes moment, and keeps extension", () => {
    expect(outputName(1, "akad/nikah", "IMG_1234.JPG")).toBe("01-akad-IMG_1234.jpg");
    expect(outputName(12, "keluarga", "../weird path/my photo (1)!!.webp")).toBe("12-keluarga-my_photo_1.webp");
    expect(outputName(3, "sanding", "C:\\foo\\bar\\DSC 0099.PNG")).toBe("03-sanding-DSC_0099.png");
  });
});

describe("aiSoundingProblems", () => {
  test("catches every banned phrase, em dash, >1 exclamation, >2 emoji, and >3 hashtags", () => {
    for (const phrase of BANNED_AI_CAPTION_PHRASES) {
      const probs = aiSoundingProblems(`Hari ini ${phrase} buat kami.`);
      expect(probs.length).toBeGreaterThan(0);
    }
    expect(aiSoundingProblems("Alhamdulillah — akhirnya sah.")).toContain("contains em dash (—)");
    expect(aiSoundingProblems("Sah! Terima kasih semua!")).toEqual([
      expect.stringContaining("exclamation"),
    ]);
    expect(aiSoundingProblems("Akhirnya sah 🤍✨💍")).toEqual([
      expect.stringContaining("emoji"),
    ]);
    expect(aiSoundingProblems("Alhamdulillah #nikah #kahwin #keluarga #2026")).toEqual([
      expect.stringContaining("hashtags"),
    ]);
  });

  test("passes a plain everyday Malay caption", () => {
    const plain = "14 Disember, Masjid Putra. Akhirnya sah juga 🤍 Terima kasih semua yang datang doakan kami. #nikah #2026";
    expect(aiSoundingProblems(plain)).toEqual([]);
  });
});

describe("sharedWordCopyProblem", () => {
  test("refuses captions sharing 8+ consecutive words with web text from the same run", () => {
    const webSources = [
      "Contoh kapsyen kahwin: Alhamdulillah akhirnya sah menjadi suami isteri yang halal di sisi agama dan keluarga hari ini.",
    ];
    const copied = "Alhamdulillah akhirnya sah menjadi suami isteri yang halal hari ini.";
    expect(sharedWordCopyProblem(copied, webSources)).toContain("shares 8+ consecutive words");

    const original = "14 Disember di Shah Alam, akhirnya sah juga. Terima kasih mak ayah dan kawan-kawan.";
    expect(sharedWordCopyProblem(original, webSources)).toBeNull();
  });
});

describe("parseVisionSheetJson", () => {
  test("parses valid fenced or raw JSON and rejects garbage", () => {
    const fenced = '```json\n[{"n":1,"moment":"akad","eyes_closed":false,"faces_clear":true,"smile":true,"keep":9,"why":"senyum jelas masa akad nikah"}]\n```';
    const parsed = parseVisionSheetJson(fenced);
    expect(parsed).toEqual([
      {
        n: 1,
        moment: "akad/nikah",
        eyes_closed: false,
        faces_clear: true,
        smile: true,
        keep: 9,
        why: "senyum jelas masa akad nikah",
      },
    ]);
    expect(parseVisionSheetJson("not json at all")).toBeNull();
    expect(parseVisionSheetJson("[]")).toBeNull();
  });
});
