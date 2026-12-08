import assert from "node:assert/strict";
import test from "node:test";
import {
  compareCounts,
  eligibilityOf,
  evaluatePass,
  parseQuestionBlock,
  parseVoteLine,
  receivedLine,
  relayNotice,
  selectVote,
  tally,
  visibleSeat,
} from "../../functions/_lib/ballot/rules.mjs";

const QUESTIONS = [
  { q_no: 1, kind: "choice", text_md: "Which frame?", options: ["A", "B"], pass_bar_n: 11, pass_bar_of: 20, pass_options: ["A"] },
  { q_no: 2, kind: "free_text", text_md: "Why?", options: [], pass_bar_n: null, pass_options: [] },
];
const DEADLINE = "2026-12-06T06:59:00.000Z";

function vote(seq, extra) {
  return {
    id: seq,
    seq,
    kind: "vote",
    confirm_state: "not_needed",
    member_filed_at_utc: "2026-12-05T18:00:00.000Z",
    relayed_at_utc: "2026-12-05T18:00:00.000Z",
    relayed_after_deadline: 0,
    ...extra,
  };
}

test("the last on-time vote counts, and a later late filing does not erase it", () => {
  const picked = selectVote([
    vote(1, { content: "early" }),
    vote(2, { member_filed_at_utc: "2026-12-07T00:00:00.000Z", relayed_after_deadline: 1 }),
  ], DEADLINE);
  assert.equal(picked.counted.seq, 1);
  assert.equal(picked.current.seq, 2);
  assert.equal(picked.reason, "on_time");
});

test("a pending CONFIRM blocks an older vote", () => {
  const picked = selectVote([
    vote(1),
    vote(2, { confirm_state: "pending" }),
  ], DEADLINE);
  assert.equal(picked.counted, null);
  assert.equal(picked.reason, "pending_confirm");
});

test("an on-time filing relayed late still counts; unknown late timing does not", () => {
  const lateRelay = eligibilityOf(vote(1, {
    member_filed_at_utc: "2026-12-05T17:00:00.000Z",
    relayed_at_utc: "2026-12-07T12:00:00.000Z",
    relayed_after_deadline: 1,
  }), DEADLINE);
  assert.equal(lateRelay.counts, true);
  const unknown = eligibilityOf(vote(2, {
    member_filed_at_utc: null,
    relayed_after_deadline: 1,
  }), DEADLINE);
  assert.equal(unknown.counts, false);
  assert.equal(unknown.reason, "timing_to_confirm");
});

test("tally counts choices, leaves work and late seats out, and checks the bar", () => {
  const lines = Array.from({ length: 20 }, (_, index) => ({
    seat_no: index + 1,
    counted: index < 12,
    choices: index < 11 ? { 1: "A", 2: "oak" } : index === 11 ? { 1: "B", 2: "" } : null,
  }));
  const totals = tally(lines, QUESTIONS);
  assert.equal(totals["1"].A, 11);
  assert.equal(totals["1"].B, 1);
  assert.equal(totals["1"].not_counted, 8);
  assert.equal(totals["1"].A + totals["1"].B + totals["1"].not_counted, 20);
  assert.equal(totals["2"].answered, 11);
  assert.equal(totals["2"].blank, 1);
  assert.equal(totals["2"].not_counted, 8);
  assert.equal(evaluatePass(QUESTIONS[0], totals["1"]).pass, true);
  assert.equal(receivedLine(12), "RECEIVED 12 of 20");
});

test("a relay notice does not call an on-time member late", () => {
  const notice = relayNotice([
    { reason: "on_time", counted: true, relayed_after_deadline: true },
    { reason: "filed_after_deadline", counted: false, relayed_after_deadline: true },
    { reason: "timing_to_confirm", counted: false, relayed_after_deadline: true },
  ]);
  assert.match(notice, /filed on time and were relayed after the deadline/);
  assert.match(notice, /not on the member/);
  assert.equal(/member was late|members were late/.test(notice), false);
});

test("before the deadline a seat view has no choices", () => {
  const hidden = visibleSeat({
    seat_no: 7,
    member_name: "Isha",
    received: true,
    receipt_code: "abc123def456",
    content_hash: "abc",
    choices: { 1: "A" },
    work_text: "secret note",
    counted: true,
  }, false);
  assert.equal("choices" in hidden, false);
  assert.equal("work_text" in hidden, false);
  assert.equal(JSON.stringify(hidden).includes("secret note"), false);
  const shown = visibleSeat({
    seat_no: 7,
    member_name: "Isha",
    received: true,
    choices: { 1: "A" },
    counted: true,
  }, true);
  assert.equal(shown.choices["1"], "A");
});

test("vote lines and question blocks round-trip", () => {
  const parsed = parseVoteLine("7. Q1: A | Q2: a short line | Isha");
  assert.deepEqual(parsed.choices, { 1: "A", 2: "a short line" });
  assert.equal(parsed.name, "Isha");
  const questions = parseQuestionBlock("Q1 | choice | Which frame? | A, B | 11 of 20 counting A, B\nQ2 | line | Why |");
  assert.equal(questions[0].options.join(","), "A,B");
  assert.equal(questions[0].pass_bar_n, 11);
  assert.deepEqual(questions[0].pass_options, ["A", "B"]);
  assert.equal(questions[1].kind, "free_text");
});

test("second-count comparison flags the bucket that differs", () => {
  const auto = { 1: { A: 11, B: 1, not_counted: 8 } };
  const same = compareCounts(auto, { 1: { A: 11, B: 1, not_counted: 8 } });
  assert.equal(same.match, true);
  const different = compareCounts(auto, { 1: { A: 10, B: 1, not_counted: 9 } });
  assert.equal(different.match, false);
  assert.deepEqual(different.mismatches.map((row) => row.field), ["A", "not_counted"]);
});
