// Counting rules the box shares with today's Corps practice.
// Validity follows the member's filing time, not the relay time.
// The last on-time vote counts. A later late filing does not erase it.
// A pending CONFIRM blocks the count until it is confirmed.
// Numeric totals stay out of a response until the caller passes reveal.

export const SEAT_COUNT = 20;
const OPTION = /^[A-F]$/;

export function receivedLine(n) {
  return `RECEIVED ${n} of ${SEAT_COUNT}`;
}

export function graceEndMs(ballot) {
  const deadline = new Date(ballot.deadline_at_utc).getTime();
  const hours = Number(ballot.relay_grace_hours ?? 72);
  return deadline + hours * 3600 * 1000;
}

export function isClosed(ballot, now) {
  return now.getTime() >= new Date(ballot.deadline_at_utc).getTime();
}

export function countReady(ballot, now, received) {
  if (!isClosed(ballot, now)) return false;
  if (received >= SEAT_COUNT) return true;
  return now.getTime() >= graceEndMs(ballot);
}

export function directOpen(ballot, now) {
  if (ballot.superseded_by_revision) return { ok: false, reason: "replaced" };
  if (isClosed(ballot, now)) return { ok: false, reason: "deadline" };
  return { ok: true };
}

export function relayOpen(ballot, now) {
  if (ballot.superseded_by_revision) return { ok: false, reason: "replaced" };
  if (now.getTime() >= graceEndMs(ballot) && isClosed(ballot, now)) {
    return { ok: false, reason: "grace_closed" };
  }
  return { ok: true, relayedAfter: isClosed(ballot, now) };
}

export function parseVoteLine(text) {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return { choices: {}, name: "" };
  const body = trimmed.replace(/^\d+\.\s*/, "");
  const parts = body.split("|").map((s) => s.trim()).filter((s) => s.length > 0);
  const choices = {};
  let name = "";
  for (const part of parts) {
    const m = part.match(/^Q(\d+)\s*:\s*(.*)$/i);
    if (m) choices[String(Number(m[1]))] = m[2].trim();
    else name = part;
  }
  return { choices, name };
}

export function canonicalVote({ seatNo, name, questions, choices }) {
  const parts = questions
    .slice()
    .sort((a, b) => a.q_no - b.q_no)
    .map((q) => `Q${q.q_no}: ${String(choices[String(q.q_no)] ?? "").trim()}`);
  return `${seatNo}. ${parts.join(" | ")} | ${name}`;
}

export function eligibilityOf(sub, deadlineIso) {
  const deadline = new Date(deadlineIso).getTime();
  if (sub.confirm_state === "pending") {
    return { counts: false, blocks: true, reason: "pending_confirm" };
  }
  if (sub.kind !== "vote") {
    return { counts: false, blocks: false, reason: "work" };
  }
  if (sub.member_filed_at_utc) {
    if (new Date(sub.member_filed_at_utc).getTime() > deadline) {
      return { counts: false, blocks: false, reason: "filed_after_deadline" };
    }
    return { counts: true, blocks: false, reason: "on_time" };
  }
  if (Number(sub.relayed_after_deadline) === 1) {
    return { counts: false, blocks: false, reason: "timing_to_confirm" };
  }
  return { counts: true, blocks: false, reason: "on_time_filing_unrecorded" };
}

export function selectVote(submissions, deadlineIso) {
  const ordered = (submissions || [])
    .filter((s) => s.kind === "vote")
    .slice()
    .sort((a, b) => b.seq - a.seq);
  const current = ordered[0] || null;
  for (const vote of ordered) {
    const eligibility = eligibilityOf(vote, deadlineIso);
    if (eligibility.blocks) return { current, counted: null, reason: eligibility.reason };
    if (eligibility.counts) return { current, counted: vote, reason: eligibility.reason };
  }
  const reason = current ? eligibilityOf(current, deadlineIso).reason : "none";
  return { current, counted: null, reason };
}

export function selectWork(submissions) {
  const works = (submissions || []).filter((s) => s.kind === "work").slice().sort((a, b) => b.seq - a.seq);
  return works[0] || null;
}

export function choicesForLine(line, questions) {
  const choices = line.choices || {};
  const out = {};
  for (const question of questions) {
    out[String(question.q_no)] = String(choices[String(question.q_no)] ?? "").trim();
  }
  return out;
}

