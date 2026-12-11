import assert from "node:assert/strict";
import test from "node:test";
import { SUBMISSION_COLUMNS } from "../../functions/_lib/ballot/store.mjs";
import { call, counterToken, seatToken, world } from "./harness.mjs";

const CANARY = "CANARY-QUIET-FOX-7f3a9c";
const WORK = "WORK-NOTE-SILVER-HERON";

async function openBallot(box, extra = {}) {
  const created = await call(box, "/ballot-box/op/new", {
    form: {
      ballot_id: "FRAME-v1",
      revision: "r1",
      title: "Reading room frame",
      deadline: "2026-12-05T23:59",
      relay_grace_hours: "72",
      proposal_md: "Choose a frame.",
      questions: "Q1 | choice | Which frame? | A, B | 11 of 20 counting A\nQ2 | line | One sentence |",
      ...extra,
    },
  });
  assert.equal(created.status, 303, created.text);
  return created.headers.get("location");
}

test("a filing list never selects the sealed column", () => {
  assert.equal(/ciphertext/i.test(SUBMISSION_COLUMNS), false);
});

test("direct submit seals the words and hides them until the deadline", async () => {
  const box = world();
  const location = await openBallot(box);
  const token = await seatToken(box.store, 1);
  const posted = await call(box, `/ballot-box/s/${token}`, {
    form: { ballot_pk: "1", kind: "vote", q1: "A", q2: CANARY },
  });
  assert.equal(posted.status, 200);
  assert.match(posted.text, /RECEIVED 1 of 20/);
  assert.match(posted.text, new RegExp(CANARY));
  const receipt = posted.text.match(/Receipt <strong>([0-9a-f]{12})<\/strong>/);
  assert.ok(receipt);

  box.spy.cipherReads = 0;
  const seat = await call(box, `/ballot-box/s/${token}`);
  assert.equal(seat.status, 200);
  assert.match(seat.text, new RegExp(receipt[1]));
  assert.equal(seat.text.includes(CANARY), false);
  assert.equal(box.spy.cipherReads, 0);

  const operator = await call(box, location);
  assert.equal(operator.text.includes(CANARY), false);
  assert.match(operator.text, /RECEIVED 1 of 20/);
  assert.match(operator.text, new RegExp(receipt[1]));
  assert.equal(operator.text.includes("Record a reading"), false);
  assert.equal(box.spy.cipherReads, 0);

  const sheet = await call(box, "/ballot-box/op/b/1/sheet.md");
  assert.equal(sheet.status, 403);
  assert.equal(sheet.text.includes(CANARY), false);
  assert.equal(box.spy.cipherReads, 0);

  const first = await counterToken(box.store, "counter1");
  const second = await counterToken(box.store, "counter2");
  const counterEarly = await call(box, `/ballot-box/c/${first}/b/1`);
  assert.equal(counterEarly.text.includes(CANARY), false);
  assert.match(counterEarly.text, /opens at the deadline/i);
  const counterSheet = await call(box, `/ballot-box/c/${second}/b/1/sheet.md`);
  assert.equal(counterSheet.status, 403);
  assert.equal(counterSheet.text.includes(CANARY), false);
  assert.equal(box.spy.cipherReads, 0);

  const api = await call(box, "/api/ballot-box/op/ballots/1");
  const body = JSON.parse(api.text);
  assert.equal(body.closed, false);
  assert.equal("choices" in body.seats[0], false);
  assert.equal(JSON.stringify(body).includes(CANARY), false);

  const work = await call(box, `/api/ballot-box/seat/${token}/submit`, {
    json: { ballot_pk: 1, kind: "work", content: WORK },
  });
  assert.equal(work.status, 200);
  assert.match(work.text, new RegExp(WORK));
  box.spy.cipherReads = 0;
  const again = await call(box, `/api/ballot-box/seat/${token}`);
  assert.equal(again.text.includes(WORK), false);
  assert.equal(again.text.includes(CANARY), false);
  assert.equal(box.spy.cipherReads, 0);

  box.setNow(new Date("2026-12-06T18:00:00.000Z"));
  box.spy.cipherReads = 0;
  const opened = await call(box, "/api/ballot-box/op/ballots/1");
  const openedBody = JSON.parse(opened.text);
  assert.equal(openedBody.closed, true);
  assert.equal(openedBody.published, false);
  assert.equal("choices" in openedBody.seats[0], false);
  assert.equal("content" in openedBody.seats[0], false);
  assert.equal(JSON.stringify(openedBody).includes(CANARY), false);
  const operatorPage = await call(box, "/ballot-box/op/b/1");
  assert.equal(operatorPage.text.includes(CANARY), false);
  assert.equal(operatorPage.text.includes(WORK), false);
  assert.match(operatorPage.text, /operator@local/);
  const sheetAfter = await call(box, "/ballot-box/op/b/1/sheet.md");
  assert.equal(sheetAfter.status, 403);
  assert.equal(box.spy.cipherReads, 0);

  const counted = await call(box, `/api/ballot-box/counter/${first}/ballots/1`);
  const countedBody = JSON.parse(counted.text);
  assert.equal(countedBody.seats[0].choices["2"], CANARY);
  const own = await call(box, `/ballot-box/s/${token}`);
  assert.match(own.text, new RegExp(CANARY));
  assert.match(own.text, new RegExp(WORK));
  const counterSheetAfter = await call(box, `/ballot-box/c/${first}/b/1/sheet.md`);
  assert.equal(counterSheetAfter.status, 200);
  assert.match(counterSheetAfter.text, new RegExp(CANARY));
  const dataRows = counterSheetAfter.text.split("\n").filter((line) => /^\| \d+ \|/.test(line));
  assert.equal(dataRows.length, 20);
});

