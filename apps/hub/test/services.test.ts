import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SignJWT, exportJWK, generateKeyPair, type CryptoKey } from "jose";
import { freshFetch } from "@agent-office/shared";
import { createTestEnv, waitFor, type TestEnv } from "./helpers.ts";

const TEAM = "myofis.cloudflareaccess.com";
const AUD = "aud-services-test";
const OWNER = "owner@example.com";
const MEMBER = "ali@example.com";

let key: CryptoKey;
let jwks: ReturnType<typeof Bun.serve>;
let env: TestEnv;
const temps: string[] = [];
const prevPm2Bin = process.env.PM2_BIN;
const prevJlistTimeout = process.env.PM2_JLIST_TIMEOUT_MS;
const prevActionTimeout = process.env.PM2_ACTION_TIMEOUT_MS;
const prevSecretsKey = process.env.SECRETS_KEY;

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  key = pair.privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  jwks = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => Response.json({ keys: [jwk] }) });
});

afterAll(() => {
  jwks?.stop(true);
  if (prevPm2Bin === undefined) delete process.env.PM2_BIN;
  else process.env.PM2_BIN = prevPm2Bin;
  if (prevJlistTimeout === undefined) delete process.env.PM2_JLIST_TIMEOUT_MS;
  else process.env.PM2_JLIST_TIMEOUT_MS = prevJlistTimeout;
  if (prevActionTimeout === undefined) delete process.env.PM2_ACTION_TIMEOUT_MS;
  else process.env.PM2_ACTION_TIMEOUT_MS = prevActionTimeout;
  if (prevSecretsKey === undefined) delete process.env.SECRETS_KEY;
  else process.env.SECRETS_KEY = prevSecretsKey;
});

afterEach(async () => {
  await env?.close();
  delete process.env.PM2_JLIST_TIMEOUT_MS;
  delete process.env.PM2_ACTION_TIMEOUT_MS;
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});

const jwt = (email: string) =>
  new SignJWT({ email })
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setIssuer(`https://${TEAM}`)
    .setAudience(AUD)
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(key);