export function tally(seatLines, questions) {
  const totals = {};
  for (const question of questions) {
    const bucket = {};
    if (question.kind === "free_text") {
      bucket.answered = 0;
      bucket.blank = 0;
      bucket.not_counted = 0;
    } else {
      for (const opt of question.options) bucket[opt] = 0;
      bucket.not_counted = 0;
    }
    for (const line of seatLines) {
      if (!line.counted) {
        bucket.not_counted += 1;
        continue;
      }
      const raw = String(line.choices?.[String(question.q_no)] ?? "").trim();
      if (question.kind === "free_text") {
        if (raw) bucket.answered += 1;
        else bucket.blank += 1;
        continue;
      }
      if (question.options.includes(raw)) bucket[raw] += 1;
      else bucket.not_counted += 1;
    }
    totals[String(question.q_no)] = bucket;
  }
  return totals;
}

export function compareCounts(autoTotals, enteredTotals) {
  const mismatches = [];
  const questions = Object.keys(autoTotals).sort((a, b) => Number(a) - Number(b));
  for (const qNo of questions) {
    const auto = autoTotals[qNo] || {};
    const entered = (enteredTotals && enteredTotals[qNo]) || {};
    for (const key of Object.keys(auto)) {
      const autoN = Number(auto[key]);
      const raw = entered[key];
      const enteredN = raw === undefined || raw === "" || raw === null ? NaN : Number(raw);
      if (autoN !== enteredN) {
        mismatches.push({
          question: Number(qNo),
          field: key,
          auto: autoN,
          entered: Number.isNaN(enteredN) ? null : enteredN,
        });
      }
    }
  }
  return { match: mismatches.length === 0, mismatches };
}

export function validateEnteredTotals(questions, raw) {
  const totals = {};
  const errors = [];
  for (const question of questions) {
    const key = String(question.q_no);
    const src = (raw && raw[key]) || {};
    const fields = question.kind === "free_text"
      ? ["answered", "blank", "not_counted"]
      : [...question.options, "not_counted"];
    const bucket = {};
    let sum = 0;
    let bad = false;
    for (const field of fields) {
      const n = Number(src[field]);
      if (!Number.isInteger(n) || n < 0) {
        errors.push(`Question ${question.q_no}: enter a whole number for ${labelField(field)}.`);
        bad = true;
        continue;
      }
      bucket[field] = n;
      sum += n;
    }
    if (!bad && sum !== SEAT_COUNT) {
      errors.push(`Question ${question.q_no}: the numbers must add up to 20.`);
    }
    totals[key] = bucket;
  }
  return { ok: errors.length === 0, errors, totals };
}

export function labelField(field) {
  if (field === "not_counted") return "not counted";
  if (field === "answered") return "answered";
  if (field === "blank") return "blank";
  return field;
}

export function evaluatePass(question, bucket) {
  if (!question.pass_bar_n || question.kind !== "choice") return null;
  const n = (question.pass_options || []).reduce((sum, opt) => sum + Number(bucket[opt] || 0), 0);
  return {
    n,
    bar: question.pass_bar_n,
    of: question.pass_bar_of,
    options: question.pass_options,
    pass: n >= question.pass_bar_n,
  };
}

export function visibleSeat(line, reveal) {
  const out = {
    seat_no: line.seat_no,
    member_name: line.member_name,
    received: Boolean(line.received),
    kind: line.kind || null,
    member_filed_at_utc: line.member_filed_at_utc || null,
    member_filed_source: line.member_filed_source || null,
    relayed_at_utc: line.relayed_at_utc || null,
    relayed_after_deadline: Boolean(line.relayed_after_deadline),
    receipt_code: line.receipt_code || null,
    content_hash: line.content_hash || null,
    in_count: Boolean(line.counted),
    reason: line.reason || null,
    needs_confirm: line.confirm_state === "pending",
    work_receipt: line.work_receipt || null,
  };
  if (reveal) {
    out.choices = line.choices || null;
    if (line.plain) out.content = line.plain;
    if (line.work_text) out.work_text = line.work_text;
  }
  return out;
}

export function relayNotice(lines) {
  let lateRelay = 0;
  let filedLate = 0;
  let timing = 0;
  for (const line of lines) {
    if (line.reason === "timing_to_confirm") timing += 1;
    else if (line.reason === "filed_after_deadline") filedLate += 1;
    else if (line.relayed_after_deadline && line.counted) lateRelay += 1;
  }
  const parts = [];
  if (lateRelay) {
    parts.push(`${lateRelay} of 20 filed on time and were relayed after the deadline. That delay is on the relay, not on the member.`);
  }
  if (filedLate) parts.push(`${filedLate} of 20 filed after the deadline.`);
  if (timing) {
    parts.push(`${timing} of 20 were relayed after the deadline with no member filing time. Timing still needs a confirmation.`);
  }
  return parts.join(" ");
}

