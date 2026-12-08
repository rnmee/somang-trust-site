// Operator routes require a Cloudflare Access JWT in Cf-Access-Jwt-Assertion.
// The team host and audience come from ACCESS_TEAM_DOMAIN and ACCESS_AUD.
// Missing configuration fails closed. Seat routes do not call this.

function bytesFromB64Url(value) {
  const pad = value.length % 4 === 0 ? "" : "=".repeat(4 - (value.length % 4));
  const b64 = value.replace(/-/g, "+").replace(/_/g, "/") + pad;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function teamHost(domain) {
  if (!domain) return "";
  return String(domain).trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/\.$/, "").toLowerCase();
}

function denied(status, error) {
  return { ok: false, status, error };
}

export async function assertAccess(request, env, fetchImpl = fetch) {
  const host = teamHost(env.ACCESS_TEAM_DOMAIN);
  const aud = String(env.ACCESS_AUD || "").trim();
  if (!host || !aud) return denied(503, "Sign-in is not configured.");
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) return denied(401, "Sign-in required.");

  const parts = token.split(".");
  if (parts.length !== 3) return denied(401, "Sign-in required.");
  let header;
  let payload;
  try {
    header = JSON.parse(new TextDecoder().decode(bytesFromB64Url(parts[0])));
    payload = JSON.parse(new TextDecoder().decode(bytesFromB64Url(parts[1])));
  } catch {
    return denied(401, "Sign-in required.");
  }
  if (header.alg !== "RS256" || !header.kid) return denied(401, "Sign-in required.");
  if (payload.iss !== `https://${host}`) return denied(401, "Sign-in required.");
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!audiences.includes(aud)) return denied(401, "Sign-in required.");
  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || payload.exp < now - 60) return denied(401, "Sign-in required.");
  if (typeof payload.nbf === "number" && payload.nbf > now + 60) return denied(401, "Sign-in required.");

  let jwks;
  try {
    const res = await fetchImpl(`https://${host}/cdn-cgi/access/certs`);
    if (!res.ok) return denied(401, "Sign-in required.");
    jwks = await res.json();
  } catch {
    return denied(401, "Sign-in required.");
  }
  const jwk = (jwks.keys || []).find((key) => key.kid === header.kid);
  if (!jwk || !jwk.n || !jwk.e) return denied(401, "Sign-in required.");
  try {
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const data = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, bytesFromB64Url(parts[2]), data);
    if (!ok) return denied(401, "Sign-in required.");
  } catch {
    return denied(401, "Sign-in required.");
  }
  return { ok: true, email: typeof payload.email === "string" ? payload.email : "" };
}