async function as(email: string) {
  const token = await jwt(email);
  return async <T = any>(path: string, init: { method?: string; body?: unknown } = {}): Promise<{ status: number; body: T }> => {
    const res = await freshFetch(`${env.hub.url}${path}`, {
      method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
      headers: { "cf-access-jwt-assertion": token, "content-type": "application/json", origin: env.hub.url },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      timeoutMs: 30_000,
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
}

/** Create a fake `pm2` binary (.cmd on Windows, .sh on Unix) that records argv & env and returns a fixture jlist. */
function makeFakePm2(
  fixturePath: string,
  argvLogPath: string,
  opts: { envLogPath?: string; sleepMs?: number } = {},
): string {
  const dir = mkdtempSync(join(tmpdir(), "myofis-fakepm2-"));
  temps.push(dir);
  const scriptPath = join(dir, "fake-pm2.mjs");
  const sleepCode = opts.sleepMs ? `await new Promise((r) => setTimeout(r, ${opts.sleepMs}));\n` : "";
  const envCode = opts.envLogPath
    ? `appendFileSync(${JSON.stringify(opts.envLogPath)}, JSON.stringify(Object.keys(process.env)) + "\\n");\n`
    : "";
  writeFileSync(
    scriptPath,
    `import { appendFileSync, readFileSync } from "node:fs";
${envCode}${sleepCode}const args = process.argv.slice(2);
if (args[0] === "jlist") {
  process.stdout.write(readFileSync(${JSON.stringify(fixturePath)}, "utf8"));
} else {
  appendFileSync(${JSON.stringify(argvLogPath)}, JSON.stringify(args) + "\\n");
}
`,
  );
  if (process.platform === "win32") {
    const cmd = join(dir, "pm2.cmd");
    writeFileSync(cmd, `@echo off\r\nbun "${scriptPath}" %*\r\n`);
    return cmd;
  }
  const sh = join(dir, "pm2.sh");
  writeFileSync(sh, `#!/bin/sh\nbun "${scriptPath}" "$@"\n`, { mode: 0o755 });
  return sh;
}

describe("Task 064: PM2 Services API & Telegram confirm signature", () => {
  test("member gets 403; owner lists, enforces allow-list, scrubbed env, argv-only, stop hub refused, redacted logs, Telegram sig <= 64B", async () => {
    const dir = mkdtempSync(join(tmpdir(), "myofis-svc-"));
    temps.push(dir);
    const outLog = join(dir, "9router-out.log");
    const secretLine = "Authorization: Bearer sk-ant-api03-SUPERSECRET1234567890ABCDEF";
    writeFileSync(outLog, Array.from({ length: 600 }, (_, i) => `L${i} ${secretLine}`).join("\n"));

    const fixturePath = join(dir, "jlist.json");
    const argvLogPath = join(dir, "argv.log");
    const envLogPath = join(dir, "env.log");
    writeFileSync(
      fixturePath,
      JSON.stringify([
        {
          name: "9router",
          pm_id: 0,
          monit: { cpu: 2.1, memory: 90_000_000 },
          pm2_env: {
            status: "online",
            restart_time: 1,
            pm_uptime: Date.now() - 60_000,
            pm_cwd: "C:\\apps\\9router",
            pm_out_log_path: outLog,
            pm_err_log_path: outLog,
            env: { SECRET_ENV: "NEVER_LEAK_THIS_ENV" },
          },
        },
        {
          name: "myofis-hub",
          pm_id: 1,
          monit: { cpu: 1.0, memory: 120_000_000 },
          pm2_env: { status: "online", restart_time: 0, pm_uptime: Date.now() - 60_000, pm_cwd: "C:\\MyOfis" },
        },
      ]),
    );
    process.env.SECRETS_KEY = "SHOULD_NEVER_REACH_PM2_CHILD_ENV";
    process.env.PM2_BIN = makeFakePm2(fixturePath, argvLogPath, { envLogPath });

    env = await createTestEnv(
      {},
      { authMode: "cf-access", cfAccess: { teamDomain: TEAM, aud: AUD, ownerEmail: OWNER, certsUrl: `http://127.0.0.1:${jwks.port}/certs` } },
    );

    const owner = await as(OWNER);
    await owner("/api/members", { body: { email: MEMBER, name: "Ali" } });
    const member = await as(MEMBER);

    // Member is 403
    expect((await member("/api/services")).status).toBe(403);
    expect((await member("/api/services/9router/restart", { method: "POST" })).status).toBe(403);

    // Owner lists services; pm2_env.env is stripped; SECRETS_KEY absent from child env
    const listed = await owner<{ services: { name: string }[]; config: { allow: string[] } }>("/api/services");
    expect(listed.status).toBe(200);
    expect(listed.body.services).toHaveLength(2);
    expect(JSON.stringify(listed.body)).not.toContain("NEVER_LEAK_THIS_ENV");
    expect(listed.body.config.allow).toEqual([]);
    const childEnvKeys = readFileSync(envLogPath, "utf8").trim().split("\n").flatMap((l) => JSON.parse(l) as string[]);
    expect(childEnvKeys.map((k) => k.toUpperCase())).not.toContain("SECRETS_KEY");
    expect(childEnvKeys.map((k) => k.toUpperCase())).not.toContain("LOCAL_AUTH_TOKEN");

    // Default read-only -> 403
    expect((await owner("/api/services/9router/restart", { method: "POST" })).status).toBe(403);

    // Refused names -> 400
    for (const bad of ["all", "0", "a%20b", "x;calc"]) {
      expect((await owner(`/api/services/${bad}/restart`, { method: "POST" })).status).toBe(400);
    }
    // Refused action -> 400
    expect((await owner("/api/services/9router/delete", { method: "POST" })).status).toBe(400);

    // Allow 9router + myofis-hub; stop myofis-hub is still refused (400)
    const saved = await owner("/api/services/config", {
      method: "PUT",
      body: { allow: ["9router", "myofis-hub"], urls: { "9router": "http://127.0.0.1:20128" }, labels: { "9router": "9Router AI" } },
    });
    expect(saved.status).toBe(200);
    expect((await owner("/api/services/myofis-hub/stop", { method: "POST" })).status).toBe(400);

    // Restart 9router -> fake pm2 receives exact argv ["restart", "9router"]
    const restarted = await owner<{ ok: boolean }>("/api/services/9router/restart", { method: "POST" });
    expect(restarted.status).toBe(200);
    expect(restarted.body.ok).toBe(true);
    const argvCalls = readFileSync(argvLogPath, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(argvCalls).toEqual([["restart", "9router"]]);

    // Logs are capped <= 500 and redacted
    const logs = await owner<{ lines: string[] }>("/api/services/9router/logs?stream=out&lines=999");
    expect(logs.status).toBe(200);
    expect(logs.body.lines).toHaveLength(500);
    expect(logs.body.lines.join("\n")).not.toContain("sk-ant-api03-SUPERSECRET1234567890ABCDEF");
    expect(logs.body.lines[0]).toContain("[REDACTED]");

    // Telegram confirm-button HMAC signature check + 64-byte cap
    const max40 = "a".repeat(40);
    const cb40 = env.hub.telegram.serviceCallbackData(max40, "restart");
    expect(Buffer.byteLength(cb40, "utf8")).toBeLessThanOrEqual(64);
    expect(env.hub.telegram.parseCallback(cb40)).toEqual({ kind: "service", name: max40, action: "restart" });
    expect(() => env.hub.telegram.serviceCallbackData("a".repeat(41), "restart")).toThrow(/40 chars/);
    const cb = env.hub.telegram.serviceCallbackData("9router", "restart");
    expect(env.hub.telegram.parseCallback(cb.slice(0, -1) + (cb.endsWith("a") ? "b" : "a"))).toBeNull();
  });

  test("hung fake pm2 times out and returns HTTP 504 'PM2 not responding'", async () => {
    const dir = mkdtempSync(join(tmpdir(), "myofis-svc-hang-"));
    temps.push(dir);
    const fixturePath = join(dir, "jlist.json");
    const argvLogPath = join(dir, "argv.log");
    writeFileSync(fixturePath, "[]");
    process.env.PM2_BIN = makeFakePm2(fixturePath, argvLogPath, { sleepMs: 5_000 });
    process.env.PM2_JLIST_TIMEOUT_MS = "300";

    env = await createTestEnv();
    const res = await env.api<{ error: string }>("/api/services");
    expect(res.status).toBe(504);
    expect(res.body.error).toContain("PM2 not responding");
  });

  test("Telegram self-restart confirms offset before detaching and ignores duplicate callback replay", async () => {
    const dir = mkdtempSync(join(tmpdir(), "myofis-svc-tg-"));
    temps.push(dir);
    const fixturePath = join(dir, "jlist.json");
    const argvLogPath = join(dir, "argv.log");
    writeFileSync(
      fixturePath,
      JSON.stringify([
        {
          name: "myofis-hub",
          pm_id: 1,
          monit: { cpu: 1, memory: 100_000_000 },
          pm2_env: { status: "online", restart_time: 0, pm_uptime: Date.now() - 10_000, pm_cwd: "C:\\MyOfis" },
        },
      ]),
    );
    process.env.PM2_BIN = makeFakePm2(fixturePath, argvLogPath);

    const tgCalls: { method: string; body: any }[] = [];
    const tgSrv = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        const url = new URL(req.url);
        const method = url.pathname.split("/").pop() ?? "";
        const body = await req.json().catch(() => ({}));
        tgCalls.push({ method, body });
        return Response.json({ ok: true, result: method === "getUpdates" ? [] : { message_id: 1 } });
      },
    });

    try {
      env = await createTestEnv({}, { telegramApiBase: `http://127.0.0.1:${tgSrv.port}` });
      env.hub.hub.integrations!.setTelegram({ token: "123456:TESTTOKEN_ABCDEFGHIJKLMNOP", chat_id: "777", enabled: true });
      env.hub.hub.services.setConfig({ allow: ["myofis-hub"], urls: {}, labels: {} });

      // /svcstart works (and is not hijacked by /start)
      await env.hub.telegram.handleUpdate("123456:TESTTOKEN_ABCDEFGHIJKLMNOP", {
        update_id: 100,
        message: { chat: { id: 777 }, from: { id: 777 }, text: "/svcstart myofis-hub" },
      });
      await waitFor(() => tgCalls.some((c) => c.method === "sendMessage" && String(c.body.text).includes("Confirm START")));

      // Confirm restart of myofis-hub via callback_query
      const cb = env.hub.telegram.serviceCallbackData("myofis-hub", "restart");
      const update = {
        update_id: 101,
        callback_query: { id: "cq-101", from: { id: 777 }, data: cb, message: { message_id: 5, chat: { id: 777 } } },
      };
      await env.hub.telegram.handleUpdate("123456:TESTTOKEN_ABCDEFGHIJKLMNOP", update);
      await waitFor(() => tgCalls.some((c) => c.method === "getUpdates" && c.body.offset === 102 && c.body.timeout === 0));
      await waitFor(() => tgCalls.some((c) => c.method === "answerCallbackQuery" && c.body.callback_query_id === "cq-101"));

      // Replay the exact same callback_query -> must be ignored (no second answerCallbackQuery)
      const beforeCount = tgCalls.filter((c) => c.method === "answerCallbackQuery").length;
      await env.hub.telegram.handleUpdate("123456:TESTTOKEN_ABCDEFGHIJKLMNOP", update);
      await Bun.sleep(100);
      expect(tgCalls.filter((c) => c.method === "answerCallbackQuery").length).toBe(beforeCount);
    } finally {
      tgSrv.stop(true);
    }
  });

  test("Telegram self-restart is refused when the offset cannot be confirmed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "myofis-svc-tg2-"));
    temps.push(dir);
    const fixturePath = join(dir, "jlist.json");
    const argvLogPath = join(dir, "argv.log");
    writeFileSync(
      fixturePath,
      JSON.stringify([
        { name: "myofis-hub", pm_id: 1, monit: { cpu: 1, memory: 1 }, pm2_env: { status: "online", restart_time: 0, pm_uptime: Date.now(), pm_cwd: "C:\\MyOfis" } },
      ]),
    );
    process.env.PM2_BIN = makeFakePm2(fixturePath, argvLogPath);

    const tgCalls: { method: string; body: any }[] = [];
    const tgSrv = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        const method = new URL(req.url).pathname.split("/").pop() ?? "";
        const body = await req.json().catch(() => ({}));
        tgCalls.push({ method, body });
        if (method === "getUpdates") return Response.json({ ok: false, description: "Conflict" }, { status: 409 });
        return Response.json({ ok: true, result: { message_id: 1 } });
      },
    });

    try {
      env = await createTestEnv({}, { telegramApiBase: `http://127.0.0.1:${tgSrv.port}` });
      env.hub.hub.integrations!.setTelegram({ token: "123456:TESTTOKEN_ABCDEFGHIJKLMNOP", chat_id: "777", enabled: true });
      env.hub.hub.services.setConfig({ allow: ["myofis-hub"], urls: {}, labels: {} });
      const cb = env.hub.telegram.serviceCallbackData("myofis-hub", "restart");
      await env.hub.telegram.handleUpdate("123456:TESTTOKEN_ABCDEFGHIJKLMNOP", {
        update_id: 201,
        callback_query: { id: "cq-201", from: { id: 777 }, data: cb, message: { message_id: 6, chat: { id: 777 } } },
      });
      await waitFor(() => tgCalls.some((c) => c.method === "answerCallbackQuery" && c.body.callback_query_id === "cq-201"));
      const answer = tgCalls.find((c) => c.method === "answerCallbackQuery" && c.body.callback_query_id === "cq-201")!;
      expect(String(answer.body.text)).toContain("Could not confirm");
      await Bun.sleep(400);
      const argv = existsSync(argvLogPath) ? readFileSync(argvLogPath, "utf8") : "";
      expect(argv).not.toContain("restart");
    } finally {
      tgSrv.stop(true);
    }
  });
});