test("relay keeps the member filing time apart from the relay time", async () => {
  const box = world();
  await openBallot(box, { ballot_id: "RELAY-v1" });
  box.setNow(new Date("2026-12-06T18:00:00.000Z"));
  const relayed = await call(box, "/api/ballot-box/op/ballots/1/relay", {
    json: {
      seat_no: 7,
      kind: "vote",
      content: "7. Q1: B | Q2: carried over | Isha",
      member_filed_at: "2026-12-05T17:00:00.000Z",
      member_filed_source: "chat",
    },
  });
  assert.equal(relayed.status, 200, relayed.text);
  const receipt = JSON.parse(relayed.text);
  assert.equal(receipt.member_filed_at_utc, "2026-12-05T17:00:00.000Z");
  assert.notEqual(receipt.relayed_at_utc, receipt.member_filed_at_utc);
  assert.equal(receipt.sealed_text, undefined);
  const view = JSON.parse((await call(box, "/api/ballot-box/op/ballots/1")).text);
  const isha = view.seats.find((seat) => seat.seat_no === 7);
  assert.equal(isha.in_count, true);
  assert.equal("choices" in isha, false);
  assert.equal(JSON.stringify(view).includes("carried over"), false);
  assert.equal(isha.relayed_after_deadline, true);
  const counter = await counterToken(box.store, "counter1");
  const counted = JSON.parse((await call(box, `/api/ballot-box/counter/${counter}/ballots/1`)).text);
  assert.equal(counted.seats.find((seat) => seat.seat_no === 7).choices["1"], "B");
  const page = await call(box, "/ballot-box/op/b/1");
  assert.match(page.text, /filed on time and were relayed after the deadline/);
  assert.match(page.text, /not on the member/);
  assert.equal(/member was late|members were late/.test(page.text), false);
});

test("a cross-site post is refused, and a browser form with a null origin is accepted", async () => {
  const box = world();
  const foreign = await call(box, "/ballot-box/op/new", {
    form: { ballot_id: "FRAME-v1", revision: "r1", title: "X", deadline: "2026-12-05T23:59", questions: "Q1 | choice | Which? | A, B" },
    headers: { origin: "https://example.com" },
  });
  assert.equal(foreign.status, 403);
  const sniffed = await call(box, "/ballot-box/op/new", {
    form: { ballot_id: "FRAME-v1", revision: "r1", title: "X", deadline: "2026-12-05T23:59", questions: "Q1 | choice | Which? | A, B" },
    headers: { "sec-fetch-site": "cross-site" },
  });
  assert.equal(sniffed.status, 403);
  const browser = await call(box, "/ballot-box/op/new", {
    form: {
      ballot_id: "FRAME-v1",
      revision: "r1",
      title: "Reading room frame",
      deadline: "2026-12-05T23:59",
      questions: "Q1 | choice | Which frame? | A, B",
    },
    headers: { origin: "null", "sec-fetch-site": "same-origin" },
  });
  assert.equal(browser.status, 303, browser.text);
});

test("the bare ballot path says nothing about the box", async () => {
  const box = world();
  const response = await call(box, "/ballot-box");
  assert.equal(response.status, 404);
  assert.equal(response.text.includes("Unit 12"), false);
  assert.equal(response.text.includes("vote"), false);
});