export function parseQuestionBlock(text) {
  const lines = String(text ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
  if (!lines.length) fail("Add at least one question.");
  const questions = [];
  for (const line of lines) {
    const bits = line.split("|").map((s) => s.trim());
    if (bits.length < 3) fail("Each question needs a number, a kind, and the question itself.");
    const qNo = Number(String(bits[0]).replace(/^Q/i, ""));
    if (!Number.isInteger(qNo) || qNo < 1 || qNo > 12) fail("Question numbers must run from 1 to 12.");
    const kindRaw = bits[1].toLowerCase();
    let kind = null;
    if (kindRaw === "choice") kind = "choice";
    if (["line", "free", "free_text", "text"].includes(kindRaw)) kind = "free_text";
    if (!kind) fail("A question kind is choice or line.");
    const textMd = bits[2];
    if (!textMd) fail("Each question needs its own words.");
    let options = [];
    if (kind === "choice") {
      options = (bits[3] || "A, B").split(",").map((s) => s.trim()).filter(Boolean);
      if (!options.length || options.some((opt) => !OPTION.test(opt))) {
        fail("Choice answers are letters A through F.");
      }
      if (new Set(options).size !== options.length) fail("Choice letters must be unique.");
    }
    let passBarN = null;
    let passBarOf = 20;
    let passOptions = kind === "choice" ? [options[0]] : [];
    if (bits[4]) {
      const match = bits[4].match(/^(\d+)\s+of\s+(\d+)\s+counting\s+(.+)$/i);
      if (!match) fail("A pass bar looks like: 11 of 20 counting A, B");
      passBarN = Number(match[1]);
      passBarOf = Number(match[2]);
      passOptions = match[3].split(",").map((s) => s.trim()).filter(Boolean);
      if (passBarOf !== 20 || passBarN < 1 || passBarN > 20) fail("The pass bar is a number of 20.");
      if (kind === "choice" && passOptions.some((opt) => !options.includes(opt))) {
        fail("The pass bar must use letters from that question.");
      }
    }
    questions.push({
      q_no: qNo,
      kind,
      text_md: textMd,
      options,
      pass_bar_n: passBarN,
      pass_bar_of: passBarOf,
      pass_options: passOptions,
    });
  }
  const nums = questions.map((q) => q.q_no);
  if (new Set(nums).size !== nums.length) fail("Each question number is used once.");
  return questions;
}

function fail(message) {
  const err = new Error(message);
  err.status = 400;
  err.code = "BALLOT";
  throw err;
}

export function sheetMarkdown({ ballot, questions, lines, reveal }) {
  if (!reveal) {
    const err = new Error("The sheet stays closed until the deadline.");
    err.status = 403;
    err.code = "SEALED";
    throw err;
  }
  if (!Array.isArray(lines) || lines.length !== SEAT_COUNT) {
    const err = new Error("The sheet needs all 20 seats.");
    err.status = 500;
    err.code = "SHEET";
    throw err;
  }
  const headers = ["Seat", "Member", "Filed (MT)", "Relayed (MT)", "Receipt", ...questions.map((q) => `Q${q.q_no}`)];
  const split = (value) => String(value ?? "").replace(/\|/g, "/").replace(/\r?\n/g, " ");
  const body = lines.map((line) => {
    const cells = [
      line.seat_no,
      line.member_name,
      line.filed_label || "not recorded",
      line.relayed_label || "",
      line.receipt_code || "",
      ...questions.map((q) => choiceCell(line, q)),
    ];
    return `| ${cells.map(split).join(" | ")} |`;
  });
  const notice = relayNotice(lines);
  return [
    `# ${ballot.ballot_id} ${ballot.revision}`,
    "",
    ballot.title,
    "",
    `Deadline: ${ballot.deadline_label}`,
    receivedLine(lines.filter((line) => line.received).length),
    "",
    `| ${headers.join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...body,
    "",
    notice,
    "",
  ].join("\n");
}

export function choiceCell(line, question) {
  if (!line.received) return "";
  if (!line.counted) {
    if (line.reason === "pending_confirm") return "needs CONFIRM";
    if (line.reason === "timing_to_confirm") return "timing to confirm";
    if (line.reason === "filed_after_deadline") return "filed after deadline";
    if (line.kind === "work") return "work note";
    return "not in the count";
  }
  const raw = String(line.choices?.[String(question.q_no)] ?? "").trim();
  if (question.kind === "free_text") return raw;
  if (question.options.includes(raw)) return raw;
  return "needs reading";
}

export function mismatchSentence(row, questions) {
  const question = questions.find((q) => q.q_no === row.question);
  const name = question ? `Question ${question.q_no}` : `Question ${row.question}`;
  const entered = row.entered == null ? "nothing" : String(row.entered);
  return `${name}, ${labelField(row.field)}: the box counted ${row.auto}, the second count entered ${entered}.`;
}
