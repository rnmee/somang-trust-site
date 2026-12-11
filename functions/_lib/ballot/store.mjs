// SQL for the ballot box. Listing a filing never selects ciphertext.
// Ciphertext is read only through ciphertexts(), which the app calls after the deadline.

export const SUBMISSION_COLUMNS = [
  "id",
  "ballot_pk",
  "seat_no",
  "seq",
  "kind",
  "intake_path",
  "content_hash",
  "receipt_code",
  "member_filed_at_utc",
  "member_filed_source",
  "relayed_at_utc",
  "relayed_after_deadline",
  "confirm_state",
  "superseded_by_submission_id",
].join(", ");

function resultRows(result) {
  return result?.results || [];
}

function lastId(result) {
  return Number(result?.meta?.last_row_id || 0);
}

function ints(ids) {
  return ids.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0);
}

export function createStore(db) {
  return {
    async latestRoster() {
      return db.prepare("SELECT id, effective_at, note FROM roster_version ORDER BY id DESC LIMIT 1").first();
    },

    async rosterSeats(versionId) {
      const result = await db
        .prepare(
          "SELECT seat_no, member_name, member_name_public FROM roster_seat WHERE roster_version_id = ? ORDER BY seat_no",
        )
        .bind(versionId)
        .all();
      return resultRows(result);
    },

    async insertRoster(note, seats, at) {
      const inserted = await db
        .prepare("INSERT INTO roster_version (effective_at, note) VALUES (?, ?)")
        .bind(at, note)
        .run();
      const id = lastId(inserted);
      for (const seat of seats) {
        await db
          .prepare(
            "INSERT INTO roster_seat (roster_version_id, seat_no, member_name, member_name_public) VALUES (?, ?, ?, ?)",
          )
          .bind(id, seat.seat_no, seat.member_name, seat.member_name)
          .run();
      }
      return id;
    },

    async createBallot(row, questions) {
      const inserted = await db
        .prepare(
          `INSERT INTO ballot (
            ballot_id, revision, title, proposal_md, deadline_at_utc, relay_grace_hours,
            roster_version_id, status, first_counter_seat, second_counter_seat,
            fallback_second_counter_seat, second_count_cutoff_at_utc, created_at_utc
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?)`,
        )
        .bind(
          row.ballot_id,
          row.revision,
          row.title,
          row.proposal_md,
          row.deadline_at_utc,
          row.relay_grace_hours,
          row.roster_version_id,
          row.first_counter_seat,
          row.second_counter_seat,
          row.fallback_second_counter_seat,
          row.second_count_cutoff_at_utc,
          row.created_at_utc,
        )
        .run();
      const id = lastId(inserted);
      for (const question of questions) {
        await db
          .prepare(
            `INSERT INTO question (
              ballot_pk, q_no, text_md, kind, options_json, pass_bar_n, pass_bar_of, pass_options_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            id,
            question.q_no,
            question.text_md,
            question.kind,
            JSON.stringify(question.options || []),
            question.pass_bar_n,
            question.pass_bar_of || 20,
            JSON.stringify(question.pass_options || []),
          )
          .run();
      }
      return id;
    },

    async markSuperseded(ballotId, oldRevision, newRevision) {
      await db
        .prepare(
          "UPDATE ballot SET superseded_by_revision = ?, status = 'superseded' WHERE ballot_id = ? AND revision = ?",
        )
        .bind(newRevision, ballotId, oldRevision)
        .run();
    },

    async listBallots() {
      const result = await db
        .prepare(
          `SELECT id, ballot_id, revision, title, deadline_at_utc, relay_grace_hours, status,
                  roster_version_id, first_counter_seat, second_counter_seat, fallback_second_counter_seat,
                  second_count_cutoff_at_utc, superseded_by_revision, published_at_utc, created_at_utc
           FROM ballot ORDER BY id DESC`,
        )
        .all();
      return resultRows(result);
    },

    async getBallot(id) {
      return db
        .prepare(
          `SELECT id, ballot_id, revision, title, proposal_md, deadline_at_utc, relay_grace_hours, status,
                  roster_version_id, first_counter_seat, second_counter_seat, fallback_second_counter_seat,
                  second_count_cutoff_at_utc, superseded_by_revision, ballot_seal_hash, published_at_utc, created_at_utc
           FROM ballot WHERE id = ?`,
        )
        .bind(id)
        .first();
    },

    async questions(ballotPk) {
      const result = await db
        .prepare(
          `SELECT id, ballot_pk, q_no, text_md, kind, options_json, pass_bar_n, pass_bar_of, pass_options_json
           FROM question WHERE ballot_pk = ? ORDER BY q_no`,
        )
        .bind(ballotPk)
        .all();
      return resultRows(result).map(hydrateQuestion);
    },

    async receivedCounts() {
      const result = await db
        .prepare("SELECT ballot_pk, COUNT(DISTINCT seat_no) AS n FROM submission GROUP BY ballot_pk")
        .all();
      return resultRows(result);
    },

    async tokenByHash(tokenHash, nowIso) {
      return db
        .prepare(
          `SELECT id, seat_no, role, expires_at_utc FROM seat_token
           WHERE token_hash = ? AND revoked_at IS NULL
             AND (expires_at_utc IS NULL OR expires_at_utc > ?)`,
        )
        .bind(tokenHash, nowIso)
        .first();
    },

    async insertToken(seatNo, tokenHash, at, role = "seat") {
      await db
        .prepare("INSERT INTO seat_token (seat_no, token_hash, role, created_at_utc) VALUES (?, ?, ?, ?)")
        .bind(seatNo, tokenHash, role, at)
        .run();
    },

    async revokeSeat(seatNo, at) {
      await db
        .prepare("UPDATE seat_token SET revoked_at = ? WHERE seat_no = ? AND role = 'seat' AND revoked_at IS NULL")
        .bind(at, seatNo)
        .run();
    },

    async submissionsMeta(ballotPk) {
      const result = await db
        .prepare(`SELECT ${SUBMISSION_COLUMNS} FROM submission WHERE ballot_pk = ? ORDER BY seat_no, seq`)
        .bind(ballotPk)
        .all();
      return resultRows(result);
    },

    async ciphertexts(ids) {
      const clean = ints(ids);
      if (!clean.length) return [];
      const marks = clean.map(() => "?").join(", ");
      const result = await db
        .prepare(`SELECT id, ciphertext FROM submission WHERE id IN (${marks})`)
        .bind(...clean)
        .all();
      return resultRows(result);
    },

    async insertSubmission(row) {
      const seqRow = await db
        .prepare(
          "SELECT COALESCE(MAX(seq), 0) AS seq FROM submission WHERE ballot_pk = ? AND seat_no = ? AND kind = ?",
        )
        .bind(row.ballot_pk, row.seat_no, row.kind)
        .first();
      const seq = Number(seqRow?.seq || 0) + 1;
      const inserted = await db
        .prepare(
          `INSERT INTO submission (
            ballot_pk, seat_no, seq, kind, intake_path, ciphertext, content_hash, receipt_code,
            member_filed_at_utc, member_filed_source, relayed_at_utc, relayed_after_deadline, confirm_state
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          row.ballot_pk,
          row.seat_no,
          seq,
          row.kind,
          row.intake_path,
          row.ciphertext,
          row.content_hash,
          row.receipt_code,
          row.member_filed_at_utc,
          row.member_filed_source,
          row.relayed_at_utc,
          row.relayed_after_deadline ? 1 : 0,
          row.confirm_state,
        )
        .run();
      const id = lastId(inserted);
      await db
        .prepare(
          `UPDATE submission SET superseded_by_submission_id = ?
           WHERE ballot_pk = ? AND seat_no = ? AND kind = ? AND id != ?
             AND superseded_by_submission_id IS NULL`,
        )
        .bind(id, row.ballot_pk, row.seat_no, row.kind, id)
        .run();
      return { id, seq };
    },

    async setConfirm(id, state) {
      await db.prepare("UPDATE submission SET confirm_state = ? WHERE id = ?").bind(state, id).run();
    },

    async saveReading(submissionId, pairs) {
      for (const pair of pairs) {
        await db
          .prepare(
            `INSERT INTO answer (submission_id, question_id, choice, free_text)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(submission_id, question_id)
             DO UPDATE SET choice = excluded.choice, free_text = excluded.free_text`,
          )
          .bind(submissionId, pair.question_id, pair.choice, pair.free_text)
          .run();
      }
    },

    async answersFor(ids) {
      const clean = ints(ids);
      if (!clean.length) return [];
      const marks = clean.map(() => "?").join(", ");
      const result = await db
        .prepare(
          `SELECT submission_id, question_id, choice, free_text FROM answer WHERE submission_id IN (${marks})`,
        )
        .bind(...clean)
        .all();
      return resultRows(result);
    },

    async insertSecondCount(row) {
      const inserted = await db
        .prepare(
          `INSERT INTO second_count (
            ballot_pk, counter_label, totals_json, auto_totals_json, matches, mismatches_json, note, entered_at_utc
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          row.ballot_pk,
          row.counter_label,
          JSON.stringify(row.totals),
          JSON.stringify(row.auto_totals),
          row.matches ? 1 : 0,
          JSON.stringify(row.mismatches),
          row.note || null,
          row.entered_at_utc,
        )
        .run();
      return lastId(inserted);
    },

    async latestSecondCount(ballotPk) {
      const row = await db
        .prepare(
          `SELECT id, ballot_pk, counter_label, totals_json, auto_totals_json, matches, mismatches_json, note, entered_at_utc
           FROM second_count WHERE ballot_pk = ? ORDER BY id DESC LIMIT 1`,
        )
        .bind(ballotPk)
        .first();
      if (!row) return null;
      return {
        ...row,
        totals: JSON.parse(row.totals_json),
        auto_totals: JSON.parse(row.auto_totals_json),
        mismatches: JSON.parse(row.mismatches_json),
        matches: Number(row.matches) === 1,
      };
    },

    async setSeal(ballotPk, hash) {
      await db
        .prepare("UPDATE ballot SET ballot_seal_hash = ? WHERE id = ? AND ballot_seal_hash IS NULL")
        .bind(hash, ballotPk)
        .run();
    },

    async publish(ballotPk, at) {
      await db
        .prepare(
          "UPDATE ballot SET published_at_utc = ?, status = 'published' WHERE id = ? AND published_at_utc IS NULL",
        )
        .bind(at, ballotPk)
        .run();
    },

    async audit(event) {
      await db
        .prepare(
          `INSERT INTO audit_event (at_utc, actor_role, actor_seat, actor_email, ballot_pk, seat_no, action, hash_ref)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          event.at,
          event.actor_role,
          event.actor_seat ?? null,
          event.actor_email ?? null,
          event.ballot_pk ?? null,
          event.seat_no ?? null,
          event.action,
          event.hash_ref ?? null,
        )
        .run();
    },

    async auditFor(ballotPk) {
      const result = await db
        .prepare(
          `SELECT at_utc, actor_role, actor_seat, actor_email, seat_no, action, hash_ref
           FROM audit_event WHERE ballot_pk = ? ORDER BY id DESC LIMIT 200`,
        )
        .bind(ballotPk)
        .all();
      return resultRows(result);
    },
  };
}

function hydrateQuestion(row) {
  return {
    ...row,
    options: JSON.parse(row.options_json || "[]"),
    pass_options: JSON.parse(row.pass_options_json || "[]"),
    pass_bar_n: row.pass_bar_n == null ? null : Number(row.pass_bar_n),
    pass_bar_of: Number(row.pass_bar_of || 20),
    q_no: Number(row.q_no),
    id: Number(row.id),
  };
}
