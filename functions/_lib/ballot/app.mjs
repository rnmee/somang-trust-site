// HTTP entry for the ballot box.
// Operator paths call Access. Seat paths call the seat-link hash.
// Ciphertext is decrypted only after the deadline.

import { assertAccess } from "./access.mjs";
import { ballotSeal, decryptContent, sealText, sha256Hex } from "./seal.mjs";
import { createStore, SUBMISSION_COLUMNS } from "./store.mjs";
import { denverLocalToUtc, formatPair } from "./time.mjs";
import {
  SEAT_COUNT,
  canonicalVote,
  compareCounts,
  countReady,
  directOpen,
  evaluatePass,
  graceEndMs,
  isClosed,
  parseQuestionBlock,
  parseVoteLine,
  receivedLine,
  relayNotice,
  relayOpen,
  selectVote,
  selectWork,
  sheetMarkdown,
  tally,
  validateEnteredTotals,
  visibleSeat,
} from "./rules.mjs";
import {
  ballotPage,
  counterClosedWait,
  counterFirstPage,
  counterHome,
  layout,
  newBallotPage,
  operatorHome,
  rosterPage,
  sealedEcho,
  seatPage,
  secondPage,
  sentencesFrom,
} from "./html.mjs";

export { SUBMISSION_COLUMNS };

const MAX_TEXT = 65536;
const SECURITY = {
  "cache-control": "no-store",
  "referrer-policy": "same-origin",
  "x-robots-tag": "noindex, nofollow",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
};

const SOURCES = new Set(["unknown", "file", "chat", "statement", "direct"]);

export function unavailableOnPreview(env) {
  return String(env?.CF_PAGES || "") === "1" && env?.CF_PAGES_BRANCH !== "main";
}

export async function handleRequest(request, env, deps = {}) {
  if (unavailableOnPreview(env)) return text(503, "not available on preview");
  const now = deps.now ? deps.now() : new Date();
  try {
    if (!env.BALLOT_DB) throw httpError(503, "The ballot box database is not connected.", "NO_DB");
    const store = createStore(env.BALLOT_DB);
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    if (request.method === "POST" && !sameOrigin(request)) {
      throw httpError(403, "This page only accepts a filing from itself.", "ORIGIN");
    }
    const ctx = { request, env, store, now, url, path, deps };
    if (path === "/ballot-box") return text(404, "This page is not on the public site.");
    if (path.startsWith("/ballot-box/s/")) return await seatRoute(ctx);
    if (path.startsWith("/ballot-box/c/")) return await counterRoute(ctx);
    if (path.startsWith("/ballot-box/op")) return await operatorRoute(ctx);
    if (path.startsWith("/api/ballot-box/seat/")) return await seatApi(ctx);
    if (path.startsWith("/api/ballot-box/counter/")) return await counterApi(ctx);
    if (path.startsWith("/api/ballot-box/op")) return await operatorApi(ctx);
    return text(404, "This page is not on the public site.");
  } catch (err) {
    const safe = asSafe(err);
    const path = new URL(request.url).pathname;
    if (path.startsWith("/api/") || wantsJson(request)) return json(safe.status, { error: safe.message });
    if (path.startsWith("/ballot-box/op")) {
      return html(safe.status, layout({ title: "Ballot box", operator: true, body: `<p class="flag">${escapeHtml(safe.message)}</p>` }));
    }
    const back = path.startsWith("/ballot-box/s/")
      ? `<p><a class="button" href="${escapeHtml(path)}">Back to the ballot</a></p>`
      : "";
    return html(safe.status, layout({ title: "Ballot box", body: `<p class="flag">${escapeHtml(safe.message)}</p>${back}` }));
  }
}

async function requireOperator(ctx) {
  const authorize = ctx.deps.authorize || ((req, env) => assertAccess(req, env, ctx.deps.fetchImpl));
  const auth = await authorize(ctx.request, ctx.env);
  if (!auth?.ok) throw httpError(auth?.status || 401, auth?.error || "Sign-in required.", "ACCESS");
  ctx.operatorEmail = typeof auth.email === "string" ? auth.email : "";
  return auth;
}

function operatorAudit(ctx, event) {
  return ctx.store.audit({ ...event, actor_email: ctx.operatorEmail || null });
}

async function seatRoute(ctx) {
  const token = decodeURIComponent(ctx.path.slice("/ballot-box/s/".length));
  const seat = await loadSeat(ctx, token);
  if (ctx.request.method === "GET") return html(200, seatPage({ seat: { ...seat, token }, ballots: await ballotsForSeat(ctx, seat) }));
  if (ctx.request.method !== "POST") throw httpError(405, "This page cannot do that.", "METHOD");
  const body = await readBody(ctx.request);
  const result = await fileSeat(ctx, seat, body);
  return html(200, sealedEcho({
    seat: { ...seat, token },
    received: result.received,
    receipt: result,
    content: result.sealed_text,
    filedLabel: formatPair(result.relayed_at_utc),
  }));
}

async function seatApi(ctx) {
  const rest = ctx.path.slice("/api/ballot-box/seat/".length);
  const [token, action] = rest.split("/");
  const seat = await loadSeat(ctx, decodeURIComponent(token || ""));
  if (ctx.request.method === "GET" && !action) {
    return json(200, { seat_no: seat.seat_no, member_name: seat.member_name, ballots: await ballotsForSeat(ctx, seat, { json: true }) });
  }
  if (ctx.request.method === "POST" && action === "submit") {
    const body = await readBody(ctx.request);
    const result = await fileSeat(ctx, seat, body);
    return json(200, {
      received: result.received,
      seat_no: seat.seat_no,
      member_name: seat.member_name,
      receipt_code: result.receipt_code,
      content_hash: result.content_hash,
      member_filed_at_utc: result.member_filed_at_utc,
      relayed_at_utc: result.relayed_at_utc,
      sealed_text: result.sealed_text,
    });
  }
  throw httpError(404, "This page is not on the public site.", "NOT_FOUND");
}

