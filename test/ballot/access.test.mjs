import assert from "node:assert/strict";
import test from "node:test";
import { assertAccess } from "../../functions/_lib/ballot/access.mjs";
import { handleRequest } from "../../functions/_lib/ballot/app.mjs";
import { world } from "./harness.mjs";

async function signedToken({ aud = "aud-test", exp, iss = "https://corps.cloudflareaccess.com", tamper = false } = {}) {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  jwk.kid = "test-key";
  const header = Buffer.from(JSON.stringify({ alg: "RS256", kid: "test-key", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({
    iss,
    aud,
    exp: exp ?? Math.floor(Date.now() / 1000) + 600,
    email: "mee@example.com",
  })).toString("base64url");
  const data = new TextEncoder().encode(`${header}.${payload}`);
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, data));
  if (tamper) sig[0] ^= 0xff;
  const token = `${header}.${payload}.${Buffer.from(sig).toString("base64url")}`;
  const fetchImpl = async () => ({ ok: true, json: async () => ({ keys: [jwk] }) });
  return { token, fetchImpl };
}

test("a missing Access header is rejected before any key fetch", async () => {
  let fetched = false;
  const result = await assertAccess(new Request("http://127.0.0.1/ballot-box/op"), {
    ACCESS_TEAM_DOMAIN: "corps.cloudflareaccess.com",
    ACCESS_AUD: "aud-test",
  }, async () => {
    fetched = true;
    return { ok: false };
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 401);
  assert.equal(fetched, false);
});

test("missing Access configuration fails closed", async () => {
  const { token } = await signedToken();
  const request = new Request("http://127.0.0.1/ballot-box/op", {
    headers: { "Cf-Access-Jwt-Assertion": token },
  });
  const result = await assertAccess(request, {}, async () => {
    throw new Error("should not fetch");
  });
  assert.equal(result.status, 503);
});

test("a signed Access token is accepted, and a bad audience or signature is not", async () => {
  const good = await signedToken();
  const request = new Request("http://127.0.0.1/ballot-box/op", {
    headers: { "Cf-Access-Jwt-Assertion": good.token },
  });
  const ok = await assertAccess(request, {
    ACCESS_TEAM_DOMAIN: "https://corps.cloudflareaccess.com",
    ACCESS_AUD: "aud-test",
  }, good.fetchImpl);
  assert.equal(ok.ok, true);
  assert.equal(ok.email, "mee@example.com");

  const wrongAud = await signedToken({ aud: "someone-else" });
  const denied = await assertAccess(new Request("http://127.0.0.1/ballot-box/op", {
    headers: { "Cf-Access-Jwt-Assertion": wrongAud.token },
  }), {
    ACCESS_TEAM_DOMAIN: "corps.cloudflareaccess.com",
    ACCESS_AUD: "aud-test",
  }, wrongAud.fetchImpl);
  assert.equal(denied.ok, false);

  const broken = await signedToken({ tamper: true });
  const forged = await assertAccess(new Request("http://127.0.0.1/ballot-box/op", {
    headers: { "Cf-Access-Jwt-Assertion": broken.token },
  }), {
    ACCESS_TEAM_DOMAIN: "corps.cloudflareaccess.com",
    ACCESS_AUD: "aud-test",
  }, broken.fetchImpl);
  assert.equal(forged.ok, false);
});

test("operator pages require the Access header when no stand-in is installed", async () => {
  const box = world();
  const response = await handleRequest(new Request("http://127.0.0.1/ballot-box/op"), box.env, {
    now: () => new Date("2026-12-05T18:00:00.000Z"),
  });
  assert.equal(response.status, 401);
  const text = await response.text();
  assert.match(text, /Sign-in required/);
  assert.equal(text.includes("Unit 12"), false);
});
