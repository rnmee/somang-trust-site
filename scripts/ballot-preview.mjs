// Local dry run. Listens on this machine only.
// The operator pages skip sign-in here. That stand-in is not in the deployed box.

import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { handleRequest } from "../functions/_lib/ballot/app.mjs";
import { sha256Hex } from "../functions/_lib/ballot/seal.mjs";
import { createStore } from "../functions/_lib/ballot/store.mjs";

const HOST = "127.0.0.1";
const PORT = 43148;

function asD1(sqlite) {
  return {
    prepare(sql) {
      const stmt = sqlite.prepare(sql);
      const api = {
        _args: [],
        bind(...args) {
          api._args = args;
          return api;
        },
        first() {
          return stmt.get(...api._args) ?? null;
        },
        all() {
          return { results: stmt.all(...api._args) };
        },
        run() {
          const info = stmt.run(...api._args);
          return { meta: { last_row_id: Number(info.lastInsertRowid), changes: info.changes } };
        },
      };
      return api;
    },
  };
}

const sqlite = new DatabaseSync(":memory:");
sqlite.exec("PRAGMA foreign_keys = ON");
for (const file of ["0001_ballot_box.sql", "0002_roster_counters_publish.sql"]) {
  sqlite.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
}
const env = {
  BALLOT_DB: asD1(sqlite),
  BALLOT_SEAL_KEY: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex"),
};
let now = new Date("2026-12-01T18:00:00.000Z");
const deps = {
  now: () => now,
  authorize: async () => ({ ok: true, email: "preview@local" }),
};

async function call(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (!headers.has("origin")) headers.set("origin", `http://${HOST}:${PORT}`);
  let body;
  if (options.form) {
    headers.set("content-type", "application/x-www-form-urlencoded");
    body = new URLSearchParams(options.form).toString();
  }
  const request = new Request(`http://${HOST}:${PORT}${path}`, {
    method: options.method || (body ? "POST" : "GET"),
    headers,
    body,
  });
  const response = await handleRequest(request, env, deps);
  const text = await response.text();
  if (response.status >= 400) throw new Error(`${response.status} ${path} ${text.slice(0, 240)}`);
  return { status: response.status, text, location: response.headers.get("location") };
}

const store = createStore(env.BALLOT_DB);
const tokens = [];
for (let seat = 1; seat <= 20; seat++) {
  const token = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  await store.insertToken(seat, await sha256Hex(token), now.toISOString(), "seat");
  tokens.push(token);
}
const counter1 = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
const counter2 = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
await store.insertToken(1, await sha256Hex(counter1), now.toISOString(), "counter1");
await store.insertToken(14, await sha256Hex(counter2), now.toISOString(), "counter2");

await call("/ballot-box/op/new", {
  method: "POST",
  form: {
    ballot_id: "CLOSED-v1",
    revision: "r1",
    title: "Closed sample",
    deadline: "2026-12-02T12:00",
    relay_grace_hours: "0",
    questions: "Q1 | choice | Which frame? | A, B | 11 of 20 counting A\nQ2 | line | One sentence |",
  },
});
for (let seat = 1; seat <= 20; seat++) {
  await call(`/ballot-box/s/${tokens[seat - 1]}`, {
    method: "POST",
    form: { ballot_pk: "1", kind: "vote", q1: "A", q2: "a quiet note" },
  });
}

now = new Date();
await call("/ballot-box/op/new", {
  method: "POST",
  form: {
    ballot_id: "OPEN-v1",
    revision: "r1",
    title: "Open sample",
    deadline: "2026-12-20T18:00",
    relay_grace_hours: "72",
    questions: "Q1 | choice | Which frame? | A, B | 11 of 20 counting A\nQ2 | line | One sentence |",
  },
});

const base = `http://${HOST}:${PORT}`;
console.log(`Seat 1  ${base}/ballot-box/s/${tokens[0]}`);
console.log(`First   ${base}/ballot-box/c/${counter1}`);
console.log(`Second  ${base}/ballot-box/c/${counter2}/b/1/second`);
console.log(`Ballots ${base}/ballot-box/op`);
console.log(`Open    ${base}/ballot-box/op/b/2`);
console.log(`Closed  ${base}/ballot-box/op/b/1`);

function readRaw(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

const server = createServer(async (req, res) => {
  try {
    const raw = req.method === "GET" || req.method === "HEAD" ? undefined : await readRaw(req);
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (Array.isArray(value)) value.forEach((item) => headers.append(key, item));
      else if (value != null) headers.set(key, value);
    }
    const request = new Request(`${base}${req.url}`, {
      method: req.method,
      headers,
      body: raw && raw.length ? raw : undefined,
    });
    const response = await handleRequest(request, env, deps);
    const bytes = Buffer.from(await response.arrayBuffer());
    const out = {};
    response.headers.forEach((value, key) => {
      out[key] = value;
    });
    res.writeHead(response.status, out);
    res.end(bytes);
  } catch (err) {
    res.writeHead(500, { "content-type": "text/plain" });
    res.end("This page could not be completed.");
    console.error("ballot-preview", err?.code || err?.name || "Error");
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Listening on ${base}`);
});
