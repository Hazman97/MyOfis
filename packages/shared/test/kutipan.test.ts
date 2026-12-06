import { describe, expect, test } from "bun:test";
import {
  CollectionOptions,
  DEFAULT_STATUS_TEMPLATE,
  addMonthsToDueDate,
  buildReminderText,
  canDmMember,
  effectivePayeeNames,
  formatPayeeLine,
  introMessage,
  isCollectionAdmin,
  isInFirstWeek,
  isQuietHours,
  isReminderDay,
  maskPhonesInText,
  matchCollectionForReceipt,
  matchMemberBySender,
  matchReceipt,
  parseConsentCommand,
  planReminderDms,
  shouldEditStatusList,
  statusText,
  type KutipanCollectionView,
  type KutipanMemberView,
  type KutipanPaymentView,
  type ReceiptExtraction,
} from "../src/kutipan.ts";

const baseOpts = CollectionOptions.parse({});

const netflix: KutipanCollectionView = {
  id: "col_nf",
  name: "Netflix Family",
  group_jid: "120363001@g.us",
  amount_sen: 1414,
  currency: "MYR",
  due_day: 5,
  payee_names: ["Siti Binti Ahmad", "1234567890", "DuitNow"],
  payee_line: "Maybank 1234••••90 (Siti)",
  admins: ["60123456789"],
  template: "",
  batch_minutes: 10,
  options: baseOpts,
  enabled: true,
  paused: false,
};

const members: KutipanMemberView[] = [
  { id: "m_ali", collection_id: "col_nf", name: "Ali", phone: "60111111111", lid: "1001@lid", active: true, paid_until: "2027-01-05" },
  { id: "m_abu", collection_id: "col_nf", name: "Abu", phone: "60122222222", lid: "1002@lid", active: true, paid_until: null },
  { id: "m_siti", collection_id: "col_nf", name: "Siti", phone: "60133333333", lid: "1003@lid", active: true, paid_until: null },
  { id: "m_mira", collection_id: "col_nf", name: "Mira", phone: "60144444444", lid: "1004@lid", active: true, paid_until: null },
];

const period = { id: "per_1", collection_id: "col_nf", period: "2026-12", due_date: "2026-12-05" };

const goodReceipt: ReceiptExtraction = {
  amount: 14.14,
  currency: "MYR",
  date_time: "2026-12-03T10:00:00+08:00",
  recipient_name: "SITI BINTI AHMAD",
  recipient_account_last4: "7890",
  sender_name: "Siti Hajar",
  bank_or_app: "Maybank2u",
  ref_no: "M2U-20261203-001",
  status_text: "Successful",
  looks_edited: false,
};