async function operatorRoute(ctx) {
  await requireOperator(ctx);
  const { path, request } = ctx;
  if (path === "/ballot-box/op" && request.method === "GET") return html(200, operatorHome({ ballots: await ballotSummaries(ctx) }));
  if (path === "/ballot-box/op/new" && request.method === "GET") return html(200, newBallotPage({}));
  if (path === "/ballot-box/op/new" && request.method === "POST") {
    const body = await readBody(request);
    try {
      const id = await createBallot(ctx, fieldsOf(body.data));
      return redirect(`/ballot-box/op/b/${id}`);
    } catch (err) {
      const safe = asSafe(err);
      if (safe.status >= 500) throw safe;
      return html(safe.status, newBallotPage({ error: safe.message, draft: fieldsOf(body.data) }));
    }
  }
  if (path === "/ballot-box/op/roster" && request.method === "GET") {
    return html(200, rosterPage({ roster: await rosterView(ctx), saved: ctx.url.searchParams.get("saved") === "1" }));
  }
  if (path === "/ballot-box/op/roster" && request.method === "POST") {
    const body = await readBody(request);
    await saveRoster(ctx, fieldsOf(body.data));
    return redirect("/ballot-box/op/roster?saved=1");
  }
  if (path === "/ballot-box/op/tokens" && request.method === "POST") {
    const body = await readBody(request);
    await saveToken(ctx, fieldsOf(body.data));
    return redirect("/ballot-box/op/roster?saved=1");
  }
  if (path === "/ballot-box/op/tokens/revoke" && request.method === "POST") {
    const body = await readBody(request);
    const seatNo = seatNumber(field(body.data, "seat_no"));
    await ctx.store.revokeSeat(seatNo, ctx.now.toISOString());
    await operatorAudit(ctx, { at: ctx.now.toISOString(), actor_role: "operator", seat_no: seatNo, action: "seat_link_revoked" });
    return redirect("/ballot-box/op/roster?saved=1");
  }
  const ballotMatch = path.match(/^\/ballot-box\/op\/b\/(\d+)(\/.*)?$/);
  if (ballotMatch) return operatorBallotRoute(ctx, Number(ballotMatch[1]), ballotMatch[2] || "");
  throw httpError(404, "This page is not on the public site.", "NOT_FOUND");
}

async function operatorApi(ctx) {
  await requireOperator(ctx);
  const rest = ctx.path.slice("/api/ballot-box/op/".length);
  const parts = rest.split("/").filter(Boolean);
  if (parts[0] === "ballots" && parts.length === 1 && ctx.request.method === "GET") {
    return json(200, { ballots: await ballotSummaries(ctx) });
  }
  if (parts[0] === "ballots" && parts.length === 1 && ctx.request.method === "POST") {
    const body = await readBody(ctx.request);
    const id = await createBallot(ctx, body.data || {});
    return json(201, { id });
  }
  if (parts[0] === "ballots" && parts[1] && ctx.request.method === "GET" && !parts[2]) {
    const view = await operatorBallotData(ctx, Number(parts[1]));
    return json(200, jsonBallot(view));
  }
  if (parts[0] === "ballots" && parts[2] === "relay" && ctx.request.method === "POST") {
    const body = await readBody(ctx.request);
    const filed = await relayFiling(ctx, Number(parts[1]), body);
    return json(200, {
      received: filed.received,
      receipt_code: filed.receipt_code,
      content_hash: filed.content_hash,
      member_filed_at_utc: filed.member_filed_at_utc,
      relayed_at_utc: filed.relayed_at_utc,
    });
  }
  if (parts[0] === "ballots" && parts[2] === "sheet" && ctx.request.method === "GET") {
    const markdown = await sheetFor(ctx, Number(parts[1]), "operator");
    return new Response(markdown, { status: 200, headers: { "content-type": "text/markdown; charset=utf-8", ...SECURITY } });
  }
  if (parts[0] === "ballots" && parts[2] === "publish" && ctx.request.method === "POST") {
    await publishBallot(ctx, Number(parts[1]));
    return json(200, { published: true });
  }
  if (parts[0] === "ballots" && parts[2] === "second-count") {
    throw httpError(403, "The second count is on the counter link.", "COUNTER");
  }
  throw httpError(404, "This page is not on the public site.", "NOT_FOUND");
}

async function operatorBallotRoute(ctx, id, tail) {
  if (tail === "" && ctx.request.method === "GET") {
    const view = await operatorBallotData(ctx, id);
    const receipt = ctx.url.searchParams.get("receipt");
    const notice = [
      receipt ? `Sealed. Receipt ${receipt}.` : "",
      isClosed(view.ballot, ctx.now) ? relayNotice(view.lines) : "",
      view.ballot.published_at_utc && view.seal ? `Ballot seal ${view.seal}.` : "",
    ].filter(Boolean).join(" ");
    return html(200, ballotPage({ ...view, notice, canPublish: view.canPublish, countState: view.countState }));
  }
  if (tail === "/relay" && ctx.request.method === "POST") {
    const body = await readBody(ctx.request);
    try {
      const filed = await relayFiling(ctx, id, body);
      return redirect(`/ballot-box/op/b/${id}?receipt=${encodeURIComponent(filed.receipt_code)}`);
    } catch (err) {
      const safe = asSafe(err);
      if (safe.status >= 500) throw safe;
      const view = await operatorBallotData(ctx, id);
      return html(safe.status, ballotPage({ ...view, error: safe.message }));
    }
  }
  if (tail === "/reading" && ctx.request.method === "POST") {
    throw httpError(403, "A reading is recorded on the first counter link.", "COUNTER");
  }
  if (tail === "/publish" && ctx.request.method === "POST") {
    await publishBallot(ctx, id);
    return redirect(`/ballot-box/op/b/${id}`);
  }
  if (tail === "/confirm" && ctx.request.method === "POST") {
    const body = await readBody(ctx.request);
    await confirmFiling(ctx, id, fieldsOf(body.data));
    return redirect(`/ballot-box/op/b/${id}`);
  }
  if (tail === "/sheet.md" && ctx.request.method === "GET") {
    const ballot = await mustBallot(ctx, id);
    const markdown = await sheetFor(ctx, id, "operator");
    return new Response(markdown, {
      status: 200,
      headers: {
        "content-type": "text/markdown; charset=utf-8",
        "content-disposition": `attachment; filename="${ballot.ballot_id}-${ballot.revision}-sheet.md"`,
        ...SECURITY,
      },
    });
  }
  if (tail === "/second" || tail.startsWith("/second")) {
    throw httpError(403, "The second count is on the counter link.", "COUNTER");
  }
  throw httpError(404, "This page is not on the public site.", "NOT_FOUND");
}

