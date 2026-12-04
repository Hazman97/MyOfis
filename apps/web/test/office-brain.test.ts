import { describe, expect, test } from "bun:test";
import { EVENT_TYPES, apply, initialState, type AgentEvent, type EventBody, type OfficeState } from "@agent-office/shared";
import { buildOfficeMap } from "../src/office/map/build.ts";
import { parseOfficeMap } from "../src/office/map/tmj.ts";
import { CATCH_UP_MS, OfficeWorld, assignDesks, clipSpeech80, klTimeOfDayTint, resolveSpeechBubbles } from "../src/office/brain/world.ts";
import { REACTIONS } from "../src/office/brain/reactions.ts";
import type { AgentInfo } from "../src/office/brain/intent.ts";

const layout = parseOfficeMap(buildOfficeMap().map);

const agent = (id: string, slug: string, sprite = "default", extra: Partial<AgentInfo> = {}): AgentInfo => ({
  id,
  slug,
  name: slug,
  sprite,
  enabled: true,
  runner_id: null,
  desk_x: 0,
  desk_y: 0,
  ...extra,
});

/** A small office: drives the reducer and the world together, like the web app does. */
class Office {
  state: OfficeState = initialState();
  world = new OfficeWorld(layout);
  #id = 1;
  constructor(public agents: AgentInfo[]) {
    this.emit({ type: "runner.online", payload: { runner_id: "rn1", name: "main-pc" } });
    this.world.sync(this.state, agents);
  }
  emit(body: EventBody, extra: { run_id?: string; agent_id?: string } = {}): AgentEvent {
    const e = { id: this.#id++, ts: new Date().toISOString(), run_id: extra.run_id ?? null, agent_id: extra.agent_id ?? null, ...body } as AgentEvent;
    apply(this.state, e);
    this.world.sync(this.state, this.agents);
    return e;
  }
  run(ms: number, step = 50) {
    for (let t = 0; t < ms; t += step) this.world.update(step);
  }
  char(id: string) {
    return this.world.characters().find((c) => c.id === id);
  }
  place(id: string) {
    return this.world.debug(id)?.place ?? null;
  }
  // ---- event shorthands
  job(agentId: string, jobId: string, parent: string | null = null) {
    this.emit({ type: "job.created", payload: { job_id: jobId, agent_id: agentId, project_id: null, type: "task", title: "t", trigger: "manual", parent_job_id: parent } });
  }
  start(agentId: string, runId: string, jobId: string) {
    this.emit({ type: "run.started", payload: { run_id: runId, job_id: jobId, agent_id: agentId, runner_id: "rn1" } }, { run_id: runId, agent_id: agentId });
  }
  finish(agentId: string, runId: string, jobId: string) {
    this.emit(
      { type: "run.finished", payload: { run_id: runId, job_id: jobId, status: "done", tokens_in: 1, tokens_out: 1, cost_usd: 0, cost_unknown: false } },
      { run_id: runId, agent_id: agentId },
    );
  }
  tool(agentId: string, runId: string, category: "code" | "browser" | "search" | "read_docs" | "shell" | "meeting" | "git") {
    this.emit({ type: "agent.tool_call", payload: { call_id: `c${this.#id}`, tool: "x", category, args: {} } }, { run_id: runId, agent_id: agentId });
  }
}

const qa = agent("a_qa", "qa-bot", "tester");
const dev = agent("a_dev", "dev-bot", "coder");

describe("office brain", () => {
  test("first sync places idle agents in the pantry instantly", () => {
    const o = new Office([qa, dev]);
    for (const id of [qa.id, dev.id]) {
      expect(layout.places.find((p) => p.id === o.place(id))?.zone).toBe("pantry");
      expect(o.char(id)?.alpha).toBe(1);
      expect(o.char(id)?.moving).toBe(false);
    }
    expect(o.place(qa.id)).not.toBe(o.place(dev.id));
  });

  test("run.started: walks to its own desk and sits; tool categories change the look", () => {
    const o = new Office([qa, dev]);
    o.job(qa.id, "j1");
    o.start(qa.id, "r1", "j1");
    o.run(CATCH_UP_MS);
    const desk = o.world.deskOf(qa.id)!;
    expect(o.place(qa.id)).toBe(desk);
    expect(o.char(qa.id)).toMatchObject({ seated: true, moving: false, facing: "up" });

    o.emit({ type: "agent.thinking", payload: { summary: "reading the page" } }, { run_id: "r1", agent_id: qa.id });
    expect(o.char(qa.id)?.bubble).toBe("think");
    o.tool(qa.id, "r1", "code");
    expect(o.char(qa.id)).toMatchObject({ pose: "type", bubble: null });
    expect(o.world.screens().get(Number(desk.split("-")[1]))).toBe("code");
    o.tool(qa.id, "r1", "browser");
    expect(o.char(qa.id)?.bubble).toBe("browser");
    expect(o.world.screens().get(Number(desk.split("-")[1]))).toBe("browser");

    o.tool(qa.id, "r1", "search");
    o.run(CATCH_UP_MS);
    expect(layout.places.find((p) => p.id === o.place(qa.id))?.zone).toBe("library");
    expect(o.char(qa.id)).toMatchObject({ seated: false, bubble: "search" });
  });

  test("Marketing reads the brief at the file cabinets and pins drafts on the whiteboard", () => {
    const o = new Office([qa]);
    o.job(qa.id, "j1");
    o.start(qa.id, "r1", "j1");
    o.emit({ type: "agent.tool_call", payload: { call_id: "c1", tool: "read_brief", category: "read_docs", args: {} } }, { run_id: "r1", agent_id: qa.id });
    o.run(CATCH_UP_MS);
    expect(layout.places.find((p) => p.id === o.place(qa.id))?.zone).toBe("file_cabinets");
    expect(o.char(qa.id)?.bubble).toBe("book");
    o.emit({ type: "draft.created", payload: { draft_id: "d1", project_id: "p1", platform: "tiktok", kind: "caption" } }, { run_id: "r1", agent_id: qa.id });
    o.run(200);
    expect(o.char(qa.id)?.carrying).toBe(true);
    for (let t = 200; t < CATCH_UP_MS && o.char(qa.id)?.moving; t += 50) o.run(50);
    expect(layout.places.find((p) => p.id === o.place(qa.id))?.zone).toBe("whiteboard");
  });

  test("needs approval: hand up with a clickable alert, back to work when decided", () => {
    const o = new Office([qa]);
    o.job(qa.id, "j1");
    o.start(qa.id, "r1", "j1");
    o.tool(qa.id, "r1", "shell");
    o.run(CATCH_UP_MS);
    o.emit({ type: "agent.needs_approval", payload: { approval_id: "ap1", action: "run node -e", risk_level: "dangerous" } }, { run_id: "r1", agent_id: qa.id });
    expect(o.char(qa.id)).toMatchObject({ pose: "hand", bubble: "alert", needsApproval: true, seated: true });
    o.emit({ type: "approval.decided", payload: { approval_id: "ap1", decision: "approved", via: "web" } }, { run_id: "r1", agent_id: qa.id });
    expect(o.char(qa.id)).toMatchObject({ pose: "type", needsApproval: false });
  });

  test("run.finished: carries the file to the owner's desk, drops it, then goes to the pantry", () => {
    const o = new Office([qa]);
    o.job(qa.id, "j1");
    o.start(qa.id, "r1", "j1");
    o.run(CATCH_UP_MS);
    const trayBefore = o.world.trayCount();
    o.finish(qa.id, "r1", "j1");
    o.run(200);
    expect(o.char(qa.id)?.carrying).toBe(true);
    o.run(CATCH_UP_MS);
    expect(layout.places.find((p) => p.id === o.place(qa.id))?.zone).toBe("owner_desk");
    expect(o.char(qa.id)).toMatchObject({ carrying: false, bubble: "check" });
    expect(o.world.trayCount()).toBe(Math.min(3, trayBefore + 1));
    o.run(8000);
    expect(layout.places.find((p) => p.id === o.place(qa.id))?.zone).toBe("pantry");
    expect(o.world.screens().get(Number(o.world.deskOf(qa.id)!.split("-")[1]))).toBe("done");
  });

  test("run.failed: dizzy where it is, then the pantry", () => {
    const o = new Office([qa]);
    o.job(qa.id, "j1");
    o.start(qa.id, "r1", "j1");
    o.run(CATCH_UP_MS);
    o.emit(
      { type: "run.failed", payload: { run_id: "r1", job_id: "j1", error: "boom", tokens_in: 0, tokens_out: 0, cost_usd: 0, cost_unknown: false } },
      { run_id: "r1", agent_id: qa.id },
    );
    o.run(100);
    expect(o.char(qa.id)).toMatchObject({ effect: "dizzy", bubble: "fail", seated: true });
    o.run(10_000);
    expect(o.char(qa.id)?.effect).toBeNull();
    expect(layout.places.find((p) => p.id === o.place(qa.id))?.zone).toBe("pantry");
  });

  test("handoff: walks a document to the other agent's desk; a PR gets pinned on the notice board", () => {
    const o = new Office([qa, dev]);
    o.job(qa.id, "j1");
    o.start(qa.id, "r1", "j1");
    o.run(CATCH_UP_MS);
    o.emit({ type: "agent.handoff", payload: { from_agent: "qa-bot", to_agent: "dev-bot", new_job_id: "j2", reason: "fix" } }, { run_id: "r1", agent_id: qa.id });
    o.run(200);
    expect(o.char(qa.id)?.carrying).toBe(true);
    const visit = `visit-${o.world.deskOf(dev.id)}`;
    for (let t = 200; t < CATCH_UP_MS && !(o.place(qa.id) === visit && !o.char(qa.id)?.moving); t += 50) o.run(50);
    expect(o.place(qa.id)).toBe(visit);
    expect(o.char(qa.id)).toMatchObject({ moving: false, carrying: false, bubble: "chat" });
    o.run(3000);
    expect(o.place(qa.id)).toBe(o.world.deskOf(qa.id)); // back to work
    o.finish(qa.id, "r1", "j1");

    o.job(dev.id, "j2", "j1");
    o.start(dev.id, "r2", "j2");
    o.run(CATCH_UP_MS);
    o.emit({ type: "artifact.created", payload: { kind: "pr", title: "#1", url: "http://x" } }, { run_id: "r2", agent_id: dev.id });
    o.run(CATCH_UP_MS);
    expect(layout.places.find((p) => p.id === o.place(dev.id))?.zone).toBe("notice_board");
    expect(o.world.notesPinned()).toBe(1);
  });

  test("a handoff chain with both agents busy for a while meets in the meeting room", () => {
    const o = new Office([qa, dev]);
    o.job(qa.id, "j1");
    o.start(qa.id, "r1", "j1");
    o.job(dev.id, "j2", "j1");
    o.start(dev.id, "r2", "j2");
    o.run(1000);
    expect(o.place(qa.id)).toBe(o.world.deskOf(qa.id)); // debounced: not for a blip
    o.run(3000 + CATCH_UP_MS);
    for (const id of [qa.id, dev.id]) expect(layout.places.find((p) => p.id === o.place(id))?.zone).toBe("meeting_room");
  });

  test("budget exceeded or disabled: walks out and disappears; comes back when enabled", () => {
    const o = new Office([qa, dev]);
    o.emit({ type: "budget.exceeded", payload: { agent_id: qa.id, used: 10, budget: 5 } });
    o.run(CATCH_UP_MS + 1000);
    expect(o.char(qa.id)).toBeUndefined();
    o.agents = [qa, { ...dev, enabled: false }];
    o.world.sync(o.state, o.agents);
    o.run(CATCH_UP_MS + 1000);
    expect(o.char(dev.id)).toBeUndefined();
    o.agents = [qa, dev];
    o.world.sync(o.state, o.agents);
    o.run(100);
    expect(o.char(dev.id)?.alpha).toBeGreaterThan(0);
  });

  test("runner offline: lamp red, rack red, desk screens dark", () => {
    const o = new Office([qa]);
    o.job(qa.id, "j1");
    o.start(qa.id, "r1", "j1");
    o.tool(qa.id, "r1", "code");
    expect(o.world.lamp()).toBe("ok");
    o.emit({ type: "runner.offline", payload: { runner_id: "rn1", name: "main-pc" } });
    expect(o.world.lamp()).toBe("bad");
    expect(o.world.racks()).toEqual(["error"]);
    expect(o.world.screens().get(Number(o.world.deskOf(qa.id)!.split("-")[1]))).toBe("off");
  });

  test("many idle agents get distinct places (≤3 per idle spot, rest at desks); extra agents beyond desk count spill to meeting room", () => {
    const deskCount = layout.places.filter((p) => p.kind === "desk").length;
    const team = Array.from({ length: deskCount + 1 }, (_, i) => agent(`a${String(i).padStart(2, "0")}`, `bot-${i}`));
    const o = new Office(team);
    o.run(CATCH_UP_MS);
    const spots = team.map((a) => o.place(a.id));
    expect(new Set(spots).size).toBe(team.length);
    const zones = spots.map((s) => layout.places.find((p) => p.id === s)?.zone);
    expect(zones.filter((z) => z === "pantry").length).toBeLessThanOrEqual(3);
    expect(zones.filter((z) => z === "library").length).toBeLessThanOrEqual(3);
    for (const z of zones) expect(["pantry", "library", "desks", "meeting_room"]).toContain(z);
    // more agents than desks: the last has no desk and works in the meeting room
    expect(o.world.deskOf(`a${String(deskCount).padStart(2, "0")}`)).toBeNull();
  });

  test("desk_x/desk_y pick the nearest desk", () => {
    const desks = layout.places.filter((p) => p.kind === "desk");
    const last = desks[desks.length - 1]!;
    const map = assignDesks([agent("a", "a"), agent("b", "b", "default", { desk_x: last.tx, desk_y: last.ty })], layout);
    expect(map.get("b")).toBe(last.id);
    expect(map.get("a")).toBe(desks[0]!.id);
  });
});

describe("catch-up", () => {
  test("after any burst of events, every character reaches its latest plan's first step within 2 s", () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const team = [qa, dev, agent("a_3", "ops-bot", "guard")];
    for (let round = 0; round < 25; round++) {
      const o = new Office(team);
      const runs: Record<string, string | null> = {};
      let n = 0;
      // a burst: 5-30 events, 0-60 ms apart
      const burst = 5 + Math.floor(rnd() * 25);
      for (let i = 0; i < burst; i++) {
        const a = team[Math.floor(rnd() * team.length)]!;
        const r = runs[a.id];
        const pick = rnd();
        if (!r) {
          const j = `j${round}-${n}`;
          const run = `r${round}-${n++}`;
          o.job(a.id, j);
          o.start(a.id, run, j);
          runs[a.id] = run;
        } else if (pick < 0.3) {
          o.tool(a.id, r, (["code", "browser", "search", "read_docs", "meeting", "git"] as const)[Math.floor(rnd() * 6)]!);
        } else if (pick < 0.45) {
          o.emit({ type: "agent.thinking", payload: { summary: "hmm" } }, { run_id: r, agent_id: a.id });
        } else if (pick < 0.6) {
          o.emit({ type: "agent.handoff", payload: { from_agent: a.slug, to_agent: team[(team.indexOf(a) + 1) % team.length]!.slug, new_job_id: "x", reason: "r" } }, { run_id: r, agent_id: a.id });
        } else if (pick < 0.7) {
          o.emit({ type: "artifact.created", payload: { kind: "pr", title: "#1" } }, { run_id: r, agent_id: a.id });
        } else if (pick < 0.85) {
          o.finish(a.id, r, o.state.runs[r]!.job_id);
          runs[a.id] = null;
        } else {
          o.emit(
            { type: "run.failed", payload: { run_id: r, job_id: o.state.runs[r]!.job_id, error: "x", tokens_in: 0, tokens_out: 0, cost_usd: 0, cost_unknown: false } },
            { run_id: r, agent_id: a.id },
          );
          runs[a.id] = null;
        }
        o.run(Math.floor(rnd() * 60), 10);
      }
      o.run(CATCH_UP_MS, 20);
      for (const a of team) {
        const d = o.world.debug(a.id);
        if (!d) continue;
        expect(d.firstArrivedAt).not.toBeNull();
        expect(d.firstArrivedAt! - d.planAt).toBeLessThanOrEqual(CATCH_UP_MS);
      }
    }
  });
});