describe("Task 057 Pure Kutipan Logic", () => {
  test("statusText formats owner template with Valid till for prepaid members and status icons", () => {
    const payments: KutipanPaymentView[] = [
      {
        id: "pay_1",
        period_id: "per_1",
        member_id: "m_abu",
        status: "paid",
        amount_sen: 1414,
        paid_at: "2026-12-02T09:00:00Z",
        ref_no: "REF1",
        receipt_upload_id: null,
        receipt_hash: null,
        confidence: 0.99,
        decided_by: "ai",
        note: null,
      },
      {
        id: "pay_2",
        period_id: "per_1",
        member_id: "m_siti",
        status: "pending_review",
        amount_sen: 1000,
        paid_at: null,
        ref_no: "REF2",
        receipt_upload_id: null,
        receipt_hash: null,
        confidence: 0.7,
        decided_by: "ai",
        note: null,
      },
    ];
    const txt = statusText(netflix, period, members, payments);
    expect(txt).toContain("*Netflix Family* — RM14.14 seorang");
    expect(txt).toContain("Tarikh akhir: setiap 5hb");
    expect(txt).toContain("1. Ali (Valid till 5 Jan 27) ✅");
    expect(txt).toContain("2. Abu ✅");
    expect(txt).toContain("3. Siti ❓");
    expect(txt).toContain("4. Mira ⏳");
    expect(txt).toContain("Bayar ke: Maybank 1234••••90 (Siti)");
  });

  test("matchMemberBySender matches by phone or LID only, never by display name", () => {
    expect(matchMemberBySender({ phone: "014-444 4444" }, members)?.id).toBe("m_mira");
    expect(matchMemberBySender({ lid: "1003:12@lid" }, members)?.id).toBe("m_siti");
    expect(matchMemberBySender({ phone: "60199999999", lid: "9999@lid" }, members)).toBeNull();
    expect(isCollectionAdmin("012-345 6789", netflix.admins)).toBe(true);
    expect(isCollectionAdmin("014-444 4444", netflix.admins)).toBe(false);
  });

  test("matchReceipt covers paid, short amount, wrong payee, reused ref/hash, old date, non-member, already paid, multi-month, paying for others, spouse name note, manual mode", () => {
    const emptyHist = { usedRefNos: new Set<string>(), usedHashes: new Set<string>(), periodPayments: [], allMembers: members };

    // 1. Exact valid receipt -> paid
    const ok = matchReceipt(goodReceipt, netflix, members[2]!, period, emptyHist, { receiptHash: "hash1" });
    expect(ok.decision).toBe("paid");
    expect(ok.monthsCovered).toBe(1);
    expect(ok.targetMemberIds).toEqual(["m_siti"]);

    // 2. Short amount -> review
    const short = matchReceipt({ ...goodReceipt, amount: 10 }, netflix, members[2]!, period, emptyHist);
    expect(short.decision).toBe("review");
    expect(short.reasons.some((r) => r.includes("jumlah kurang"))).toBe(true);

    // 3. Wrong payee -> review
    const wrongPayee = matchReceipt(
      { ...goodReceipt, recipient_name: "Orang Lain", recipient_account_last4: "0000" },
      netflix,
      members[2]!,
      period,
      emptyHist,
    );
    expect(wrongPayee.decision).toBe("review");
    expect(wrongPayee.reasons.some((r) => r.includes("penerima"))).toBe(true);

    // 4. Reused ref_no -> review
    const dupRef = matchReceipt(goodReceipt, netflix, members[2]!, period, {
      ...emptyHist,
      usedRefNos: new Set(["m2u-20261203-001"]),
    });
    expect(dupRef.decision).toBe("review");
    expect(dupRef.reasons.some((r) => r.includes("rujukan"))).toBe(true);

    // 5. Reused image hash -> review
    const dupHash = matchReceipt(goodReceipt, netflix, members[2]!, period, {
      ...emptyHist,
      usedHashes: new Set(["hash_dup"]),
    }, { receiptHash: "hash_dup" });
    expect(dupHash.decision).toBe("review");
    expect(dupHash.reasons.some((r) => r.includes("gambar resit sama"))).toBe(true);

    // 6. Old date -> review
    const oldDate = matchReceipt({ ...goodReceipt, date_time: "2026-10-01T10:00:00+08:00" }, netflix, members[2]!, period, emptyHist);
    expect(oldDate.decision).toBe("review");
    expect(oldDate.reasons.some((r) => r.includes("luar tempoh"))).toBe(true);

    // 7. Unknown sender (non-member) -> review (never auto-paid)
    const unknown = matchReceipt(goodReceipt, netflix, null, period, emptyHist);
    expect(unknown.decision).toBe("review");
    expect(unknown.reasons.some((r) => r.includes("tiada dalam senarai"))).toBe(true);

    // 8. Already paid (prepaid Ali) -> review
    const already = matchReceipt(goodReceipt, netflix, members[0]!, period, emptyHist);
    expect(already.decision).toBe("review");
    expect(already.reasons.some((r) => r.includes("sudah bayar"))).toBe(true);

    // 9. Multi-month payment (3x share -> monthsCovered = 3)
    const multi = matchReceipt({ ...goodReceipt, amount: 42.42 }, netflix, members[2]!, period, emptyHist);
    expect(multi.decision).toBe("paid");
    expect(multi.monthsCovered).toBe(3);
    expect(addMonthsToDueDate("2026-12-05", 3, 5)).toBe("2027-03-05");

    // 10. Paying for others via caption ("untuk Siti + Mira", 2x share)
    const forTwo = matchReceipt({ ...goodReceipt, amount: 28.28 }, netflix, members[0]!, period, emptyHist, {
      caption: "bayar untuk Siti + Mira",
    });
    expect(forTwo.decision).toBe("paid");
    expect(forTwo.targetMemberIds).toEqual(["m_siti", "m_mira"]);

    // 11. Spouse's bank account name mismatch -> still paid, with note for admin
    const spouse = matchReceipt({ ...goodReceipt, sender_name: "Ahmad Bin Razak" }, netflix, members[2]!, period, emptyHist);
    expect(spouse.decision).toBe("paid");
    expect(spouse.senderNameNote).toContain("Ahmad Bin Razak");

    // 12. Manual mode (auto_approve: false) -> review
    const manual = matchReceipt(
      goodReceipt,
      { ...netflix, options: { ...baseOpts, auto_approve: false } },
      members[2]!,
      period,
      emptyHist,
    );
    expect(manual.decision).toBe("review");
    expect(manual.reasons.some((r) => r.includes("mod manual"))).toBe(true);
  });

  test("matchCollectionForReceipt handles multiple collections in the same group (by amount, caption, or ambiguous)", () => {
    const yt = { id: "col_yt", name: "YouTube Premium", amount_sen: 500, enabled: true, paused: false };
    const cols = [netflix, yt];

    expect(matchCollectionForReceipt(cols, 1414, "")).toEqual({ kind: "matched", collection: netflix });
    expect(matchCollectionForReceipt(cols, 500, "")).toEqual({ kind: "matched", collection: yt });
    expect(matchCollectionForReceipt(cols, 999, "bayar untuk youtube bulan ni")).toEqual({ kind: "matched", collection: yt });
    expect(matchCollectionForReceipt(cols, 999, "dah bayar").kind).toBe("ambiguous");
  });

  test("edit-vs-new status list decision (<15 min edit, else new, never delete)", () => {
    const now = Date.parse("2026-12-03T10:20:00Z");
    expect(shouldEditStatusList("2026-12-03T10:10:00Z", now)).toBe("edit");
    expect(shouldEditStatusList("2026-12-03T10:04:00Z", now)).toBe("new");
    expect(shouldEditStatusList(null, now)).toBe("new");
  });

  test("reminders respect quiet hours, reminder schedule, merging across collections, once-a-day, and hourly rate cap", () => {
    // 23:00 KL = 15:00 UTC -> quiet
    expect(isQuietHours("22:00-08:00", new Date("2026-12-03T15:00:00Z"))).toBe(true);
    // 10:00 KL = 02:00 UTC -> not quiet
    expect(isQuietHours("22:00-08:00", new Date("2026-12-03T02:00:00Z"))).toBe(false);

    // Due 2026-12-05, days_before [3, 1, 0], after_due_every_days 2
    expect(isReminderDay("2026-12-05", baseOpts, new Date("2026-12-02T02:00:00Z"))).toBe(true); // -3
    expect(isReminderDay("2026-12-05", baseOpts, new Date("2026-12-03T02:00:00Z"))).toBe(false); // -2
    expect(isReminderDay("2026-12-05", baseOpts, new Date("2026-12-05T02:00:00Z"))).toBe(true); // 0
    expect(isReminderDay("2026-12-05", baseOpts, new Date("2026-12-07T02:00:00Z"))).toBe(true); // +2

    const items = [
      { collectionId: "c1", collectionName: "Netflix", memberId: "m1", memberName: "Siti", phone: "60133333333", amountSen: 1414, currency: "MYR", dueDate: "2026-12-05", payeeLine: "Maybank 1234", merge: true },
      { collectionId: "c2", collectionName: "YouTube", memberId: "m2", memberName: "Siti", phone: "60133333333", amountSen: 500, currency: "MYR", dueDate: "2026-12-05", payeeLine: "Maybank 1234", merge: true },
      { collectionId: "c1", collectionName: "Netflix", memberId: "m3", memberName: "Mira", phone: "60144444444", amountSen: 1414, currency: "MYR", dueDate: "2026-12-05", payeeLine: "Maybank 1234", merge: true },
    ];
    // Merged for Siti + 1 for Mira = 2 DMs; if hourly cap allows only 1, 1 is sent now and 1 deferred
    const plan = planReminderDms(items, {
      remindedPhonesToday: new Set(),
      sentTimestampsLastHour: Array.from({ length: 19 }, () => Date.now() - 10_000),
      maxPerHour: 20,
    });
    expect(plan.sendNow).toHaveLength(1);
    expect(plan.sendNow[0]!.phone).toBe("60133333333");
    expect(plan.sendNow[0]!.text).toContain("Netflix");
    expect(plan.sendNow[0]!.text).toContain("YouTube");
    expect(plan.deferredCount).toBe(1);

    // Already reminded today -> skipped
    const skipped = planReminderDms(items, {
      remindedPhonesToday: new Set(["60133333333", "60144444444"]),
      sentTimestampsLastHour: [],
    });
    expect(skipped.sendNow).toHaveLength(0);
    expect(buildReminderText([items[0]!])).toContain("RM14.14");
    expect(maskPhonesInText("Call 0123456789 now")).toContain("+6012•••789");
  });

  test("Task 083: pay_accounts formats 0/1/2 accounts with/without QR and merges holders + last 4 digits into payee_names", () => {
    const period = { period: "2026-12", due_date: "2026-12-05" };
    const base = {
      name: "Netflix Family",
      amount_sen: 1414,
      currency: "MYR",
      due_day: 5,
      payee_line: "",
      template: DEFAULT_STATUS_TEMPLATE,
    };

    // 0 accounts, no payee_line -> placeholder
    expect(statusText({ ...base, options: { pay_accounts: [] } }, period, [], [])).toContain("(sila tetapkan akaun bayaran)");

    // 0 accounts, legacy payee_line -> keeps legacy
    expect(statusText({ ...base, payee_line: "Maybank 1234567890 (Siti Ahmad)", options: { pay_accounts: [] } }, period, [], [])).toContain(
      "Bayar ke: Maybank 1234567890 (Siti Ahmad)",
    );

    // 1 account without QR
    const acc1 = { id: "a1", label: "Maybank Siti", bank: "Maybank", account_no: "1234567890", holder: "Siti Ahmad" };
    const text1 = statusText({ ...base, options: { pay_accounts: [acc1] } }, period, [], []);
    expect(text1).toContain("🏦 Maybank 1234567890 (Siti Ahmad)");
    expect(text1).not.toContain("📷 QR: lihat gambar di bawah");

    // 2 accounts with QR on second
    const acc2 = { id: "a2", label: "CIMB Ali", bank: "CIMB", account_no: "880011223344", holder: "Ali Hassan", qr_upload_id: "upl_qr_2" };
    const text2 = statusText({ ...base, options: { pay_accounts: [acc1, acc2] } }, period, [], []);
    expect(text2).toContain("🏦 Maybank 1234567890 (Siti Ahmad)");
    expect(text2).toContain("🏦 CIMB 880011223344 (Ali Hassan)");
    expect(text2).toContain("📷 QR: lihat gambar di bawah");

    // effectivePayeeNames merges owner-typed + holders + last 4 digits (deduped)
    const merged = effectivePayeeNames(["DuitNow", "siti ahmad"], [acc1, acc2]);
    expect(merged).toEqual(["DuitNow", "siti ahmad", "7890", "Ali Hassan", "3344"]);
    expect(formatPayeeLine({ payee_line: "old", options: { pay_accounts: [acc1] } })).toBe("🏦 Maybank 1234567890 (Siti Ahmad)");

    // matchReceipt accepts a receipt paid to the 2nd account's holder even if payee_names is empty
    const member = { id: "m1", collection_id: "c1", name: "Mira", phone: "60123456789", lid: null, active: true, paid_until: null };
    const res = matchReceipt(
      {
        amount: 14.14,
        currency: "MYR",
        date_time: "2026-12-03T10:00:00+08:00",
        recipient_name: "ALI HASSAN",
        recipient_account_last4: "3344",
        sender_name: "MIRA",
        bank_or_app: "CIMB Clicks",
        ref_no: "REF-083-1",
        status_text: "Successful",
        looks_edited: false,
      },
      {
        amount_sen: 1414,
        currency: "MYR",
        payee_names: [],
        options: CollectionOptions.parse({ pay_accounts: [acc1, acc2] }),
      },
      member,
      period,
      { usedRefNos: new Set(), usedHashes: new Set(), periodPayments: [], allMembers: [member] },
    );
    expect(res.decision).toBe("paid");
  });

  test("Task 084: introMessage, parseConsentCommand, canDmMember, isInFirstWeek", () => {
    const intro = introMessage({ collectionName: "Netflix Family", ownerName: "Siti Ahmad" });
    expect(intro).toContain("Netflix Family");
    expect(intro).toContain("Siti Ahmad");
    expect(intro).toContain("STOP");

    expect(parseConsentCommand("STOP")).toBe("stop");
    expect(parseConsentCommand("  berhenti ")).toBe("stop");
    expect(parseConsentCommand("START")).toBe("start");
    expect(parseConsentCommand("  start ")).toBe("start");
    expect(parseConsentCommand("siapa belum bayar?")).toBeNull();

    expect(canDmMember({ dm_opt_out: false, dm_seen_at: null }, { intro_sent_at: null })).toBe(false);
    expect(canDmMember({ dm_opt_out: false, dm_seen_at: "2026-12-01T00:00:00Z" }, { intro_sent_at: null })).toBe(true);
    expect(canDmMember({ dm_opt_out: false, dm_seen_at: null }, { intro_sent_at: "2026-12-01T00:00:00Z" })).toBe(true);
    expect(canDmMember({ dm_opt_out: true, dm_seen_at: "2026-12-01T00:00:00Z" }, { intro_sent_at: "2026-12-01T00:00:00Z" })).toBe(false);

    const introAt = "2026-12-01T00:00:00Z";
    expect(isInFirstWeek(introAt, Date.parse("2026-12-05T00:00:00Z"))).toBe(true);
    expect(isInFirstWeek(introAt, Date.parse("2026-12-08T00:00:00Z"))).toBe(false);
    expect(isInFirstWeek(null, Date.parse("2026-12-05T00:00:00Z"))).toBe(false);
  });
});