async function loadSeat(ctx, token) {
  if (!/^[A-Za-z0-9_-]{40,80}$/.test(token)) throw httpError(404, "This seat link is not active.", "SEAT");
  const hash = await sha256Hex(token);
  const row = await ctx.store.tokenByHash(hash, ctx.now.toISOString());
  if (!row || (row.role && row.role !== "seat")) throw httpError(404, "This seat link is not active.", "SEAT");
  const roster = await ctx.store.latestRoster();
  const seats = roster ? await ctx.store.rosterSeats(roster.id) : [];
  const seat = seats.find((item) => Number(item.seat_no) === Number(row.seat_no));
  if (!seat) throw httpError(404, "This seat link is not active.", "SEAT");
  return { seat_no: Number(seat.seat_no), member_name: seat.member_name };
}

async function ballotsForSeat(ctx, seat, { json: asJson = false } = {}) {
  const ballots = await ctx.store.listBallots();
  const open = [];
  for (const ballot of ballots) {
    if (ballot.superseded_by_revision) continue;
    const closed = isClosed(ballot, ctx.now);
    const questions = await ctx.store.questions(ballot.id);
    const roster = await ctx.store.rosterSeats(ballot.roster_version_id);
    const built = await assembleLines(ctx, ballot, questions, roster, { reveal: false });
    const own = built.lines.find((line) => line.seat_no === seat.seat_no);
    if (closed && !own?.received) continue;
    let yourText = null;
    if (closed && own?.received) {
      const ids = [own.submission_id, own.work_id].filter(Boolean);
      const parts = [];
      for (const item of await ctx.store.ciphertexts(ids)) {
        parts.push(await decryptContent(ctx.env.BALLOT_SEAL_KEY, ballot.id, item.ciphertext));
      }
      yourText = parts.join("\n\n");
    }
    const view = {
      id: ballot.id,
      ballot_id: ballot.ballot_id,
      revision: ballot.revision,
      title: ballot.title,
      proposal_md: ballot.proposal_md,
      deadline_label: formatPair(ballot.deadline_at_utc),
      received: receivedLine(built.lines.filter((line) => line.received).length),
      questions,
      accepting: !closed,
      own: own?.received
        ? {
          receipt_code: own.receipt_code,
          content_hash: own.content_hash,
          filed_label: own.filed_label,
          relayed_label: own.relayed_label,
          kind: own.kind,
          your_text: yourText,
        }
        : null,
    };
    if (asJson) {
      open.push({
        id: view.id,
        ballot_id: view.ballot_id,
        revision: view.revision,
        title: view.title,
        proposal_md: view.proposal_md,
        deadline_mt: view.deadline_label,
        received: view.received,
        questions: questions.map(publicQuestion),
        your_filing: view.own
          ? {
            receipt_code: view.own.receipt_code,
            content_hash: view.own.content_hash,
            kind: view.own.kind,
            your_text: view.own.your_text,
          }
          : null,
      });
    } else {
      open.push(view);
    }
  }
  return open;
}

async function fileSeat(ctx, seat, body) {
  const data = body.data || {};
  const ballot = await mustBallot(ctx, Number(field(data, "ballot_pk")));
  const gate = directOpen(ballot, ctx.now);
  if (!gate.ok) throw httpError(403, "This ballot is no longer taking a direct filing.", "DEADLINE");
  const roster = await ctx.store.rosterSeats(ballot.roster_version_id);
  const member = roster.find((item) => Number(item.seat_no) === seat.seat_no);
  if (!member) throw httpError(403, "This seat is not on this ballot.", "SEAT");
  const questions = await ctx.store.questions(ballot.id);
  const kind = field(data, "kind") === "work" ? "work" : "vote";
  let content;
  if (kind === "work") {
    content = await filingText(body, data);
    if (!content.trim()) throw httpError(400, "Write the work note before sealing.", "EMPTY");
  } else {
    const choices = choicesFrom(questions, data);
    content = canonicalVote({ seatNo: seat.seat_no, name: member.member_name, questions, choices });
  }
  return storeFiling(ctx, {
    ballot,
    seatNo: seat.seat_no,
    kind,
    content,
    intake: "direct",
    memberFiledAt: ctx.now.toISOString(),
    source: "direct",
    confirm: "not_needed",
    actorRole: "seat",
  });
}

async function relayFiling(ctx, ballotPk, body) {
  const ballot = await mustBallot(ctx, ballotPk);
  const gate = relayOpen(ballot, ctx.now);
  if (!gate.ok) throw httpError(403, "The relay window for this ballot is closed.", "DEADLINE");
  const data = body.data || {};
  const seatNo = seatNumber(field(data, "seat_no"));
  const roster = await ctx.store.rosterSeats(ballot.roster_version_id);
  if (!roster.some((seat) => Number(seat.seat_no) === seatNo)) throw httpError(400, "That seat is not on this ballot.", "SEAT");
  const kind = field(data, "kind") === "work" ? "work" : "vote";
  const content = await filingText(body, data);
  if (!String(content || "").trim()) throw httpError(400, "Paste the reply before sealing.", "EMPTY");
  let memberFiledAt = null;
  const local = field(data, "member_filed_local");
  if (local) memberFiledAt = denverLocalToUtc(local);
  if (!memberFiledAt && field(data, "member_filed_at")) memberFiledAt = isoTime(field(data, "member_filed_at"));
  let source = field(data, "member_filed_source") || (memberFiledAt ? "statement" : "unknown");
  if (!memberFiledAt) source = "unknown";
  if (!SOURCES.has(source)) source = "unknown";
  const confirm = field(data, "needs_confirm") === "1" || data.needs_confirm === true ? "pending" : "not_needed";
  return storeFiling(ctx, {
    ballot,
    seatNo,
    kind,
    content,
    intake: "relay",
    memberFiledAt,
    source,
    confirm,
    actorRole: "operator",
    relayedAfter: gate.relayedAfter,
  });
}

