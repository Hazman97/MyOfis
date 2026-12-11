import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { emptyLearnState, markDone, addCards, touchStreak, type LearnState } from "@agent-office/shared";
import { createTestEnv, type TestEnv } from "./helpers.ts";

let env: TestEnv;

beforeAll(async () => {
  env = await createTestEnv();
});

afterAll(async () => {
  await env.close();
});

describe("Task 090: /api/learn/state hub routes", () => {
  test("GET on empty state returns emptyLearnState()", async () => {
    const res = await env.api<{ state: LearnState }>("/api/learn/state");
    expect(res.status).toBe(200);
    expect(res.body.state).toEqual(emptyLearnState());
  });

  test("PUT then GET returns the same normalised state", async () => {
    let s = emptyLearnState();
    s = markDone(s, "L0-1-apa-itu-network", "2026-12-10");
    s = addCards(s, ["L0-1-c1", "L0-1-c2"], "2026-12-10");
    s = touchStreak(s, "2026-12-10");
    s.notes["L0-1-apa-itu-network"] = "LAN = Local Area Network";
    s.savedAt = "2026-12-10T09:30:00.000Z";

    const putRes = await env.api<{ state: LearnState }>("/api/learn/state", {
      method: "PUT",
      body: s,
    });
    expect(putRes.status).toBe(200);
    expect(putRes.body.state).toEqual(s);

    const getRes = await env.api<{ state: LearnState }>("/api/learn/state");
    expect(getRes.status).toBe(200);
    expect(getRes.body.state).toEqual(s);
  });

  test("PUT rejects bad body with 400 and oversized body (>512 KB) with 413", async () => {
    const bad = await env.api<{ error: string }>("/api/learn/state", {
      method: "PUT",
      body: { v: 99, nope: true },
    });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBeTruthy();

    const huge = emptyLearnState();
    for (let i = 0; i < 30; i++) {
      huge.notes[`L0-n-${i}`] = "a".repeat(19_000);
    }
    const over = await env.api<{ error: string }>("/api/learn/state", {
      method: "PUT",
      body: huge,
    });
    expect(over.status).toBe(413);
  });

  test("non-owner member is refused (403) on /api/learn/state, same as /api/health/flows", async () => {
    const { SignJWT, exportJWK, generateKeyPair } = await import("jose");
    const pair = await generateKeyPair("RS256");
    const jwk = { ...(await exportJWK(pair.publicKey)), kid: "k090", alg: "RS256", use: "sig" };
    const jwks = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => Response.json({ keys: [jwk] }) });
    const team = "myofis.cloudflareaccess.com";
    const aud = "aud-learn-test";
    const ownerEmail = "owner@example.com";
    const memberEmail = "member090@example.com";
    const cfEnv = await createTestEnv(
      {},
      { authMode: "cf-access", cfAccess: { teamDomain: team, aud, ownerEmail, certsUrl: `http://127.0.0.1:${jwks.port}/certs` } },
    );
    try {
      const sign = (email: string) =>
        new SignJWT({ email }).setProtectedHeader({ alg: "RS256", kid: "k090" }).setIssuer(`https://${team}`).setAudience(aud).setIssuedAt().setExpirationTime("1h").sign(pair.privateKey);
      const ownerJwt = await sign(ownerEmail);
      // Invite member via owner API
      const inv = await fetch(`${cfEnv.hub.url}/api/members`, {
        method: "POST",
        headers: { "cf-access-jwt-assertion": ownerJwt, "content-type": "application/json", origin: cfEnv.hub.url },
        body: JSON.stringify({ email: memberEmail, name: "Member 090" }),
      });
      expect(inv.status).toBe(201);

      const memberJwt = await sign(memberEmail);
      const headers = { "cf-access-jwt-assertion": memberJwt, "content-type": "application/json", origin: cfEnv.hub.url };

      const healthRes = await fetch(`${cfEnv.hub.url}/api/health/flows`, { headers });
      const getLearn = await fetch(`${cfEnv.hub.url}/api/learn/state`, { headers });
      const putLearn = await fetch(`${cfEnv.hub.url}/api/learn/state`, {
        method: "PUT",
        headers,
        body: JSON.stringify(emptyLearnState()),
      });

      expect(healthRes.status).toBe(403);
      expect(getLearn.status).toBe(403);
      expect(putLearn.status).toBe(403);

      // Owner succeeds
      const ownerGet = await fetch(`${cfEnv.hub.url}/api/learn/state`, {
        headers: { "cf-access-jwt-assertion": ownerJwt },
      });
      expect(ownerGet.status).toBe(200);
    } finally {
      await cfEnv.close();
      jwks.stop(true);
    }
  });
});
