import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { SignJWT, exportJWK, generateKeyPair, type CryptoKey } from "jose";
import { freshFetch } from "@agent-office/shared";
import { createTestEnv, type TestEnv } from "./helpers.ts";

const TEAM = "myofis.cloudflareaccess.com";
const AUD = "aud-health-test";
const OWNER = "owner@example.com";
const MEMBER = "ali@example.com";

let key: CryptoKey;
let jwks: ReturnType<typeof Bun.serve>;
let env: TestEnv;

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  key = pair.privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  jwks = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => Response.json({ keys: [jwk] }) });
});

afterAll(() => jwks?.stop(true));
afterEach(async () => {
  await env?.close();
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

describe("Task 063: GET /api/system/health", () => {
  test("returns 403 for a member and 200 with health items for the owner (and caches 15 s)", async () => {
    env = await createTestEnv(
      {},
      { authMode: "cf-access", cfAccess: { teamDomain: TEAM, aud: AUD, ownerEmail: OWNER, certsUrl: `http://127.0.0.1:${jwks.port}/certs` } },
    );

    const owner = await as(OWNER);
    const created = await owner("/api/members", { body: { email: MEMBER, name: "Ali" } });
    expect(created.status).toBe(201);

    const member = await as(MEMBER);
    const denied = await member("/api/system/health");
    expect(denied.status).toBe(403);

    const first = await owner<{ generated_at: string; has_bad: boolean; items: { key: string; state: string }[] }>("/api/system/health");
    expect(first.status).toBe(200);
    expect(Array.isArray(first.body.items)).toBe(true);
    const keys = first.body.items.map((i) => i.key);
    expect(keys).toContain("hub");
    expect(keys).toContain("watchdog");
    expect(keys).toContain("database");
    expect(keys).toContain("backup");
    expect(keys).toContain("telegram");

    // Second call within 15 s returns cached generated_at
    const second = await owner<{ generated_at: string }>("/api/system/health");
    expect(second.status).toBe(200);
    expect(second.body.generated_at).toBe(first.body.generated_at);
  });
});