async function storeFiling(ctx, spec) {
  if (String(spec.content).length > MAX_TEXT) throw httpError(400, "That filing is too long to seal here.", "SIZE");
  if (spec.content.includes("\0")) throw httpError(400, "Paste the reply as text.", "TEXT");
  const sealed = await sealText(ctx.env.BALLOT_SEAL_KEY, spec.ballot.id, spec.content);
  const relayedAt = ctx.now.toISOString();
  await ctx.store.insertSubmission({
    ballot_pk: spec.ballot.id,
    seat_no: spec.seatNo,
    kind: spec.kind,
    intake_path: spec.intake,
    ciphertext: sealed.ciphertext,
    content_hash: sealed.content_hash,
    receipt_code: sealed.receipt_code,
    member_filed_at_utc: spec.memberFiledAt,
    member_filed_source: spec.source,
    relayed_at_utc: relayedAt,
    relayed_after_deadline: spec.relayedAfter ?? isClosed(spec.ballot, ctx.now),
    confirm_state: spec.confirm,
  });
  await ctx.store.audit({
    at: relayedAt,
    actor_role: spec.actorRole,
    actor_email: spec.actorRole === "operator" ? (ctx.operatorEmail || null) : null,
    actor_seat: spec.actorRole === "seat" ? spec.seatNo : null,
    ballot_pk: spec.ballot.id,
    seat_no: spec.seatNo,
    action: "submission_sealed",
    hash_ref: sealed.content_hash,
  });
  const subs = await ctx.store.submissionsMeta(spec.ballot.id);
  const n = new Set(subs.map((row) => row.seat_no)).size;
  return {
    ...sealed,
    sealed_text: sealed.content,
    member_filed_at_utc: spec.memberFiledAt,
    relayed_at_utc: relayedAt,
    received: receivedLine(n),
  };
}

async function createBallot(ctx, data) {
  const ballotId = String(data.ballot_id || "").trim();
  const revision = String(data.revision || "").trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,40}$/.test(ballotId)) throw httpError(400, "Use a ballot ID of letters, numbers, and hyphens.", "BALLOT");
  if (!/^r[1-9][0-9]{0,2}$/.test(revision)) throw httpError(400, "A revision looks like r1.", "BALLOT");
  const title = String(data.title || "").trim();
  if (!title || title.length > 160) throw httpError(400, "Give the ballot a title.", "BALLOT");
  const proposal = String(data.proposal_md || data.proposal || "");
  if (proposal.length > 20000) throw httpError(400, "The proposal is too long.", "BALLOT");
  const deadline = denverLocalToUtc(data.deadline || data.deadline_local);
  const grace = Number(data.relay_grace_hours ?? 72);
  if (!Number.isInteger(grace) || grace < 0 || grace > 168) throw httpError(400, "The relay window is a whole number of hours, up to 168.", "BALLOT");
  const questions = Array.isArray(data.questions) ? data.questions : parseQuestionBlock(data.questions || data.question_block || "");
  if (Array.isArray(data.questions)) {
    for (const question of questions) {
      if (!question.q_no || !question.text_md || !question.kind) throw httpError(400, "Each question needs a number, a kind, and the question itself.", "BALLOT");
    }
  }
  const roster = await ctx.store.latestRoster();
  if (!roster) throw httpError(500, "The roster is missing.", "ROSTER");
  const replaces = String(data.replaces_revision || "").trim();
  let id;
  try {
    id = await ctx.store.createBallot({
      ballot_id: ballotId,
      revision,
      title,
      proposal_md: proposal,
      deadline_at_utc: deadline,
      relay_grace_hours: grace,
      roster_version_id: roster.id,
      first_counter_seat: counterSeat(data.first_counter_seat, 1),
      second_counter_seat: counterSeat(data.second_counter_seat, 14),
      fallback_second_counter_seat: counterSeat(data.fallback_second_counter_seat, 2),
      second_count_cutoff_at_utc: data.second_count_cutoff ? denverLocalToUtc(data.second_count_cutoff) : null,
      created_at_utc: ctx.now.toISOString(),
    }, questions);
  } catch (err) {
    if (String(err.message || "").includes("UNIQUE")) throw httpError(409, "That ballot and revision already exist.", "UNIQUE");
    throw err;
  }
  if (replaces) await ctx.store.markSuperseded(ballotId, replaces, revision);
  await operatorAudit(ctx, { at: ctx.now.toISOString(), actor_role: "operator", ballot_pk: id, action: "ballot_created" });
  return id;
}

async function saveRoster(ctx, data) {
  const seats = [];
  for (let n = 1; n <= SEAT_COUNT; n++) {
    const name = String(data[`name_${n}`] || "").trim();
    if (!name || name.length > 80) throw httpError(400, "Every seat needs a name.", "ROSTER");
    seats.push({ seat_no: n, member_name: name });
  }
  const id = await ctx.store.insertRoster("Roster saved by the operator.", seats, ctx.now.toISOString());
  await operatorAudit(ctx, { at: ctx.now.toISOString(), actor_role: "operator", action: "roster_saved", hash_ref: String(id) });
}

async function saveToken(ctx, data) {
  const seatNo = seatNumber(data.seat_no);
  const hash = String(data.token_hash || "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hash)) {
    throw httpError(400, "Paste the hash from the operator script, not the seat link.", "TOKEN");
  }
  if (data.revoke_older === "1" || data.revoke_older === true) await ctx.store.revokeSeat(seatNo, ctx.now.toISOString());
  try {
    await ctx.store.insertToken(seatNo, hash, ctx.now.toISOString());
  } catch (err) {
    if (String(err.message || "").includes("UNIQUE")) throw httpError(409, "That hash is already saved.", "UNIQUE");
    throw err;
  }
  await operatorAudit(ctx, { at: ctx.now.toISOString(), actor_role: "operator", seat_no: seatNo, action: "seat_link_saved", hash_ref: hash });
}