describe("reactions table", () => {
  test("covers every event type", () => {
    expect(Object.keys(REACTIONS).sort()).toEqual([...EVENT_TYPES].sort());
  });

  test("every listed reaction changes what the office shows", () => {
    const look = (o: Office) =>
      JSON.stringify({
        c: o.world.characters().map((c) => [c.id, Math.round(c.x), Math.round(c.y), c.pose, c.bubble, c.seated, c.carrying, c.effect]),
        s: [...o.world.screens()],
        r: o.world.racks(),
        l: o.world.lamp(),
        t: o.world.trayCount(),
        n: o.world.notesPinned(),
      });
    /** Build a state, settle, fire one event, check the picture changed within the catch-up window. */
    const check = (type: string, setup: (o: Office) => void, fire: (o: Office) => void) => {
      const o = new Office([qa, dev]);
      setup(o);
      o.run(12_000);
      const before = look(o);
      fire(o);
      o.run(CATCH_UP_MS);
      expect([type, look(o) !== before]).toEqual([type, true]);
    };
    const working = (o: Office) => {
      o.job(qa.id, "j1");
      o.start(qa.id, "r1", "j1");
    };
    const meta = { run_id: "r1", agent_id: qa.id };
    const cases: Record<string, [(o: Office) => void, (o: Office) => void]> = {
      "runner.online": [(o) => o.emit({ type: "runner.offline", payload: { runner_id: "rn1", name: "main-pc" } }), (o) => o.emit({ type: "runner.online", payload: { runner_id: "rn1", name: "main-pc" } })],
      "runner.offline": [working, (o) => o.emit({ type: "runner.offline", payload: { runner_id: "rn1", name: "main-pc" } })],
      "system.paused": [() => {}, (o) => o.emit({ type: "system.paused", payload: { paused: true } })],
      "job.created": [() => {}, (o) => o.job(qa.id, "j1")],
      "job.queued": [
        (o) => {
          o.job(qa.id, "j1");
          o.emit({ type: "job.cancelled", payload: { job_id: "j1" } });
        },
        (o) => o.emit({ type: "job.queued", payload: { job_id: "j1" } }),
      ],
      "job.cancelled": [(o) => o.job(qa.id, "j1"), (o) => o.emit({ type: "job.cancelled", payload: { job_id: "j1" } })],
      "run.started": [(o) => o.job(qa.id, "j1"), (o) => o.start(qa.id, "r1", "j1")],
      "run.finished": [working, (o) => o.finish(qa.id, "r1", "j1")],
      "run.failed": [
        working,
        (o) => o.emit({ type: "run.failed", payload: { run_id: "r1", job_id: "j1", error: "x", tokens_in: 0, tokens_out: 0, cost_usd: 0, cost_unknown: false } }, meta),
      ],
      "agent.thinking": [working, (o) => o.emit({ type: "agent.thinking", payload: { summary: "hmm" } }, meta)],
      "agent.message": [
        (o) => {
          working(o);
          o.emit({ type: "agent.thinking", payload: { summary: "hmm" } }, meta);
        },
        (o) => o.emit({ type: "agent.message", payload: { message_id: "m", text: "hi", final: false } }, meta),
      ],
      "agent.tool_call": [working, (o) => o.tool(qa.id, "r1", "code")],
      "agent.needs_approval": [working, (o) => o.emit({ type: "agent.needs_approval", payload: { approval_id: "ap", action: "x", risk_level: "review" } }, meta)],
      "approval.decided": [
        (o) => {
          working(o);
          o.emit({ type: "agent.needs_approval", payload: { approval_id: "ap", action: "x", risk_level: "review" } }, meta);
        },
        (o) => o.emit({ type: "approval.decided", payload: { approval_id: "ap", decision: "rejected", via: "web" } }, meta),
      ],
      "agent.handoff": [working, (o) => o.emit({ type: "agent.handoff", payload: { from_agent: "qa-bot", to_agent: "dev-bot", new_job_id: "j2", reason: "r" } }, meta)],
      "artifact.created": [working, (o) => o.emit({ type: "artifact.created", payload: { kind: "pr", title: "#1" } }, meta)],
      "feature.released": [working, (o) => o.emit({ type: "feature.released", payload: { project_id: "p1", feature_log_id: "f1" } }, meta)],
      "draft.created": [working, (o) => o.emit({ type: "draft.created", payload: { draft_id: "d1", project_id: "p1", platform: "instagram", kind: "caption" } }, meta)],
      "draft.decided": [() => {}, (o) => o.emit({ type: "draft.decided", payload: { draft_id: "d1", status: "approved" } }, { agent_id: qa.id })],
      "skill.proposed": [working, (o) => o.emit({ type: "skill.proposed", payload: { proposal_id: "sp1", name: "x", action: "create" } }, meta)],
      "budget.exceeded": [() => {}, (o) => o.emit({ type: "budget.exceeded", payload: { agent_id: qa.id, used: 2, budget: 1 } })],
      "agent.idle": [working, (o) => o.emit({ type: "agent.idle", payload: { agent_id: qa.id } })],
    };
    for (const [type, reaction] of Object.entries(REACTIONS)) {
      if (reaction === null) continue;
      const c = cases[type];
      expect([type, !!c]).toEqual([type, true]);
      check(type, c![0], c![1]);
    }
  });
});

