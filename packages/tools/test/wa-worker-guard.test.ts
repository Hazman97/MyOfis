import { afterEach, describe, expect, test } from "bun:test";
import { currentWaWorker, ensureWaWorker, onWaWorkerStart, rememberWaAllowlist, setWaWorkerFactory, type WaWorker } from "../src/whatsapp.ts";

function fakeWorker(calls: { cmd: string; args?: Record<string, unknown> }[]): WaWorker {
  return {
    state: "open",
    me: null,
    async call(cmd, args) {
      calls.push({ cmd, args });
      return { id: 1, ok: true };
    },
    onState: () => () => {},
    close() {},
  };
}

describe("WhatsApp worker guard (2026-12-05)", () => {
  afterEach(() => setWaWorkerFactory(null));

  test("the real worker (owner's bot session) never starts under bun test", async () => {
    setWaWorkerFactory(null);
    await expect(ensureWaWorker()).rejects.toThrow(/not started in tests/);
    expect(currentWaWorker()).toBeNull();
  });

  test("an allow-list is only remembered while no worker runs, then replayed into the next worker", async () => {
    const calls: { cmd: string; args?: Record<string, unknown> }[] = [];
    let made = 0;
    setWaWorkerFactory(() => {
      made++;
      return fakeWorker(calls);
    });
    rememberWaAllowlist({ groups: ["g@g.us"], dms: [] });
    expect(made).toBe(0);
    expect(currentWaWorker()).toBeNull();

    const started: WaWorker[] = [];
    const off = onWaWorkerStart((w) => started.push(w));
    const w = await ensureWaWorker();
    off();
    expect(made).toBe(1);
    expect(calls.map((c) => c.cmd)).toEqual(["start", "set_allowlist"]);
    expect(calls[1]!.args).toEqual({ groups: ["g@g.us"], dms: [] });
    expect(started).toEqual([w]);
  });
});