async function operatorBallotData(ctx, id) {
  const ballot = await mustBallot(ctx, id);
  const questions = await ctx.store.questions(ballot.id);
  const roster = await ctx.store.rosterSeats(ballot.roster_version_id);
  const published = Boolean(ballot.published_at_utc);
  const built = await assembleLines(ctx, ballot, questions, roster, { reveal: published ? "sheet" : false });
  const latest = await ctx.store.latestSecondCount(ballot.id);
  const stale = Boolean(latest && built.subs.some((row) => row.relayed_at_utc > latest.entered_at_utc));
  let countState = "waiting";
  if (published) countState = "published";
  else if (latest && !stale && latest.matches) countState = "match";
  else if (latest && !stale && !latest.matches) countState = "mismatch";
  else if (stale) countState = "stale";
  return {
    ballot: { ...ballot, deadline_label: formatPair(ballot.deadline_at_utc), audit: await ctx.store.auditFor(ballot.id) },
    lines: built.lines,
    questions,
    roster,
    reveal: published,
    canPublish: countState === "match",
    countState,
    subs: built.subs,
    seal: ballot.ballot_seal_hash || null,
    now: ctx.now,
  };
}

function jsonBallot(view) {
  const showSheet = view.reveal === true || view.reveal === "sheet" || view.reveal === "full";
  return {
    id: view.ballot.id,
    ballot_id: view.ballot.ballot_id,
    revision: view.ballot.revision,
    title: view.ballot.title,
    deadline_mt: view.ballot.deadline_label,
    received: receivedLine(view.lines.filter((line) => line.received).length),
    closed: isClosed(view.ballot, view.now || new Date()),
    published: Boolean(view.ballot.published_at_utc),
    seats: view.lines.map((line) => visibleSeat(line, showSheet)),
  };
}

async function sheetFor(ctx, id, audience) {
  const ballot = await mustBallot(ctx, id);
  if (audience === "operator" && !ballot.published_at_utc) {
    throw httpError(403, "The sheet stays with the counters until the result is published.", "SEALED");
  }
  if (!isClosed(ballot, ctx.now)) throw httpError(403, "The sheet stays closed until the deadline.", "SEALED");
  const questions = await ctx.store.questions(ballot.id);
  const roster = await ctx.store.rosterSeats(ballot.roster_version_id);
  const built = await assembleLines(ctx, ballot, questions, roster, { reveal: "sheet" });
  return sheetMarkdown({
    ballot: { ...ballot, deadline_label: formatPair(ballot.deadline_at_utc) },
    questions,
    lines: built.lines,
    reveal: true,
  });
}

async function secondView(ctx, counter, token, id, extra = {}) {
  const view = await counterBallotData(ctx, id);
  if (!view.closed) throw httpError(403, "The sheet stays closed until the deadline.", "SEALED");
  if (counter.role !== "counter2") throw httpError(403, "The second count uses the second counter link.", "COUNTER");
  const received = view.lines.filter((line) => line.received).length;
  const ready = countReady(view.ballot, ctx.now, received);
  const latest = await ctx.store.latestSecondCount(id);
  const stale = Boolean(latest && view.subs.some((row) => row.relayed_at_utc > latest.entered_at_utc));
  const fallbackDue = Boolean(
    view.ballot.second_count_cutoff_at_utc
    && ctx.now.getTime() > new Date(view.ballot.second_count_cutoff_at_utc).getTime()
    && !(latest && latest.matches && !stale),
  );
  let revealTotals = null;
  if (latest && !stale && !extra.error) {
    revealTotals = {
      match: latest.matches,
      counter_label: latest.counter_label,
      auto: latest.auto_totals,
      sentences: sentencesFrom(latest.mismatches, view.questions),
      bars: barsFor(view.questions, latest.auto_totals),
      notice: relayNotice(view.lines),
    };
  }
  return secondPage({
    ballot: view.ballot,
    lines: view.lines,
    questions: view.questions,
    roster: view.roster,
    ready,
    revealTotals,
    stale,
    fallbackDue,
    error: extra.error || "",
    formAction: `/ballot-box/c/${token}/b/${id}/second`,
    sheetHref: `/ballot-box/c/${token}/b/${id}/sheet.md`,
  });
}

async function enterSecondCount(ctx, counter, id, data, { fromForm = false } = {}) {
  if (!counter || counter.role !== "counter2") throw httpError(403, "The second count uses the second counter link.", "COUNTER");
  const view = await counterBallotData(ctx, id);
  if (!view.closed) throw httpError(403, "The sheet stays closed until the deadline.", "SEALED");
  const received = view.lines.filter((line) => line.received).length;
  if (!countReady(view.ballot, ctx.now, received)) {
    throw httpError(403, "The second count waits until every seat is in, or the relay window ends.", "WAIT");
  }
  const counterLabel = String(data.counter_label || "").trim();
  if (!counterLabel || counterLabel.length > 80) throw httpError(400, "Enter your name for the record.", "COUNT");
  const raw = fromForm ? totalsFromForm(view.questions, data) : (data.totals || data);
  const checked = validateEnteredTotals(view.questions, raw);
  if (!checked.ok) throw httpError(400, checked.errors[0], "COUNT");
  const auto = tally(view.lines, view.questions);
  const compared = compareCounts(auto, checked.totals);
  await ctx.store.insertSecondCount({
    ballot_pk: id,
    counter_label: counterLabel,
    totals: checked.totals,
    auto_totals: auto,
    matches: compared.match,
    mismatches: compared.mismatches,
    note: String(data.note || "").slice(0, 2000),
    entered_at_utc: ctx.now.toISOString(),
  });
  await ctx.store.audit({
    at: ctx.now.toISOString(),
    actor_role: "counter2",
    ballot_pk: id,
    action: compared.match ? "second_count_matched" : "second_count_mismatch",
  });
  return {
    match: compared.match,
    mismatches: compared.mismatches.map((row) => ({
      question: row.question,
      field: row.field,
      box: row.auto,
      entered: row.entered,
    })),
    box_totals: auto,
    notice: relayNotice(view.lines),
  };
}

