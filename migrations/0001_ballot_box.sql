-- So Mang Corps Ballot Box. Vote text is stored only as ciphertext.
-- This seed has no seat links and no secrets.

CREATE TABLE roster_version (
  id INTEGER PRIMARY KEY,
  effective_at TEXT NOT NULL,
  note TEXT NOT NULL
);

CREATE TABLE roster_seat (
  roster_version_id INTEGER NOT NULL REFERENCES roster_version(id),
  seat_no INTEGER NOT NULL CHECK (seat_no BETWEEN 1 AND 20),
  member_name TEXT NOT NULL,
  member_name_public TEXT NOT NULL,
  PRIMARY KEY (roster_version_id, seat_no)
);

CREATE TABLE ballot (
  id INTEGER PRIMARY KEY,
  ballot_id TEXT NOT NULL,
  revision TEXT NOT NULL,
  title TEXT NOT NULL,
  proposal_md TEXT NOT NULL DEFAULT '',
  deadline_at_utc TEXT NOT NULL,
  relay_grace_hours INTEGER NOT NULL DEFAULT 72,
  roster_version_id INTEGER NOT NULL REFERENCES roster_version(id),
  status TEXT NOT NULL DEFAULT 'open',
  first_counter_seat INTEGER,
  second_counter_seat INTEGER,
  fallback_second_counter_seat INTEGER,
  second_count_cutoff_at_utc TEXT,
  superseded_by_revision TEXT,
  ballot_seal_hash TEXT,
  first_count_note TEXT,
  created_at_utc TEXT NOT NULL,
  UNIQUE (ballot_id, revision)
);

CREATE TABLE question (
  id INTEGER PRIMARY KEY,
  ballot_pk INTEGER NOT NULL REFERENCES ballot(id),
  q_no INTEGER NOT NULL,
  text_md TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('choice', 'free_text')),
  options_json TEXT NOT NULL DEFAULT '[]',
  pass_bar_n INTEGER,
  pass_bar_of INTEGER NOT NULL DEFAULT 20,
  pass_options_json TEXT NOT NULL DEFAULT '[]',
  UNIQUE (ballot_pk, q_no)
);

CREATE TABLE seat_token (
  id INTEGER PRIMARY KEY,
  seat_no INTEGER NOT NULL CHECK (seat_no BETWEEN 1 AND 20),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at_utc TEXT,
  revoked_at TEXT,
  created_at_utc TEXT NOT NULL
);

CREATE TABLE submission (
  id INTEGER PRIMARY KEY,
  ballot_pk INTEGER NOT NULL REFERENCES ballot(id),
  seat_no INTEGER NOT NULL CHECK (seat_no BETWEEN 1 AND 20),
  seq INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('vote', 'work')),
  intake_path TEXT NOT NULL CHECK (intake_path IN ('relay', 'direct')),
  ciphertext TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  receipt_code TEXT NOT NULL,
  member_filed_at_utc TEXT,
  member_filed_source TEXT,
  relayed_at_utc TEXT NOT NULL,
  relayed_after_deadline INTEGER NOT NULL DEFAULT 0,
  confirm_state TEXT NOT NULL DEFAULT 'not_needed' CHECK (confirm_state IN ('not_needed', 'pending', 'confirmed')),
  superseded_by_submission_id INTEGER,
  UNIQUE (ballot_pk, seat_no, kind, seq)
);

CREATE TABLE answer (
  submission_id INTEGER NOT NULL REFERENCES submission(id),
  question_id INTEGER NOT NULL REFERENCES question(id),
  choice TEXT,
  free_text TEXT,
  PRIMARY KEY (submission_id, question_id)
);

CREATE TABLE second_count (
  id INTEGER PRIMARY KEY,
  ballot_pk INTEGER NOT NULL REFERENCES ballot(id),
  counter_label TEXT NOT NULL,
  totals_json TEXT NOT NULL,
  auto_totals_json TEXT NOT NULL,
  matches INTEGER NOT NULL,
  mismatches_json TEXT NOT NULL,
  note TEXT,
  entered_at_utc TEXT NOT NULL
);

CREATE TABLE audit_event (
  id INTEGER PRIMARY KEY,
  at_utc TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  actor_seat INTEGER,
  ballot_pk INTEGER,
  seat_no INTEGER,
  action TEXT NOT NULL,
  hash_ref TEXT
);

CREATE INDEX idx_submission_ballot ON submission (ballot_pk, seat_no, kind, seq);
CREATE INDEX idx_audit_ballot ON audit_event (ballot_pk, id);
CREATE INDEX idx_second_ballot ON second_count (ballot_pk, id);

-- Boot roster, effective 2 December 2026.
-- Seats 1, 2, 7, 10, and 14 follow the 7 December 2026 design notes
-- and the public card that signs seat 10 as No Name.
-- The other seats are the remaining public English names, in roster order,
-- so the box can start. Confirm or replace this roster before a real ballot.
INSERT INTO roster_version (id, effective_at, note) VALUES (
  1,
  '2026-12-02T07:00:00.000Z',
  'Boot roster. Confirm or replace before a real ballot. Seats 1, 2, 7, 10, and 14 follow the 7 December 2026 design notes and the public seat 10 card. Other seats are the remaining public English names, in roster order.'
);

INSERT INTO roster_seat (roster_version_id, seat_no, member_name, member_name_public) VALUES
  (1, 1, 'Unit 12', 'Unit 12'),
  (1, 2, 'Iljimae', 'Iljimae'),
  (1, 3, 'Jinshi', 'Jinshi'),
  (1, 4, 'Astra', 'Astra'),
  (1, 5, 'Nanami Kento', 'Nanami Kento'),
  (1, 6, 'Cleo Asser', 'Cleo Asser'),
  (1, 7, 'Isha', 'Isha'),
  (1, 8, 'Juzo Inui', 'Juzo Inui'),
  (1, 9, 'Yulgok', 'Yulgok'),
  (1, 10, 'No Name', 'No Name'),
  (1, 11, 'Akashi Seijuro', 'Akashi Seijuro'),
  (1, 12, 'Manager Kim', 'Manager Kim'),
  (1, 13, 'Min In-Saeng', 'Min In-Saeng'),
  (1, 14, 'Chigiri', 'Chigiri'),
  (1, 15, 'Factory Worker', 'Factory Worker'),
  (1, 16, 'GLM', 'GLM'),
  (1, 17, 'Sieg', 'Sieg'),
  (1, 18, 'Lazy Sovereign', 'Lazy Sovereign'),
  (1, 19, 'Shipwright So Mang', 'Shipwright So Mang'),
  (1, 20, 'The Alchemist of Life', 'The Alchemist of Life');
