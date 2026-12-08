// Server-rendered pages. Palette matches public/corps-palette.css.
// No script, no outbound links, and no vote text unless the caller passes it.

import { choiceCell, labelField, mismatchSentence, receivedLine } from "./rules.mjs";

export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[ch]));
}

export function layout({ title, body, operator = false }) {
  const nav = operator
    ? `<nav class="nav"><a href="/ballot-box/op">Ballots</a><a href="/ballot-box/op/new">New ballot</a><a href="/ballot-box/op/roster">Roster</a></nav>`
    : "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex, nofollow" />
<title>${esc(title)}</title>
<style>
:root {
  --paper:#F6F0E6; --card:#FFF9F2; --deep:#EFE4D4;
  --ink:#2C241C; --soft:#4A4036; --muted:#5C5146;
  --clay:#8C3F32; --clay-deep:#6E2E26; --brass:#7A5524; --pine:#3D5346;
  --rule:rgba(44,36,28,.14);
}
* { box-sizing:border-box; }
html { color-scheme:light; }
body {
  margin:0; background:var(--paper); color:var(--ink);
  font:18px/1.55 "Iowan Old Style", Palatino, "Palatino Linotype", Georgia, serif;
}
main { max-width:920px; margin:0 auto; padding:28px 18px 80px; }
h1 { font-size:2rem; line-height:1.2; font-weight:600; margin:0 0 8px; }
h2 { font-size:1.35rem; margin:28px 0 8px; }
p { margin:0 0 12px; overflow-wrap:anywhere; }
td, pre, .muted { overflow-wrap:anywhere; }
.kicker { color:var(--brass); letter-spacing:.08em; text-transform:uppercase; font-size:.78rem; margin:0 0 8px; }
.muted { color:var(--muted); }
.nav { display:flex; gap:16px; flex-wrap:wrap; margin:0 0 22px; }
.nav a { color:var(--clay); }
a { color:var(--clay); }
a:hover { color:var(--clay-deep); }
.card { background:var(--card); border:1px solid var(--rule); border-radius:16px; padding:16px 18px; margin:0 0 16px; }
.received { font-weight:600; }
.flag { background:#F3E4DC; border:1px solid var(--clay); border-radius:12px; padding:12px 14px; margin:0 0 16px; }
.ok { background:#E7EFE8; border:1px solid var(--pine); border-radius:12px; padding:12px 14px; margin:0 0 16px; }
label { display:block; margin:12px 0 4px; color:var(--soft); }
input, textarea, select, button {
  font:inherit; color:var(--ink);
}
input[type="text"], input[type="number"], input[type="datetime-local"], textarea, select {
  width:100%; background:var(--card); border:1px solid var(--rule); border-radius:10px; padding:10px 12px;
}
textarea { min-height:140px; resize:vertical; }
button, .button {
  display:inline-block; background:var(--clay); color:#FFF9F2; text-decoration:none;
  border:0; border-radius:999px; padding:10px 18px; margin-top:12px; cursor:pointer;
}
button:hover, .button:hover { background:var(--clay-deep); }
fieldset { border:1px solid var(--rule); border-radius:12px; margin:0 0 12px; padding:8px 14px 12px; background:var(--card); }
legend { padding:0 6px; color:var(--brass); }
.choice { margin:6px 0; }
.sheet { overflow-x:auto; background:var(--card); border:1px solid var(--rule); border-radius:12px; }
table { width:100%; border-collapse:collapse; }
th, td { text-align:left; padding:8px 10px; border-bottom:1px solid var(--rule); vertical-align:top; font-size:16px; }
th { color:var(--brass); font-size:13px; font-weight:600; white-space:nowrap; }
pre { white-space:pre-wrap; word-break:break-word; background:var(--deep); padding:12px; border-radius:10px; }
:focus-visible { outline:2px solid var(--clay); outline-offset:2px; }
@media (max-width:640px) {
  h1 { font-size:1.6rem; }
  main { padding:18px 14px 64px; }
}
</style>
</head>
<body>
<main>
${nav}
${body}
</main>
</body>
</html>`;
}

export function seatPage({ seat, ballots, error = "" }) {
  const blocks = ballots.length
    ? ballots.map((ballot) => seatBallot(seat, ballot)).join("")
    : `<p>There is no open ballot for this seat right now.</p>`;
  const body = `
    <p class="kicker">Ballot box</p>
    <h1>Seat ${esc(seat.seat_no)} · ${esc(seat.member_name)}</h1>
    <p>File a vote, or file a work note. The words are sealed. Until the deadline, this page keeps only your receipt.</p>
    ${error ? `<p class="flag">${esc(error)}</p>` : ""}
    ${blocks}`;
  return layout({ title: `Seat ${seat.seat_no}`, body });
}

function seatBallot(seat, ballot) {
  const filing = ballot.own
    ? `<div class="card">
        <p class="received">${esc(ballot.received)}</p>
        <p>Your receipt <strong>${esc(ballot.own.receipt_code)}</strong></p>
        <p class="muted">Full fingerprint ${esc(ballot.own.content_hash)}</p>
        <p>Filed ${esc(ballot.own.filed_label)}. Relayed ${esc(ballot.own.relayed_label)}.</p>
        ${ballot.own.your_text ? `<p>The deadline has passed. These are your sealed words.</p><pre>${esc(ballot.own.your_text)}</pre>` : `<p>The words stay off this page until the deadline. A later vote replaces this vote for the count. A work note does not replace a vote.</p>`}
      </div>`
    : `<p class="received">${esc(ballot.received)}</p>`;
  return `<section class="card">
    <p class="kicker">${esc(ballot.ballot_id)} ${esc(ballot.revision)}</p>
    <h2>${esc(ballot.title)}</h2>
    <p>Deadline ${esc(ballot.deadline_label)}</p>
    ${filing}
    ${ballot.proposal_md ? `<pre>${esc(ballot.proposal_md)}</pre>` : ""}
    ${ballot.accepting ? seatForms(seat, ballot) : ""}
  </section>`;
}

function seatForms(seat, ballot) {
  return `<form method="post" action="/ballot-box/s/${esc(seat.token)}" autocomplete="off">
      <input type="hidden" name="ballot_pk" value="${esc(ballot.id)}" />
      <input type="hidden" name="kind" value="vote" />
      ${ballot.questions.map(questionFields).join("")}
      <button type="submit">Submit and seal</button>
    </form>
    <form method="post" action="/ballot-box/s/${esc(seat.token)}" autocomplete="off">
      <input type="hidden" name="ballot_pk" value="${esc(ballot.id)}" />
      <input type="hidden" name="kind" value="work" />
      <label for="work-${esc(ballot.id)}">Work note</label>
      <textarea id="work-${esc(ballot.id)}" name="content" spellcheck="true"></textarea>
      <p class="muted">A work note is sealed as you typed it. Line breaks are stored as LF. Nothing else is changed.</p>
      <button type="submit">Seal the work note</button>
    </form>`;
}

function questionFields(question) {
  if (question.kind === "free_text") {
    return `<label for="q${esc(question.q_no)}">Q${esc(question.q_no)}. ${esc(question.text_md)}</label>
      <input id="q${esc(question.q_no)}" name="q${esc(question.q_no)}" type="text" maxlength="500" />`;
  }
  const bar = question.pass_bar_n
    ? `<p class="muted">The bar: ${esc(question.pass_bar_n)} of ${esc(question.pass_bar_of)} on ${esc(question.pass_options.join(" or "))}.</p>`
    : "";
  const options = question.options.map((opt) => `
    <label class="choice"><input type="radio" name="q${esc(question.q_no)}" value="${esc(opt)}" /> ${esc(opt)}</label>`).join("");
  return `<fieldset>
    <legend>Q${esc(question.q_no)}. ${esc(question.text_md)}</legend>
    ${bar}
    ${options}
  </fieldset>`;
}

export function sealedEcho({ seat, received, receipt, content, filedLabel }) {
  const body = `
    <p class="kicker">Sealed</p>
    <h1>${esc(received)}</h1>
    <div class="ok">
      <p>Seat ${esc(seat.seat_no)} · ${esc(seat.member_name)}</p>
      <p>Receipt <strong>${esc(receipt.receipt_code)}</strong></p>
      <p class="muted">Full fingerprint ${esc(receipt.content_hash)}</p>
      <p>Filed and relayed ${esc(filedLabel)}.</p>
    </div>
    <p>These are the exact words that were sealed. Copy them if you want to check the receipt later. A vote is one line: seat, each answer, and the seat name. A work note keeps your line breaks as LF.</p>
    <pre>${esc(content)}</pre>
    <p class="muted">Refreshing this page may file again.</p>
    <p><a class="button" href="/ballot-box/s/${esc(seat.token)}">Back to the ballot</a></p>`;
  return layout({ title: "Receipt", body });
}

export function operatorHome({ ballots, error = "" }) {
  const rows = ballots.map((ballot) => `<tr>
    <td><a href="/ballot-box/op/b/${esc(ballot.id)}">${esc(ballot.ballot_id)} ${esc(ballot.revision)}</a></td>
    <td>${esc(ballot.title)}</td>
    <td>${esc(ballot.deadline_label)}</td>
    <td>${esc(ballot.stateLabel)}</td>
    <td>${esc(ballot.received)}</td>
  </tr>`).join("");
  const body = `
    <p class="kicker">Ballot box</p>
    <h1>Ballots</h1>
    <p>A filing shows as received, with the time and the receipt. The words stay hidden until the deadline.</p>
    ${error ? `<p class="flag">${esc(error)}</p>` : ""}
    <div class="sheet"><table>
      <thead><tr><th>Ballot</th><th>Title</th><th>Deadline</th><th>State</th><th>Received</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="5">No ballots yet.</td></tr>`}</tbody>
    </table></div>`;
  return layout({ title: "Ballots", operator: true, body });
}

export function newBallotPage({ error = "", draft = {} }) {
  const body = `
    <p class="kicker">New ballot</p>
    <h1>Open a ballot</h1>
    <p>The deadline is Mountain Time. Pacific Time is shown beside it after you save.</p>
    ${error ? `<p class="flag">${esc(error)}</p>` : ""}
    <form method="post" action="/ballot-box/op/new" autocomplete="off">
      <label for="ballot_id">Ballot ID</label>
      <input id="ballot_id" name="ballot_id" type="text" required value="${esc(draft.ballot_id || "")}" />
      <label for="revision">Revision</label>
      <input id="revision" name="revision" type="text" required value="${esc(draft.revision || "r1")}" />
      <label for="replaces_revision">Replaces revision</label>
      <input id="replaces_revision" name="replaces_revision" type="text" value="${esc(draft.replaces_revision || "")}" />
      <label for="title">Title</label>
      <input id="title" name="title" type="text" required value="${esc(draft.title || "")}" />
      <label for="deadline">Deadline, Mountain Time</label>
      <input id="deadline" name="deadline" type="datetime-local" required value="${esc(draft.deadline || "")}" />
      <label for="relay_grace_hours">Relay window, hours</label>
      <input id="relay_grace_hours" name="relay_grace_hours" type="number" min="0" max="168" value="${esc(draft.relay_grace_hours ?? 72)}" />
      <label for="second_count_cutoff">Second-count cutoff, Mountain Time</label>
      <input id="second_count_cutoff" name="second_count_cutoff" type="datetime-local" value="${esc(draft.second_count_cutoff || "")}" />
      <label for="first_counter_seat">First counter seat</label>
      <input id="first_counter_seat" name="first_counter_seat" type="number" min="1" max="20" value="${esc(draft.first_counter_seat ?? 1)}" />
      <label for="second_counter_seat">Second counter seat</label>
      <input id="second_counter_seat" name="second_counter_seat" type="number" min="1" max="20" value="${esc(draft.second_counter_seat ?? 14)}" />
      <label for="fallback_second_counter_seat">Fallback seat</label>
      <input id="fallback_second_counter_seat" name="fallback_second_counter_seat" type="number" min="1" max="20" value="${esc(draft.fallback_second_counter_seat ?? 2)}" />
      <label for="proposal_md">Proposal</label>
      <textarea id="proposal_md" name="proposal_md">${esc(draft.proposal_md || "")}</textarea>
      <label for="questions">Questions</label>
      <textarea id="questions" name="questions" required>${esc(draft.questions || "Q1 | choice | Which frame should the reading room use? | A, B | 11 of 20 counting A, B\nQ2 | line | One sentence on why |")}</textarea>
      <p class="muted">One question on each line: number, choice or line, the question, the letters, then an optional bar such as 11 of 20 counting A, B.</p>
      <button type="submit">Open the ballot</button>
    </form>`;
  return layout({ title: "New ballot", operator: true, body });
}

export function rosterPage({ roster, error = "", saved = false }) {
  const fields = roster.seats.map((seat) => `
    <label for="name_${esc(seat.seat_no)}">Seat ${esc(seat.seat_no)}</label>
    <input id="name_${esc(seat.seat_no)}" name="name_${esc(seat.seat_no)}" type="text" required value="${esc(seat.member_name)}" />`).join("");
  const body = `
    <p class="kicker">Roster</p>
    <h1>Twenty seats</h1>
    <p>${esc(roster.note)}</p>
    ${saved ? `<p class="ok">Saved. New ballots use this roster. Ballots already opened keep the roster they started with.</p>` : ""}
    ${error ? `<p class="flag">${esc(error)}</p>` : ""}
    <form method="post" action="/ballot-box/op/roster">
      ${fields}
      <button type="submit">Save a new roster</button>
    </form>
    <h2>Seat link</h2>
    <p>Paste the hash from the operator script. This page does not take the link itself.</p>
    <form method="post" action="/ballot-box/op/tokens">
      <label for="seat_no">Seat</label>
      <input id="seat_no" name="seat_no" type="number" min="1" max="20" required />
      <label for="token_hash">Hash</label>
      <input id="token_hash" name="token_hash" type="text" required spellcheck="false" />
      <label class="choice"><input type="checkbox" name="revoke_older" value="1" /> Revoke this seat’s older links</label>
      <button type="submit">Save the hash</button>
    </form>
    <form method="post" action="/ballot-box/op/tokens/revoke">
      <label for="revoke_seat">Revoke every link for seat</label>
      <input id="revoke_seat" name="seat_no" type="number" min="1" max="20" required />
      <button type="submit">Revoke</button>
    </form>`;
  return layout({ title: "Roster", operator: true, body });
}

function countNote(countState) {
  if (countState === "match") return `<p class="ok">The two counts match. You can publish the result.</p>`;
  if (countState === "mismatch") return `<p class="flag">The counts do not match yet.</p>`;
  if (countState === "stale") return `<p class="flag">A filing arrived after the last second count.</p>`;
  if (countState === "published") return `<p class="ok">This result is published.</p>`;
  return "";
}

export function ballotPage({ ballot, lines, questions, roster, reveal, error = "", notice = "", canPublish = false, countState = "" }) {
  const headers = ["Seat", "Member", "State", "Filed", "Relayed", "Receipt"];
  if (reveal) headers.push(...questions.map((q) => `Q${q.q_no}`));
  const rows = lines.map((line) => {
    const cells = [
      line.seat_no,
      line.member_name,
      lineState(line),
      line.filed_label || "not recorded",
      line.received ? line.relayed_label : "",
      line.receipt_code || "",
    ];
    if (reveal) cells.push(...questions.map((q) => choiceCell(line, q)));
    return `<tr>${cells.map((cell) => `<td>${esc(cell)}</td>`).join("")}</tr>`;
  }).join("");
  const counters = `First count: ${esc(nameOf(roster, ballot.first_counter_seat))}. Second count: ${esc(nameOf(roster, ballot.second_counter_seat))}. Fallback: ${esc(nameOf(roster, ballot.fallback_second_counter_seat))}.`;
  const body = `
    <p class="kicker">${esc(ballot.ballot_id)} ${esc(ballot.revision)}</p>
    <h1>${esc(ballot.title)}</h1>
    <p class="received">${esc(receivedLine(lines.filter((line) => line.received).length))}</p>
    <p>Deadline ${esc(ballot.deadline_label)}</p>
    <p>${counters}</p>
    ${ballot.superseded_by_revision ? `<p class="flag">Replaced by ${esc(ballot.superseded_by_revision)}.</p>` : ""}
    ${notice ? `<p class="ok">${esc(notice)}</p>` : ""}
    ${error ? `<p class="flag">${esc(error)}</p>` : ""}
    ${reveal
      ? `<p><a href="/ballot-box/op/b/${esc(ballot.id)}/sheet.md">Download the 20-line sheet</a></p>`
      : `<p>The words stay with the counters until the result is published. This page shows who has filed, when, and the receipt.</p>`}
    ${countNote(countState)}
    ${canPublish ? `<form method="post" action="/ballot-box/op/b/${esc(ballot.id)}/publish"><button type="submit">Publish the result</button></form>` : ""}
    <div class="sheet"><table>
      <thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    ${relayForm(ballot, roster)}
    ${confirmForm(ballot, lines)}
    ${auditBlock(ballot.audit || [])}`;
  return layout({ title: ballot.ballot_id, operator: true, body });
}

function lineState(line) {
  if (!line.received) return "Not yet";
  if (line.needs_confirm || line.confirm_state === "pending") return "Needs CONFIRM";
  if (line.reason === "timing_to_confirm") return "Timing to confirm";
  if (line.reason === "filed_after_deadline") return "Filed after the deadline";
  if (line.counted) return "In the count";
  if (line.kind === "work") return "Work note";
  return "Received";
}

function nameOf(roster, seatNo) {
  const seat = roster.find((row) => Number(row.seat_no) === Number(seatNo));
  return seat ? `${seat.member_name}, seat ${seat.seat_no}` : "not set";
}

function relayForm(ballot, roster) {
  if (ballot.superseded_by_revision) return "";
  const options = roster.map((seat) => `<option value="${esc(seat.seat_no)}">${esc(seat.seat_no)} · ${esc(seat.member_name)}</option>`).join("");
  return `<h2>Relay a filing</h2>
    <p>Paste the reply as it was written. The member’s filing time and the relay time are kept apart.</p>
    <form method="post" action="/ballot-box/op/b/${esc(ballot.id)}/relay" enctype="multipart/form-data" autocomplete="off">
      <label for="seat_no">Seat</label>
      <select id="seat_no" name="seat_no">${options}</select>
      <label for="kind">Kind</label>
      <select id="kind" name="kind"><option value="vote">Vote</option><option value="work">Work note</option></select>
      <label for="content">Reply</label>
      <textarea id="content" name="content"></textarea>
      <label for="file">Or a text file</label>
      <input id="file" name="file" type="file" accept=".md,.txt,.markdown,text/plain,text/markdown" />
      <label for="member_filed_local">Member filing time, Mountain Time</label>
      <input id="member_filed_local" name="member_filed_local" type="datetime-local" />
      <label for="member_filed_source">Where that time comes from</label>
      <select id="member_filed_source" name="member_filed_source">
        <option value="unknown">Not recorded</option>
        <option value="file">File time</option>
        <option value="chat">Chat time</option>
        <option value="statement">They stated the time</option>
      </select>
      <label class="choice"><input type="checkbox" name="needs_confirm" value="1" /> This reply still needs CONFIRM</label>
      <button type="submit">Submit and seal</button>
    </form>`;
}

function sealedWords(lines) {
  const rows = lines.filter((line) => line.plain);
  if (!rows.length) return "";
  return `<h2>Sealed words</h2>${rows.map((line) => `<section class="card">
      <p>Seat ${esc(line.seat_no)} · ${esc(line.member_name)} · receipt ${esc(line.receipt_code || "")}</p>
      <pre>${esc(line.plain)}</pre>
    </section>`).join("")}`;
}

function workNotes(lines) {
  const notes = lines.filter((line) => line.work_text);
  if (!notes.length) return "";
  return `<h2>Work notes</h2>${notes.map((line) => `<section class="card">
      <p>Seat ${esc(line.seat_no)} · ${esc(line.member_name)}</p>
      <p>Receipt ${esc(line.work_receipt || "")}</p>
      <pre>${esc(line.work_text)}</pre>
    </section>`).join("")}`;
}

function confirmForm(ballot, lines) {
  const votes = lines.filter((line) => line.submission_id);
  if (!votes.length) return "";
  const seats = votes.map((line) => `<option value="${esc(line.submission_id)}">${esc(line.seat_no)} · ${esc(line.member_name)}</option>`).join("");
  return `<h2>CONFIRM</h2>
    <form method="post" action="/ballot-box/op/b/${esc(ballot.id)}/confirm">
      <label for="confirm_id">Mark CONFIRM received</label>
      <select id="confirm_id" name="submission_id">${seats}</select>
      <button type="submit">CONFIRM is in</button>
    </form>`;
}

function readingForm(ballot, lines, questions, action) {
  const votes = lines.filter((line) => line.submission_id);
  if (!votes.length) return "";
  const seats = votes.map((line) => `<option value="${esc(line.submission_id)}">${esc(line.seat_no)} · ${esc(line.member_name)}</option>`).join("");
  const fields = questions.map((question) => {
    if (question.kind === "free_text") {
      return `<label for="read_${esc(question.q_no)}">Q${esc(question.q_no)} line</label>
        <input id="read_${esc(question.q_no)}" name="read_${esc(question.q_no)}" type="text" />`;
    }
    const opts = [`<option value="">Needs reading</option>`]
      .concat(question.options.map((opt) => `<option value="${esc(opt)}">${esc(opt)}</option>`))
      .join("");
    return `<label for="read_${esc(question.q_no)}">Q${esc(question.q_no)}</label>
      <select id="read_${esc(question.q_no)}" name="read_${esc(question.q_no)}">${opts}</select>`;
  }).join("");
  return `<h2>Record a reading</h2>
    <p>Use this when a pasted reply is not already a clean vote line. This is open only after the deadline.</p>
    <form method="post" action="${esc(action)}">
      <label for="submission_id">Seat filing</label>
      <select id="submission_id" name="submission_id">${seats}</select>
      ${fields}
      <button type="submit">Save the reading</button>
    </form>`;
}

export function counterHome({ counter, token, ballots }) {
  const who = counter.role === "counter1" ? "First count" : "Second count";
  const rows = ballots.map((ballot) => `<tr>
    <td>${ballot.closed ? `<a href="/ballot-box/c/${esc(token)}/b/${esc(ballot.id)}">${esc(ballot.ballot_id)} ${esc(ballot.revision)}</a>` : `${esc(ballot.ballot_id)} ${esc(ballot.revision)}`}</td>
    <td>${esc(ballot.title)}</td>
    <td>${esc(ballot.deadline_label)}</td>
    <td>${esc(ballot.received)}</td>
    <td>${ballot.closed ? "Open for counting" : "Opens at the deadline"}</td>
  </tr>`).join("");
  return layout({
    title: who,
    body: `<p class="kicker">${esc(who)}</p><h1>Ballots</h1><div class="sheet"><table>
      <thead><tr><th>Ballot</th><th>Title</th><th>Deadline</th><th>Received</th><th>Count</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="5">No ballots yet.</td></tr>`}</tbody>
    </table></div>`,
  });
}

export function counterClosedWait({ ballot, token, received }) {
  return layout({
    title: ballot.ballot_id,
    body: `<p class="kicker">${esc(ballot.ballot_id)} ${esc(ballot.revision)}</p>
      <h1>${esc(ballot.title)}</h1>
      <p class="received">${esc(received)}</p>
      <p>Deadline ${esc(ballot.deadline_label)}</p>
      <p>This count opens at the deadline.</p>
      <p><a href="/ballot-box/c/${esc(token)}">All ballots</a></p>`,
  });
}

export function counterFirstPage({ ballot, lines, questions, roster, token, totals, bars, notice }) {
  const headers = ["Seat", "Member", "Filed", "Relayed", "Receipt", ...questions.map((q) => `Q${q.q_no}`)];
  const rows = lines.map((line) => {
    const cells = [line.seat_no, line.member_name, line.filed_label, line.relayed_label, line.receipt_code || "", ...questions.map((q) => choiceCell(line, q))];
    return `<tr>${cells.map((cell) => `<td>${esc(cell)}</td>`).join("")}</tr>`;
  }).join("");
  const tally = questions.map((question) => {
    const bucket = totals[String(question.q_no)] || {};
    const bits = Object.entries(bucket).map(([key, n]) => `${labelField(key)} ${n}`).join(", ");
    const bar = bars[String(question.q_no)];
    const barText = bar ? ` The bar is ${bar.bar} of ${bar.of} on ${bar.options.join(" or ")}. Counted ${bar.n}. The bar is ${bar.pass ? "met" : "not met"}.` : "";
    return `<p>Question ${esc(question.q_no)}: the box counted ${esc(bits)}.${esc(barText)}</p>`;
  }).join("");
  return layout({
    title: `First count ${ballot.ballot_id}`,
    body: `<p class="kicker">First count</p>
      <h1>${esc(ballot.ballot_id)} ${esc(ballot.revision)}</h1>
      <p>${esc(ballot.title)}</p>
      <p>Deadline ${esc(ballot.deadline_label)}</p>
      <p>First counter: ${esc(nameOf(roster, ballot.first_counter_seat))}.</p>
      ${notice ? `<p>${esc(notice)}</p>` : ""}
      <div id="box-totals">${tally}</div>
      <p><a href="/ballot-box/c/${esc(token)}/b/${esc(ballot.id)}/sheet.md">Download the 20-line sheet</a></p>
      <div class="sheet"><table>
        <thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      ${sealedWords(lines)}
      ${workNotes(lines)}
      ${readingForm(ballot, lines, questions, `/ballot-box/c/${token}/b/${ballot.id}/reading`)}
      <p><a href="/ballot-box/c/${esc(token)}">All ballots</a></p>`,
  });
}

function auditBlock(events) {
  if (!events.length) return "";
  const rows = events.map((event) => `<tr>
    <td>${esc(event.at_utc)}</td>
    <td>${esc(event.action)}</td>
    <td>${esc(event.actor_role)}</td>
    <td>${esc(event.actor_email || "")}</td>
    <td>${esc(event.seat_no ?? "")}</td>
    <td>${esc(event.hash_ref || "")}</td>
  </tr>`).join("");
  return `<h2>Record of actions</h2>
    <div class="sheet"><table>
      <thead><tr><th>Time (UTC)</th><th>Action</th><th>Role</th><th>Email</th><th>Seat</th><th>Fingerprint</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
}

export function secondPage({ ballot, lines, questions, roster, ready, revealTotals = null, error = "", stale = false, fallbackDue = false, formAction, sheetHref }) {
  const headers = ["Seat", "Member", "Filed", "Relayed", "Receipt", ...questions.map((q) => `Q${q.q_no}`)];
  const rows = lines.map((line) => {
    const cells = [line.seat_no, line.member_name, line.filed_label, line.relayed_label, line.receipt_code || "", ...questions.map((q) => choiceCell(line, q))];
    return `<tr>${cells.map((cell) => `<td>${esc(cell)}</td>`).join("")}</tr>`;
  }).join("");
  const form = ready && !revealTotals
    ? secondForm(ballot, questions, formAction)
    : ready
      ? `<p class="muted">A second count is already entered. Entering another one replaces it as the latest count.</p>${secondForm(ballot, questions, formAction)}`
      : `<p class="flag">The second count waits until the deadline has passed and either all 20 seats are in or the relay window has ended. That way an on-time filing is not left out.</p>`;
  const body = `
    <p class="kicker">Second count</p>
    <h1>${esc(ballot.ballot_id)} ${esc(ballot.revision)}</h1>
    <p>${esc(ballot.title)}</p>
    <p>Deadline ${esc(ballot.deadline_label)}</p>
    <p>Second counter: ${esc(nameOf(roster, ballot.second_counter_seat))}. Fallback: ${esc(nameOf(roster, ballot.fallback_second_counter_seat))}.</p>
    ${fallbackDue ? `<p class="flag">The cutoff has passed. The fallback counter may enter this count.</p>` : ""}
    ${stale ? `<p class="flag">A filing arrived after the last second count. Enter the count again.</p>` : ""}
    ${error ? `<p class="flag">${esc(error)}</p>` : ""}
    ${revealTotals ? totalsBlock(revealTotals, questions) : `<p>Count from the twenty lines. The box will show its own totals only after you enter yours.</p>`}
    <p><a href="${esc(sheetHref)}">Download the 20-line sheet</a></p>
    <div class="sheet"><table>
      <thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    ${form}
    <p><a href="/ballot-box/op/b/${esc(ballot.id)}">Back to the ballot</a></p>`;
  return layout({ title: "Second count", operator: true, body });
}

function secondForm(ballot, questions, action) {
  const blocks = questions.map((question) => {
    const fields = question.kind === "free_text"
      ? ["answered", "blank", "not_counted"]
      : [...question.options, "not_counted"];
    const inputs = fields.map((field) => `
      <label for="t${esc(question.q_no)}_${esc(field)}">${esc(labelField(field))}</label>
      <input id="t${esc(question.q_no)}_${esc(field)}" name="t${esc(question.q_no)}_${esc(field)}" type="number" min="0" max="20" required />`).join("");
    return `<fieldset><legend>Q${esc(question.q_no)}. ${esc(question.text_md)}</legend>${inputs}</fieldset>`;
  }).join("");
  return `<form method="post" action="${esc(action)}" autocomplete="off">
    <label for="counter_label">Your name for the record</label>
    <input id="counter_label" name="counter_label" type="text" required />
    ${blocks}
    <label for="note">Note</label>
    <textarea id="note" name="note"></textarea>
    <button type="submit">Compare the counts</button>
  </form>`;
}

function totalsBlock(reveal, questions) {
  const banner = reveal.match
    ? `<div class="ok" id="box-totals"><p>The counts match. This is the second-count sign-off.</p><p>Entered by ${esc(reveal.counter_label)}.</p></div>`
    : `<div class="flag" id="box-totals"><p>The counts do not match.</p><ul>${reveal.sentences.map((s) => `<li>${esc(s)}</li>`).join("")}</ul></div>`;
  const rows = questions.map((question) => {
    const bucket = reveal.auto[String(question.q_no)] || {};
    const bits = Object.entries(bucket).map(([key, n]) => `${labelField(key)} ${n}`).join(", ");
    const bar = reveal.bars[String(question.q_no)];
    const barText = bar
      ? ` The bar is ${bar.bar} of ${bar.of} on ${bar.options.join(" or ")}. Counted ${bar.n}. The bar is ${bar.pass ? "met" : "not met"}.`
      : "";
    return `<p>Question ${esc(question.q_no)}: the box counted ${esc(bits)}.${esc(barText)}</p>`;
  }).join("");
  const notice = reveal.notice ? `<p>${esc(reveal.notice)}</p>` : "";
  return `${banner}${rows}${notice}`;
}

export function sentencesFrom(mismatches, questions) {
  return mismatches.map((row) => mismatchSentence(row, questions));
}
