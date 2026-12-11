import assert from "node:assert/strict";
import test from "node:test";
import {
  decryptContent,
  encryptContent,
  normalizeReply,
  openSealed,
  receiptCode,
  sealText,
  sha256Hex,
} from "../../functions/_lib/ballot/seal.mjs";
import { denverLocalToUtc, formatPair } from "../../functions/_lib/ballot/time.mjs";

const CANARY = "CANARY-QUIET-FOX-7f3a9c";

test("line endings become LF and nothing else is trimmed", async () => {
  const raw = `  keep spaces  \r\nnext\rlast`;
  const normalized = normalizeReply(raw);
  assert.equal(normalized, "  keep spaces  \nnext\nlast");
  const again = await sha256Hex(normalized);
  const once = await sha256Hex(normalizeReply(raw));
  assert.equal(again, once);
  assert.equal(receiptCode(once), once.slice(0, 12));
  assert.equal(receiptCode(once).length, 12);
});

test("a changed word changes the receipt", async () => {
  const a = await sha256Hex("Q1: A");
  const b = await sha256Hex("Q1: B");
  assert.notEqual(a, b);
  assert.notEqual(receiptCode(a), receiptCode(b));
});

test("ciphertext does not contain the filing, and it opens after the deadline", async () => {
  const sealed = await sealText("test-secret", 4, `hello\r\n${CANARY}`);
  assert.equal(sealed.content, `hello\n${CANARY}`);
  assert.equal(sealed.receipt_code, sealed.content_hash.slice(0, 12));
  assert.equal(sealed.ciphertext.includes(CANARY), false);
  assert.equal(sealed.ciphertext.includes("hello"), false);
  const opened = await decryptContent("test-secret", 4, sealed.ciphertext);
  assert.equal(opened, sealed.content);
  await assert.rejects(
    () => openSealed("test-secret", 4, sealed.ciphertext, {
      now: "2026-12-05T00:00:00.000Z",
      deadline: "2026-12-06T00:00:00.000Z",
    }),
    (err) => err.code === "SEALED" && !String(err.message).includes(CANARY),
  );
  const after = await openSealed("test-secret", 4, sealed.ciphertext, {
    now: "2026-12-06T00:00:00.000Z",
    deadline: "2026-12-06T00:00:00.000Z",
  });
  assert.equal(after, sealed.content);
});

test("Mountain Time converts to UTC, including winter and summer", () => {
  assert.equal(denverLocalToUtc("2026-12-09T23:59"), "2026-12-10T06:59:00.000Z");
  assert.equal(denverLocalToUtc("2026-07-04T12:00"), "2026-07-04T18:00:00.000Z");
  assert.match(formatPair("2026-12-10T06:59:00.000Z"), /MT/);
  assert.match(formatPair("2026-12-10T06:59:00.000Z"), /PT/);
});
