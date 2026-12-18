import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { handleRequest } from "../../functions/_lib/ballot/app.mjs";
import { createStore } from "../../functions/_lib/ballot/store.mjs";
import { sha256Hex } from "../../functions/_lib/ballot/seal.mjs";

export function asD1(sqlite, spy = null) {
  return {
    prepare(sql) {
      if (spy && /^\s*select/i.test(sql) && /ciphertext/i.test(sql)) spy.cipherReads += 1;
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

export function world() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const file of ["0001_ballot_box.sql", "0002_roster_counters_publish.sql"]) {
    sqlite.exec(readFileSync(new URL(`../../migrations/${file}`, import.meta.url), "utf8"));
  }
  const spy = { cipherReads: 0 };
  const db = asD1(sqlite, spy);
  let now = new Date("2026-12-05T18:00:00.000Z");
  const env = {
    BALLOT_DB: db,
    BALLOT_SEAL_KEY: "test-seal-key",
    ACCESS_TEAM_DOMAIN: "corps.cloudflareaccess.com",
    ACCESS_AUD: "aud-test",
  };
  const deps = {
    now: () => now,
    authorize: async () => ({ ok: true, email: "operator@local" }),
  };
  return {
    env,
    deps,
    spy,
    store: createStore(db),
    setNow(value) {
      now = value;
    },
  };
}

export async function call(box, path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.origin !== false && (options.form || options.json) && !headers.has("origin")) {
    headers.set("origin", "http://127.0.0.1");
  }
  let body;
  if (options.form) {
    headers.set("content-type", "application/x-www-form-urlencoded");
    body = new URLSearchParams(options.form).toString();
  } else if (options.json) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(options.json);
  }
  const request = new Request(`http://127.0.0.1${path}`, {
    method: options.method || (body ? "POST" : "GET"),
    headers,
    body,
  });
  const response = await handleRequest(request, box.env, options.deps || box.deps);
  const text = await response.text();
  return { status: response.status, text, headers: response.headers };
}

export async function seatToken(store, seatNo) {
  const token = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  await store.insertToken(seatNo, await sha256Hex(token), "2026-12-05T18:00:00.000Z", "seat");
  return token;
}

export async function counterToken(store, role) {
  const token = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const seatNo = role === "counter2" ? 14 : 1;
  await store.insertToken(seatNo, await sha256Hex(token), "2026-12-05T18:00:00.000Z", role);
  return token;
}