async function saveReading(ctx, id, data) {
  const ballot = await mustBallot(ctx, id);
  if (!isClosed(ballot, ctx.now)) throw httpError(403, "A reading waits until the deadline.", "SEALED");
  const questions = await ctx.store.questions(ballot.id);
  const submissionId = Number(data.submission_id);
  const subs = await ctx.store.submissionsMeta(ballot.id);
  const sub = subs.find((row) => Number(row.id) === submissionId && row.kind === "vote");
  if (!sub) throw httpError(400, "That filing is not on this ballot.", "READING");
  const pairs = questions.map((question) => {
    const value = String(data[`read_${question.q_no}`] || "").trim();
    if (question.kind === "choice") {
      if (value && !question.options.includes(value)) throw httpError(400, "Use one of the listed answers.", "READING");
      return { question_id: question.id, choice: value || null, free_text: null };
    }
    return { question_id: question.id, choice: null, free_text: value || null };
  });
  await ctx.store.saveReading(submissionId, pairs);
  await ctx.store.audit({
    at: ctx.now.toISOString(),
    actor_role: "counter1",
    ballot_pk: id,
    seat_no: sub.seat_no,
    action: "reading_recorded",
    hash_ref: sub.content_hash,
  });
}

async function confirmFiling(ctx, id, data) {
  const ballot = await mustBallot(ctx, id);
  const submissionId = Number(data.submission_id);
  const subs = await ctx.store.submissionsMeta(ballot.id);
  const sub = subs.find((row) => Number(row.id) === submissionId);
  if (!sub) throw httpError(400, "That filing is not on this ballot.", "CONFIRM");
  await ctx.store.setConfirm(submissionId, "confirmed");
  await operatorAudit(ctx, {
    at: ctx.now.toISOString(),
    actor_role: "operator",
    ballot_pk: id,
    seat_no: sub.seat_no,
    action: "confirm_recorded",
    hash_ref: sub.content_hash,
  });
}

async function loadCounter(ctx, token) {
  if (!/^[A-Za-z0-9_-]{40,80}$/.test(token)) throw httpError(404, "This counter link is not active.", "COUNTER");
  const row = await ctx.store.tokenByHash(await sha256Hex(token), ctx.now.toISOString());
  if (!row || (row.role !== "counter1" && row.role !== "counter2")) {
    throw httpError(404, "This counter link is not active.", "COUNTER");
  }
  return { role: row.role, seat_no: Number(row.seat_no) };
}

async function counterBallotData(ctx, id) {
  const ballot = await mustBallot(ctx, id);
  const closed = isClosed(ballot, ctx.now);
  const questions = await ctx.store.questions(ballot.id);
  const roster = await ctx.store.rosterSeats(ballot.roster_version_id);
  const built = await assembleLines(ctx, ballot, questions, roster, { reveal: closed ? "full" : false });
  let seal = ballot.ballot_seal_hash;
  if (closed && ctx.now.getTime() >= graceEndMs(ballot) && !seal) {
    seal = await ballotSeal(built.lines.map((line) => line.counted_hash).filter(Boolean));
    await ctx.store.setSeal(ballot.id, seal);
  }
  return {
    ballot: { ...ballot, deadline_label: formatPair(ballot.deadline_at_utc), ballot_seal_hash: seal || null },
    lines: built.lines,
    questions,
    roster,
    closed,
    subs: built.subs,
    now: ctx.now,
    reveal: closed ? "full" : false,
  };
}

async function publishBallot(ctx, id) {
  const ballot = await mustBallot(ctx, id);
  if (ballot.published_at_utc) throw httpError(409, "This result is already published.", "PUBLISH");
  const latest = await ctx.store.latestSecondCount(id);
  const subs = await ctx.store.submissionsMeta(id);
  const stale = Boolean(latest && subs.some((row) => row.relayed_at_utc > latest.entered_at_utc));
  if (!latest || stale || !latest.matches) {
    throw httpError(403, "Publish waits until the two counts match.", "PUBLISH");
  }
  await ctx.store.publish(id, ctx.now.toISOString());
  await operatorAudit(ctx, { at: ctx.now.toISOString(), actor_role: "operator", ballot_pk: id, action: "published" });
}

async function counterRoute(ctx) {
  const rest = ctx.path.slice("/ballot-box/c/".length);
  const parts = rest.split("/").filter(Boolean);
  const token = decodeURIComponent(parts[0] || "");
  const counter = await loadCounter(ctx, token);
  if (parts.length === 1 && ctx.request.method === "GET") {
    return html(200, counterHome({ counter, token, ballots: await counterBallotList(ctx) }));
  }
  if (parts[1] === "b" && parts[2]) {
    return counterBallotRoute(ctx, counter, token, Number(parts[2]), parts.slice(3));
  }
  throw httpError(404, "This page is not on the public site.", "NOT_FOUND");
}

async function counterApi(ctx) {
  const rest = ctx.path.slice("/api/ballot-box/counter/".length);
  const parts = rest.split("/").filter(Boolean);
  const counter = await loadCounter(ctx, decodeURIComponent(parts[0] || ""));
  if (parts[1] === "ballots" && parts[2] && !parts[3] && ctx.request.method === "GET") {
    const view = await counterBallotData(ctx, Number(parts[2]));
    if (!view.closed) {
      return json(200, {
        closed: false,
        received: receivedLine(view.lines.filter((line) => line.received).length),
        seats: view.lines.map((line) => visibleSeat(line, false)),
      });
    }
    return json(200, jsonBallot(view));
  }
  if (parts[1] === "ballots" && parts[3] === "sheet" && ctx.request.method === "GET") {
    const markdown = await sheetFor(ctx, Number(parts[2]), "counter");
    return new Response(markdown, { status: 200, headers: { "content-type": "text/markdown; charset=utf-8", ...SECURITY } });
  }
  if (parts[1] === "ballots" && parts[3] === "second-count" && ctx.request.method === "POST") {
    const body = await readBody(ctx.request);
    const result = await enterSecondCount(ctx, counter, Number(parts[2]), body.data || {});
    return json(200, result);
  }
  throw httpError(404, "This page is not on the public site.", "NOT_FOUND");
}

async function counterBallotList(ctx) {
  const ballots = await ctx.store.listBallots();
  const counts = new Map((await ctx.store.receivedCounts()).map((row) => [Number(row.ballot_pk), Number(row.n)]));
  return ballots.filter((ballot) => !ballot.superseded_by_revision).map((ballot) => ({
    id: ballot.id,
    ballot_id: ballot.ballot_id,
    revision: ballot.revision,
    title: ballot.title,
    deadline_label: formatPair(ballot.deadline_at_utc),
    received: receivedLine(counts.get(Number(ballot.id)) || 0),
    closed: isClosed(ballot, ctx.now),
  }));
}