describe("playing with the agents", () => {
  const settle = () => {
    const o = new Office([qa, dev]);
    o.run(12_000);
    return o;
  };

  test("a poke makes the agent hop with an emote, then it goes back; too many pokes make it angry", () => {
    const o = settle();
    const before = o.char(qa.id)!;
    expect(o.world.poke(qa.id)).toBe(true);
    o.run(100);
    expect(o.char(qa.id)).toMatchObject({ effect: "jump", bubble: "exclaim" });
    expect(o.world.poke(qa.id)).toBe(false); // cooldown
    o.run(2000);
    expect(o.char(qa.id)).toMatchObject({ effect: null, x: before.x, y: before.y });
    for (let i = 0; i < 3; i++) {
      o.world.poke(qa.id);
      o.run(400);
    }
    expect(o.char(qa.id)!.bubble).toBe("angry");
  });

  test("a real event wins over a poke (catch-up rule)", () => {
    const o = settle();
    o.world.poke(qa.id);
    o.run(100);
    o.job(qa.id, "j1");
    o.start(qa.id, "r1", "j1");
    o.run(CATCH_UP_MS);
    expect(o.char(qa.id)!.effect).toBeNull();
    expect(o.place(qa.id)).toMatch(/^desk-/);
  });

  test("carry and drop: the agent follows the pointer, is left alone by events, and acts on where it lands", () => {
    const o = settle();
    expect(o.world.grab(qa.id)).toBe(true);
    o.world.holdAt(qa.id, 100, 100);
    o.job(qa.id, "j1"); // an event while held does not move it
    o.run(500);
    expect(o.char(qa.id)).toMatchObject({ held: true, x: 100, y: 100 });
    const meet = layout.zones.meeting_room!;
    expect(o.world.drop(qa.id, meet.x + meet.w / 2, meet.y + meet.h / 2)).toBeNull();
    o.run(CATCH_UP_MS);
    expect(o.place(qa.id)).toMatch(/^meeting-/);
    expect(o.char(qa.id)!.bubble).toBe("chat");
    // whiteboard and the owner's desk ask the app to open a page
    o.world.grab(qa.id);
    const wb = layout.zones.whiteboard!;
    expect(o.world.drop(qa.id, wb.x + wb.w / 2, wb.y + wb.h / 2)).toEqual({ open: "drafts" });
    o.world.grab(dev.id);
    const desk = layout.zones.owner_desk!;
    expect(o.world.drop(dev.id, desk.x + desk.w / 2, desk.y + desk.h / 2)).toEqual({ open: "chat", agent: dev.id });
  });

  test("dropping one agent on another makes them chat", () => {
    const o = settle();
    const other = o.char(dev.id)!;
    o.world.grab(qa.id);
    o.world.drop(qa.id, other.x, other.y);
    o.run(CATCH_UP_MS);
    expect(o.char(qa.id)!.bubble).toBe("chat");
    expect(o.char(dev.id)!.bubble).toBe("chat");
  });

  test("your own character walks where you tap, and the agent next to you turns to you", () => {
    const o = settle();
    o.world.setMe("Hazman");
    const me = o.char("me")!;
    expect(me).toMatchObject({ isMe: true, look: "boss", name: "Hazman" });
    const target = o.char(qa.id)!;
    o.world.meWalkTo(target.x + 16, target.y);
    o.run(15_000);
    expect(o.world.nearMe()).toBe(qa.id);
    expect(o.char(qa.id)!.facing).toBe("right");
    o.world.meStep("right");
    o.run(2000);
    expect(o.char("me")!.x).toBeGreaterThan(target.x + 16);
  });

  test("Task 030: saySpeech displays speech bubble and expires after duration", () => {
    const o = new Office([qa, dev]);
    o.run(100);
    expect(o.char(qa.id)!.speechText).toBeNull();

    o.world.saySpeech(qa.id, "Hello! I am ready to help.", 6000);
    expect(o.char(qa.id)!.speechText).toBe("Hello! I am ready to help.");

    // Still active at 3000ms
    o.run(3000);
    expect(o.char(qa.id)!.speechText).toBe("Hello! I am ready to help.");

    // Expired at 6000ms
    o.run(3100);
    expect(o.char(qa.id)!.speechText).toBeNull();
  });

  test("Task 030: finished chat job run automatically triggers speech bubble on agent", () => {
    const o = new Office([qa, dev]);
    o.run(100);

    // Create chat job
    o.emit({
      type: "job.created",
      payload: {
        job_id: "job_chat_1",
        agent_id: qa.id,
        project_id: null,
        type: "chat",
        title: "Quick Chat",
        trigger: "manual",
        parent_job_id: null,
      },
    });

    // Start run
    o.emit(
      {
        type: "run.started",
        payload: { run_id: "run_chat_1", job_id: "job_chat_1", agent_id: qa.id, runner_id: "rn1" },
      },
      { run_id: "run_chat_1", agent_id: qa.id },
    );

    // Agent message streamed
    o.emit(
      {
        type: "agent.message",
        payload: { text: "Semua sistem berjalan lancar bos!" },
      },
      { run_id: "run_chat_1", agent_id: qa.id },
    );

    // Run finished
    o.emit(
      {
        type: "run.finished",
        payload: {
          run_id: "run_chat_1",
          job_id: "job_chat_1",
          status: "done",
          tokens_in: 50,
          tokens_out: 25,
          cost_usd: 0.0001,
          cost_unknown: false,
        },
      },
      { run_id: "run_chat_1", agent_id: qa.id },
    );

    // Speech bubble triggered on agent!
    expect(o.char(qa.id)!.speechText).toBe("Semua sistem berjalan lancar bos!");

    // Expires after 6s
    o.run(6100);
    expect(o.char(qa.id)!.speechText).toBeNull();
  });

  test("Task 070 #1: partial first state then full state with older chat runs produces 0 bubbles", () => {
    const t0 = Date.parse("2026-12-04T04:00:00Z");
    const w = new OfficeWorld(layout, undefined, () => t0);
    // First sync: empty/partial state with agents but no runs yet
    const s1 = initialState();
    w.sync(s1, [qa, dev]);

    // Second sync: full state arrives with old chat runs that ended 2 minutes before world creation
    const s2 = initialState();
    s2.jobs.j_old = {
      id: "j_old",
      agent_id: qa.id,
      project_id: null,
      title: "old chat",
      type: "chat",
      trigger: "manual",
      parent_job_id: null,
      status: "done",
      created_at: "2026-12-04T03:57:00Z",
      run_ids: ["r_old"],
    };
    s2.runs.r_old = {
      id: "r_old",
      job_id: "j_old",
      agent_id: qa.id,
      runner_id: "rn1",
      status: "done",
      started_at: "2026-12-04T03:57:01Z",
      ended_at: "2026-12-04T03:58:00Z",
      output: "Old reply that must not pop up on load",
      error: null,
      tokens_in: 10,
      tokens_out: 10,
      cost_usd: 0,
      cost_unknown: false,
    };
    w.sync(s2, [qa, dev]);
    expect(w.characters().filter((c) => c.speechText || c.speechChip)).toHaveLength(0);
  });

  test("Task 070 #2: bubble limit (max 3), 1.5-tile collision rule, 80-char word clip, 1 per agent, tap chip reveals for 6 s", () => {
    const clipped = clipSpeech80("Satu dua tiga empat lima enam tujuh lapan sembilan sepuluh sebelas dua belas tiga belas empat belas", 80);
    expect(clipped.length).toBeLessThanOrEqual(80);
    expect(clipped.endsWith("…")).toBe(true);

    // 5 bubbles far apart -> only 3 newest visible, 2 demoted to chips
    const res = resolveSpeechBubbles(
      [
        { id: "a1", x: 10, y: 10, text: "m1", seq: 1 },
        { id: "a2", x: 100, y: 10, text: "m2", seq: 2 },
        { id: "a3", x: 200, y: 10, text: "m3", seq: 3 },
        { id: "a4", x: 300, y: 10, text: "m4", seq: 4 },
        { id: "a5", x: 400, y: 10, text: "m5", seq: 5 },
      ],
      3,
      24,
    );
    expect([...res.visible.keys()].sort()).toEqual(["a3", "a4", "a5"]);
    expect([...res.chips].sort()).toEqual(["a1", "a2"]);

    // Collision: a2 is within 1.5 tiles (< 24 px) of newer a3 -> older a2 becomes a chip
    const col = resolveSpeechBubbles(
      [
        { id: "a1", x: 100, y: 100, text: "m1", seq: 1 },
        { id: "a2", x: 200, y: 100, text: "m2", seq: 2 },
        { id: "a3", x: 210, y: 105, text: "m3", seq: 3 },
      ],
      3,
      24,
    );
    expect([...col.visible.keys()].sort()).toEqual(["a1", "a3"]);
    expect([...col.chips]).toEqual(["a2"]);

    // World: at most 1 reply per agent, and revealSpeech promotes a chip to visible for 6 s
    const team = [1, 2, 3, 4].map((n) => agent(`agt_${n}`, `bot-${n}`));
    const o = new Office(team);
    o.world.saySpeech("agt_1", "first");
    o.world.saySpeech("agt_1", "replaced"); // replaces previous reply for agt_1
    o.world.saySpeech("agt_2", "reply 2");
    o.world.saySpeech("agt_3", "reply 3");
    o.world.saySpeech("agt_4", "reply 4");
    expect(o.char("agt_1")!.speechText).toBeNull();
    expect(o.char("agt_1")!.speechChip).toBe(true);
    expect(o.world.revealSpeech("agt_1", 6000)).toBe(true);
    expect(o.char("agt_1")!.speechText).toBe("replaced");
    expect(o.char("agt_1")!.speechChip).toBe(false);
  });

  test("Task 070 #4: 19 agents get unique stable home desks; max 3 at pantry and max 3 at library, rest at desks", () => {
    const team = Array.from({ length: 19 }, (_, i) => agent(`agt_${String(i + 1).padStart(2, "0")}`, `agent-${i + 1}`));
    // Shuffled input order still produces the exact same stable desk map
    const mapA = assignDesks(team, layout);
    const mapB = assignDesks([...team].reverse(), layout);
    expect(mapA.size).toBe(19);
    expect(new Set(mapA.values()).size).toBe(19);
    for (const a of team) expect(mapA.get(a.id)).toBe(mapB.get(a.id));

    const o = new Office(team);
    let pantryCount = 0;
    let libraryCount = 0;
    let deskCount = 0;
    for (const a of team) {
      const placeId = o.place(a.id);
      const zone = layout.places.find((p) => p.id === placeId)?.zone;
      if (zone === "pantry") pantryCount++;
      else if (zone === "library") libraryCount++;
      else if (zone === "desks") deskCount++;
    }
    expect(pantryCount).toBeLessThanOrEqual(3);
    expect(libraryCount).toBeLessThanOrEqual(3);
    expect(deskCount).toBe(13);
  });

  test("Task 070 #6: klTimeOfDayTint maps KL morning, day, evening, night", () => {
    expect(klTimeOfDayTint(Date.parse("2026-12-04T08:00:00+08:00")).period).toBe("morning");
    expect(klTimeOfDayTint(Date.parse("2026-12-04T13:30:00+08:00")).period).toBe("day");
    expect(klTimeOfDayTint(Date.parse("2026-12-04T18:15:00+08:00")).period).toBe("evening");
    expect(klTimeOfDayTint(Date.parse("2026-12-04T22:00:00+08:00")).period).toBe("night");
    expect(klTimeOfDayTint(Date.parse("2026-12-04T03:00:00+08:00")).period).toBe("night");
  });

  test("Task 070 review fixes: chip lasts 60 s, idle rotates from tick(), brain decides showName & screenGlows", () => {
    const team: AgentInfo[] = Array.from({ length: 8 }, (_, i) => ({
      id: `agt_r${String(i + 1).padStart(2, "0")}`,
      slug: `r${i + 1}`,
      name: `R${i + 1}`,
      sprite: `person-${(i % 6) + 1}`,
      enabled: true,
      runner_id: "r1",
      desk_x: 0,
      desk_y: 0,
    }));
    const o = new Office(team);
    // 4 agents speak -> 3 visible, 1 demoted to chip
    o.world.saySpeech(team[0]!.id, "First message", 6000);
    o.world.saySpeech(team[1]!.id, "Second message", 6000);
    o.world.saySpeech(team[2]!.id, "Third message", 6000);
    o.world.saySpeech(team[3]!.id, "Fourth message", 6000);
    const snap0 = o.world.characters();
    const chipId = snap0.find((c) => c.speechChip)?.id;
    expect(chipId).toBeTruthy();

    // After 7 s: visible bubbles expire, but demoted chip stays alive (60 s TTL)!
    o.run(7_000);
    const snap7 = o.world.characters();
    expect(snap7.find((c) => c.id === chipId)?.speechChip || snap7.find((c) => c.id === chipId)?.speechText).toBeTruthy();

    // After 61 s total: chip expires too
    o.run(55_000);
    const snap62 = o.world.characters();
    expect(snap62.find((c) => c.id === chipId)?.speechChip).toBe(false);
    expect(snap62.find((c) => c.id === chipId)?.speechText).toBeNull();

    // Brain decides showName + screenGlows
    o.emit({ type: "runner.online", payload: { runner_id: "r1", name: "PC" } });
    o.job(team[0]!.id, "j_work");
    o.emit({ type: "run.started", payload: { run_id: "r_work", job_id: "j_work", agent_id: team[0]!.id, runner_id: "r1" } }, { agent_id: team[0]!.id, run_id: "r_work" });
    o.emit({ type: "agent.tool_call", payload: { call_id: "c1", tool: "shell", category: "code", args: {} } }, { agent_id: team[0]!.id, run_id: "r_work" });
    o.job(team[1]!.id, "j_apr");
    o.emit({ type: "run.started", payload: { run_id: "r_apr", job_id: "j_apr", agent_id: team[1]!.id, runner_id: "r1" } }, { agent_id: team[1]!.id, run_id: "r_apr" });
    o.emit({ type: "agent.needs_approval", payload: { approval_id: "a1", action: "deploy", risk_level: "dangerous" } }, { agent_id: team[1]!.id, run_id: "r_apr" });
    o.run(CATCH_UP_MS);
    const chars = o.world.characters({ selected: null, hover: null, zoomSteps: 0 });
    expect(chars.find((c) => c.id === team[0]!.id)?.showName).toBe(true);
    expect(chars.find((c) => c.id === team[1]!.id)?.showName).toBe(true);
    expect(chars.find((c) => c.id === team[2]!.id)?.showName).toBe(false);
    expect(o.world.characters({ zoomSteps: 2 }).find((c) => c.id === team[2]!.id)?.showName).toBe(true);

    const glows = o.world.screenGlows();
    const d0 = Number(o.world.deskOf(team[0]!.id)!.replace(/^desk-/, ""));
    const d1 = Number(o.world.deskOf(team[1]!.id)!.replace(/^desk-/, ""));
    const d2 = Number(o.world.deskOf(team[2]!.id)!.replace(/^desk-/, ""));
    expect(glows.get(d0)).toBe("working");
    expect(glows.get(d1)).toBe("alert");
    expect(glows.get(d2)).toBe("off");

    // Task 072 #1: 💬 chip overlapping a visible bubble's drawn position shifts sideways by ±1 tile
    const overlap = resolveSpeechBubbles(
      [
        { id: "v1", x: 100, y: 100, text: "Visible", seq: 2 },
        { id: "c1", x: 108, y: 104, text: "Demoted chip", seq: 1 },
      ],
      3,
      24,
    );
    expect(overlap.visible.has("v1")).toBe(true);
    expect(overlap.chips.has("c1")).toBe(true);
    expect(Math.abs(overlap.chipOffsets.get("c1") ?? 0)).toBe(1);
  });
});
