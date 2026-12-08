// Sealing rule: SHA-256 over the UTF-8 bytes after line endings are written as LF.
// Nothing else is normalized, so a member can recompute the receipt.
// The receipt code is the first 12 hex characters.
// Ciphertext uses AES-GCM. A per-ballot key is derived from BALLOT_SEAL_KEY.
// openSealed refuses before the deadline, before it decrypts.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function normalizeReply(text) {
  return String(text ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(String(text)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function receiptCode(hex) {
  return String(hex).slice(0, 12);
}

function bytesToB64(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function b64ToBytes(value) {
  const bin = atob(value);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function ballotKey(secret, ballotPk) {
  if (!secret) {
    const err = new Error("This box is not ready for filings yet.");
    err.status = 503;
    err.code = "NO_KEY";
    throw err;
  }
  const material = encoder.encode(`somang-ballot-v1\n${secret}\n${ballotPk}`);
  const digest = await crypto.subtle.digest("SHA-256", material);
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function encryptContent(secret, ballotPk, plaintext) {
  const key = await ballotKey(secret, ballotPk);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(plaintext)),
  );
  return JSON.stringify({ v: 1, iv: bytesToB64(iv), ct: bytesToB64(ct) });
}

export async function decryptContent(secret, ballotPk, packed) {
  const parsed = JSON.parse(packed);
  if (!parsed || parsed.v !== 1 || !parsed.iv || !parsed.ct) {
    const err = new Error("The sealed filing could not be opened.");
    err.status = 500;
    err.code = "SEAL";
    throw err;
  }
  const key = await ballotKey(secret, ballotPk);
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: b64ToBytes(parsed.iv) },
      key,
      b64ToBytes(parsed.ct),
    );
    return decoder.decode(plain);
  } catch {
    const err = new Error("The sealed filing could not be opened.");
    err.status = 500;
    err.code = "SEAL";
    throw err;
  }
}

export async function openSealed(secret, ballotPk, packed, { now, deadline }) {
  if (new Date(now).getTime() < new Date(deadline).getTime()) {
    const err = new Error("Sealed until the deadline.");
    err.status = 403;
    err.code = "SEALED";
    throw err;
  }
  return decryptContent(secret, ballotPk, packed);
}

export async function sealText(secret, ballotPk, raw) {
  const content = normalizeReply(raw);
  const content_hash = await sha256Hex(content);
  return {
    content,
    content_hash,
    receipt_code: receiptCode(content_hash),
    ciphertext: await encryptContent(secret, ballotPk, content),
  };
}

export async function ballotSeal(hashes) {
  const sorted = [...hashes].filter(Boolean).sort();
  return sha256Hex(sorted.join("\n"));
}