async function counterBallotRoute(ctx, counter, token, id, tailParts) {
  const tail = tailParts.join("/");
  if (tail === "" && ctx.request.method === "GET") {
    const view = await counterBallotData(ctx, id);
    if (!view.closed) {
      return html(200, counterClosedWait({ ballot: view.ballot, token, received: receivedLine(view.lines.filter((line) => line.received).length) }));
    }
    if (counter.role === "counter2") return html(200, await secondView(ctx, counter, token, id));
    const totals = tally(view.lines, view.questions);
    return html(200, counterFirstPage({
      ...view,
      token,
      totals,
      bars: barsFor(view.questions, totals),
      notice: relayNotice(view.lines),
    }));
  }
  if (tail === "sheet.md" && ctx.request.method === "GET") {
    const markdown = await sheetFor(ctx, id, "counter");
    const ballot = await mustBallot(ctx, id);
    return new Response(markdown, {
      status: 200,
      headers: {
        "content-type": "text/markdown; charset=utf-8",
        "content-disposition": `attachment; filename="${ballot.ballot_id}-${ballot.revision}-sheet.md"`,
        ...SECURITY,
      },
    });
  }
  if (tail === "second" && ctx.request.method === "GET") {
    return html(200, await secondView(ctx, counter, token, id));
  }
  if (tail === "second" && ctx.request.method === "POST") {
    const body = await readBody(ctx.request);
    try {
      await enterSecondCount(ctx, counter, id, fieldsOf(body.data), { fromForm: true });
      return redirect(`/ballot-box/c/${token}/b/${id}/second`);
    } catch (err) {
      const safe = asSafe(err);
      if (safe.status >= 500 || safe.code === "SEALED") throw safe;
      return html(safe.status, await secondView(ctx, counter, token, id, { error: safe.message }));
    }
  }
  if (tail === "reading" && ctx.request.method === "POST") {
    if (counter.role !== "counter1") throw httpError(403, "A reading is recorded on the first counter link.", "COUNTER");
    const body = await readBody(ctx.request);
    await saveReading(ctx, id, fieldsOf(body.data));
    return redirect(`/ballot-box/c/${token}/b/${id}`);
  }
  throw httpError(404, "This page is not on the public site.", "NOT_FOUND");
}

async function assembleLines(ctx, ballot, questions, roster, { reveal }) {
  const full = reveal === "full" || reveal === true;
  const sheet = full || reveal === "sheet";
  if (sheet && !isClosed(ballot, ctx.now)) throw httpError(403, "Sealed until the deadline.", "SEALED");
  const subs = await ctx.store.submissionsMeta(ballot.id);
  const bySeat = new Map();
  for (const sub of subs) {
    if (!bySeat.has(sub.seat_no)) bySeat.set(sub.seat_no, []);
    bySeat.get(sub.seat_no).push(sub);
  }
  const draft = roster.map((seat) => {
    const list = bySeat.get(seat.seat_no) || [];
    const votePick = selectVote(list, ballot.deadline_at_utc);
    const work = selectWork(list);
    const shown = votePick.counted || votePick.current || work;
    return { seat, list, votePick, work, shown };
  });
  const texts = new Map();
  const answerMap = new Map();
  if (sheet) {
    const ids = [];
    for (const row of draft) {
      const vote = row.votePick.counted || row.votePick.current;
      if (vote) ids.push(vote.id);
      if (full && row.work) ids.push(row.work.id);
    }
    for (const item of await ctx.store.ciphertexts(ids)) {
      texts.set(item.id, await decryptContent(ctx.env.BALLOT_SEAL_KEY, ballot.id, item.ciphertext));
    }
    const voteIds = draft.map((row) => (row.votePick.counted || row.votePick.current)?.id).filter(Boolean);
    for (const answer of await ctx.store.answersFor(voteIds)) {
      if (!answerMap.has(answer.submission_id)) answerMap.set(answer.submission_id, {});
      answerMap.get(answer.submission_id)[answer.question_id] = answer;
    }
  }
  const lines = draft.map((row) => {
    const shown = row.shown;
    const vote = row.votePick.counted || row.votePick.current;
    let choices = null;
    if (sheet && vote) {
      const recorded = answerMap.get(vote.id);
      if (recorded) {
        choices = {};
        for (const question of questions) {
          const answer = recorded[question.id];
          choices[String(question.q_no)] = answer
            ? (question.kind === "free_text" ? (answer.free_text || "") : (answer.choice || ""))
            : "";
        }
      } else {
        choices = parseVoteLine(texts.get(vote.id) || "").choices;
      }
    }
    return {
      seat_no: Number(row.seat.seat_no),
      member_name: row.seat.member_name,
      received: row.list.length > 0,
      kind: shown?.kind || null,
      member_filed_at_utc: shown?.member_filed_at_utc || null,
      member_filed_source: shown?.member_filed_source || null,
      relayed_at_utc: shown?.relayed_at_utc || null,
      relayed_after_deadline: Number(shown?.relayed_after_deadline) === 1,
      receipt_code: shown?.receipt_code || null,
      content_hash: shown?.content_hash || null,
      counted_hash: row.votePick.counted?.content_hash || null,
      confirm_state: shown?.confirm_state || null,
      counted: Boolean(row.votePick.counted),
      reason: row.votePick.reason,
      choices,
      plain: full && vote ? texts.get(vote.id) || "" : null,
      work_receipt: row.work?.receipt_code || null,
      work_id: row.work?.id || null,
      work_text: full && row.work ? texts.get(row.work.id) || "" : null,
      submission_id: vote?.id || null,
      later_not_counted: Boolean(row.votePick.current && row.votePick.counted && row.votePick.current.id !== row.votePick.counted.id),
      filed_label: formatPair(shown?.member_filed_at_utc),
      relayed_label: shown ? formatPair(shown.relayed_at_utc) : "",
      needs_confirm: shown?.confirm_state === "pending",
    };
  });
  if (lines.length !== SEAT_COUNT) throw httpError(500, "This ballot does not have 20 seats.", "ROSTER");
  return { lines, subs };
}

