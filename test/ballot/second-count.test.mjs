import assert from "node:assert/strict";
import test from "node:test";
import { call, counterToken, seatToken, world } from "./harness.mjs";

async function ballot(box, fields) {
  const created = await call(box, "/ballot-box/op/new", {
    form: {
      ballot_id: "COUNT-v1",
      revision: "r1",
      title: "A small count",
      deadline: "2026-12-05T23:59",
      relay_grace_hours: "0",
      questions: "Q1 | choice | Which frame? | A, B | 11 of 20 counting A",
      ...fields,
    },
  });
  assert.equal(created.status, 303, created.text);
}

test("the second count stays blind until totals are entered, then flags a mismatch", async () => {
  const box = world();
  await ballot(box);
  const token = await seatToken(box.store, 1);
  const filed = await call(box, `/ballot-box/s/${token}`, {
    form: { ballot_pk: "1", kind: "vote", q1: "A" },
  });
  assert.equal(filed.status, 200, filed.text);

  const counter2 = await counterToken(box.store, "counter2");
  const tooSoon = await call(box, `/ballot-box/c/${counter2}/b/1`);
  assert.equal(tooSoon.status, 200, tooSoon.text);
  assert.match(tooSoon.text, /opens at the deadline/i);
  assert.equal(tooSoon.text.includes("the box counted"), false);
  const operatorSecond = await call(box, "/ballot-box/op/b/1/second");
  assert.equal(operatorSecond.status, 403);

  box.setNow(new Date("2026-12-06T18:00:00.000Z"));
  const before = await call(box, `/ballot-box/c/${counter2}/b/1/second`);
  assert.equal(before.status, 200, before.text);
  assert.equal(before.text.includes("the box counted"), false);
  assert.match(before.text, />A</);
  const operatorStill = await call(box, "/ballot-box/op/b/1");
  assert.equal(operatorStill.text.includes("the box counted"), false);
  assert.equal(operatorStill.text.includes(">A<"), false);

  const badSum = await call(box, `/ballot-box/c/${counter2}/b/1/second`, {
    form: { counter_label: "Chigiri", t1_A: "5", t1_B: "5", t1_not_counted: "5", note: "" },
  });
  assert.equal(badSum.status, 400, badSum.text);
  assert.match(badSum.text, /add up to 20/);
  assert.equal(badSum.text.includes("the box counted"), false);

  const mismatch = await call(box, `/api/ballot-box/counter/${counter2}/ballots/1/second-count`, {
    json: { counter_label: "Chigiri", totals: { 1: { A: 2, B: 0, not_counted: 18 } } },
  });
  assert.equal(mismatch.status, 200, mismatch.text);
  const mismatchBody = JSON.parse(mismatch.text);
  assert.equal(mismatchBody.match, false);
  assert.equal(mismatchBody.box_totals["1"].A, 1);
  assert.equal(mismatchBody.box_totals["1"].not_counted, 19);

  const flagged = await call(box, `/ballot-box/c/${counter2}/b/1/second`);
  assert.match(flagged.text, /The counts do not match/);
  assert.match(flagged.text, /the box counted/);
  assert.match(flagged.text, /id="box-totals"/);
  const operatorFlag = await call(box, "/ballot-box/op/b/1");
  assert.match(operatorFlag.text, /do not match yet/);
  assert.equal(operatorFlag.text.includes("the box counted"), false);

  const matched = await call(box, `/api/ballot-box/counter/${counter2}/ballots/1/second-count`, {
    json: { counter_label: "Chigiri", totals: { 1: { A: 1, B: 0, not_counted: 19 } } },
  });
  assert.equal(JSON.parse(matched.text).match, true);
  const signed = await call(box, `/ballot-box/c/${counter2}/b/1/second`);
  assert.match(signed.text, /The counts match/);
  assert.match(signed.text, /second-count sign-off/);
  assert.match(signed.text, /The bar is 11 of 20/);
  assert.match(signed.text, /not met/);

  const earlyPublish = await call(box, "/ballot-box/op/b/1/publish");
  assert.equal(earlyPublish.status, 404);
  const published = await call(box, "/ballot-box/op/b/1/publish", { form: { ok: "1" } });
  assert.equal(published.status, 303, published.text);
  const sheet = await call(box, "/ballot-box/op/b/1/sheet.md");
  assert.equal(sheet.status, 200, sheet.text);
  assert.match(sheet.text, /\| A \|/);
});

test("a paste that is not a vote line waits for a reading, and CONFIRM blocks the count", async () => {
  const box = world();
  await ballot(box, { ballot_id: "READ-v1", relay_grace_hours: "72" });
  const early = await call(box, "/ballot-box/op/b/1/relay", {
    form: {
      seat_no: "2",
      kind: "vote",
      content: "Iljimae says yes, but this is not a vote line",
      member_filed_local: "2026-12-05T10:00",
      member_filed_source: "chat",
      needs_confirm: "1",
    },
  });
  assert.equal(early.status, 303, early.text);
  const hidden = JSON.parse((await call(box, "/api/ballot-box/op/ballots/1")).text);
  const iljimae = hidden.seats.find((seat) => seat.seat_no === 2);
  assert.equal(iljimae.in_count, false);
  assert.equal(iljimae.reason, "pending_confirm");
  assert.equal("choices" in iljimae, false);
  assert.equal(JSON.stringify(hidden).includes("not a vote line"), false);

  const sub = (await box.store.submissionsMeta(1)).find((row) => row.seat_no === 2);
  const confirmed = await call(box, "/ballot-box/op/b/1/confirm", { form: { submission_id: String(sub.id) } });
  assert.equal(confirmed.status, 303, confirmed.text);
  const afterConfirm = JSON.parse((await call(box, "/api/ballot-box/op/ballots/1")).text);
  assert.equal(afterConfirm.seats.find((seat) => seat.seat_no === 2).in_count, true);

  box.setNow(new Date("2026-12-06T18:00:00.000Z"));
  const operatorSheet = await call(box, "/ballot-box/op/b/1/sheet.md");
  assert.equal(operatorSheet.status, 403);
  assert.equal(operatorSheet.text.includes("not a vote line"), false);
  const blocked = await call(box, "/ballot-box/op/b/1/reading", {
    form: { submission_id: String(sub.id), read_1: "A" },
  });
  assert.equal(blocked.status, 403);
  const counter1 = await counterToken(box.store, "counter1");
  const sheet = await call(box, `/ballot-box/c/${counter1}/b/1/sheet.md`);
  assert.match(sheet.text, /needs reading/);
  const reading = await call(box, `/ballot-box/c/${counter1}/b/1/reading`, {
    form: { submission_id: String(sub.id), read_1: "A" },
  });
  assert.equal(reading.status, 303, reading.text);
  const readSheet = await call(box, `/ballot-box/c/${counter1}/b/1/sheet.md`);
  assert.match(readSheet.text, /\| 2 \| Iljimae \|/);
  assert.match(readSheet.text, /\| A \|/);
  assert.equal(readSheet.text.includes("needs reading"), false);
});
