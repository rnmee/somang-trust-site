// Print one hash per seat on stdout, and write the secret links only to --sheet.
// The sheet must be outside this repository. Do not commit it.

import { randomBytes } from "node:crypto";
import { realpathSync, writeFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { sha256Hex } from "../functions/_lib/ballot/seal.mjs";

const args = process.argv.slice(2);
function arg(name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : "";
}

const sheet = arg("--sheet");
const host = (arg("--host") || "https://intellicair.pages.dev").replace(/\/$/, "");
if (!sheet) {
  console.error("Usage: node scripts/ballot-seat-tokens.mjs --sheet /tmp/somang-seat-links.txt [--host https://intellicair.pages.dev]");
  console.error("Hashes go to stdout. Seat links are written only to --sheet.");
  process.exit(1);
}

const root = realpathSync(new URL("..", import.meta.url));
const parent = realpathSync(resolve(dirname(sheet)));
if (parent === root || parent.startsWith(root + sep)) {
  console.error("Refusing to write seat links inside the repository.");
  process.exit(1);
}

const created = new Date().toISOString();
const lines = [
  "So Mang Corps ballot box seat links",
  `Made ${created}`,
  "Keep this file private. The box stores only the hash.",
  "",
];
const inserts = ["-- Hashes only. The seat links are not in this file."];
for (let seat = 1; seat <= 20; seat++) {
  const token = randomBytes(32).toString("base64url");
  const hash = await sha256Hex(token);
  lines.push(`Seat ${seat}`);
  lines.push(`${host}/ballot-box/s/${token}`);
  lines.push("");
  inserts.push(
    `INSERT INTO seat_token (seat_no, token_hash, created_at_utc) VALUES (${seat}, '${hash}', '${created}');`,
  );
}

writeFileSync(sheet, `${lines.join("\n")}\n`, { mode: 0o600, flag: "wx" });
process.stdout.write(`${inserts.join("\n")}\n`);
console.error(`Wrote seat links to ${sheet}. Hashes are on stdout.`);