async function ballotSummaries(ctx) {
  const ballots = await ctx.store.listBallots();
  const counts = new Map((await ctx.store.receivedCounts()).map((row) => [Number(row.ballot_pk), Number(row.n)]));
  return ballots.map((ballot) => ({
    id: ballot.id,
    ballot_id: ballot.ballot_id,
    revision: ballot.revision,
    title: ballot.title,
    deadline_label: formatPair(ballot.deadline_at_utc),
    received: receivedLine(counts.get(Number(ballot.id)) || 0),
    stateLabel: ballot.published_at_utc
      ? "Published"
      : ballot.superseded_by_revision
        ? `Replaced by ${ballot.superseded_by_revision}`
        : isClosed(ballot, ctx.now) ? "Closed" : "Open",
  }));
}

async function rosterView(ctx) {
  const roster = await ctx.store.latestRoster();
  const seats = roster ? await ctx.store.rosterSeats(roster.id) : [];
  return { note: roster?.note || "", seats };
}

async function mustBallot(ctx, id) {
  if (!Number.isInteger(id) || id < 1) throw httpError(404, "That ballot is not here.", "BALLOT");
  const ballot = await ctx.store.getBallot(id);
  if (!ballot) throw httpError(404, "That ballot is not here.", "BALLOT");
  return ballot;
}

function choicesFrom(questions, data) {
  const choices = {};
  const given = data.choices && typeof data.choices === "object" ? data.choices : null;
  for (const question of questions) {
    const raw = given ? given[String(question.q_no)] : field(data, `q${question.q_no}`);
    const value = String(raw ?? "").trim();
    if (value.includes("|") || /[\r\n]/.test(value)) {
      throw httpError(400, "An answer cannot contain a vertical bar or a line break.", "BALLOT");
    }
    if (question.kind === "choice" && value && !question.options.includes(value)) {
      throw httpError(400, `Question ${question.q_no} needs one of the listed answers.`, "BALLOT");
    }
    if (question.kind === "free_text" && value.length > 500) throw httpError(400, "Keep a line answer to 500 characters.", "BALLOT");
    choices[String(question.q_no)] = value;
  }
  if (questions.every((question) => !choices[String(question.q_no)])) {
    throw httpError(400, "Choose an answer before sealing.", "EMPTY");
  }
  return choices;
}

function totalsFromForm(questions, data) {
  const totals = {};
  for (const question of questions) {
    const fields = question.kind === "free_text" ? ["answered", "blank", "not_counted"] : [...question.options, "not_counted"];
    totals[String(question.q_no)] = {};
    for (const name of fields) totals[String(question.q_no)][name] = data[`t${question.q_no}_${name}`];
  }
  return totals;
}

function barsFor(questions, auto) {
  const bars = {};
  for (const question of questions) {
    const bar = evaluatePass(question, auto[String(question.q_no)] || {});
    if (bar) bars[String(question.q_no)] = bar;
  }
  return bars;
}

function publicQuestion(question) {
  return {
    q_no: question.q_no,
    kind: question.kind,
    text_md: question.text_md,
    options: question.options,
    bar: question.pass_bar_n ? `${question.pass_bar_n} of ${question.pass_bar_of} on ${question.pass_options.join(" or ")}` : null,
  };
}

async function filingText(body, data) {
  if (body.mode === "form" && typeof body.data?.get === "function") {
    const file = body.data.get("file");
    if (file && typeof file.text === "function" && Number(file.size || 0) > 0) {
      if (file.size > MAX_TEXT) throw httpError(400, "That file is too long to seal here.", "SIZE");
      return file.text();
    }
  }
  return field(data, "content");
}

function fieldsOf(data) {
  if (!data) return {};
  if (typeof data.get === "function") {
    const out = {};
    for (const [key, value] of data.entries()) {
      if (typeof value === "string") out[key] = value;
    }
    return out;
  }
  return data;
}

function field(data, name) {
  if (!data) return "";
  if (typeof data.get === "function") {
    const value = data.get(name);
    return typeof value === "string" ? value : "";
  }
  return data[name] == null ? "" : String(data[name]);
}

async function readBody(request) {
  const type = request.headers.get("content-type") || "";
  if (type.includes("application/json")) {
    try {
      return { mode: "json", data: await request.json() };
    } catch {
      throw httpError(400, "The request could not be read.", "BODY");
    }
  }
  if (type.includes("multipart/form-data")) return { mode: "form", data: await request.formData() };
  if (type.includes("application/x-www-form-urlencoded")) {
    return { mode: "form", data: new URLSearchParams(await request.text()) };
  }
  return { mode: "none", data: null };
}

function seatNumber(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > SEAT_COUNT) throw httpError(400, "Choose a seat from 1 to 20.", "SEAT");
  return n;
}

function counterSeat(value, fallback) {
  if (value == null || value === "") return fallback;
  return seatNumber(value);
}

function isoTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw httpError(400, "Enter the filing time in Mountain Time, or as a UTC time.", "TIME");
  return date.toISOString();
}

function sameOrigin(request) {
  const site = (request.headers.get("sec-fetch-site") || "").toLowerCase();
  if (site === "cross-site" || site === "same-site") return false;
  const origin = request.headers.get("origin");
  // A same-origin form can send Origin: null when the referrer is withheld.
  // Sec-Fetch-Site is set by the browser and cannot be forged from script.
  if (!origin || origin === "null") return site === "" || site === "same-origin" || site === "none";
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

function wantsJson(request) {
  return (request.headers.get("accept") || "").includes("application/json");
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

function httpError(status, message, code) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

function asSafe(err) {
  if (err?.status) return err;
  if (String(err?.message || "").includes("UNIQUE")) return httpError(409, "That record already exists.", "UNIQUE");
  console.error("ballot-box", err?.code || err?.name || "Error");
  return httpError(500, "This page could not be completed.", "INTERNAL");
}

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...SECURITY },
  });
}

function html(status, body) {
  return new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", ...SECURITY },
  });
}

function text(status, body) {
  return new Response(body, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", ...SECURITY },
  });
}

function redirect(location) {
  return new Response(null, { status: 303, headers: { location, ...SECURITY } });
}
