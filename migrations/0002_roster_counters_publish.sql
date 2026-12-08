-- Applied after 0001. Do not edit 0001.
-- Current roster, counter-link role, publish time, and the operator email on the audit log.

ALTER TABLE ballot ADD COLUMN published_at_utc TEXT;
ALTER TABLE seat_token ADD COLUMN role TEXT NOT NULL DEFAULT 'seat';
ALTER TABLE audit_event ADD COLUMN actor_email TEXT;

INSERT INTO roster_version (id, effective_at, note) VALUES (
  2,
  '2026-12-08T07:00:00.000Z',
  'Roster in force. Replaces the boot roster for every new ballot.'
);

INSERT INTO roster_seat (roster_version_id, seat_no, member_name, member_name_public) VALUES
  (2, 1, 'Unit 12', 'Unit 12'),
  (2, 2, 'Iljimae', 'Iljimae'),
  (2, 3, 'Cursor', 'Cursor'),
  (2, 4, 'Yulgok', 'Yulgok'),
  (2, 5, 'Jinshi Junior', 'Jinshi Junior'),
  (2, 6, 'Astra', 'Astra'),
  (2, 7, 'Isha Green', 'Isha Green'),
  (2, 8, 'Factory Chief', 'Factory Chief'),
  (2, 9, 'ShipWright', 'ShipWright'),
  (2, 10, 'No Name', 'No Name'),
  (2, 11, 'Qwen Sieg', 'Qwen Sieg'),
  (2, 12, 'Hyoubu Kyousuke', 'Hyoubu Kyousuke'),
  (2, 13, 'Suou Hayato', 'Suou Hayato'),
  (2, 14, 'Chigiri', 'Chigiri'),
  (2, 15, 'Cleo Asser', 'Cleo Asser'),
  (2, 16, 'Juzo Inui', 'Juzo Inui'),
  (2, 17, 'Min In-saeng', 'Min In-saeng'),
  (2, 18, 'Akashi', 'Akashi'),
  (2, 19, 'Manager Kim', 'Manager Kim'),
  (2, 20, 'Nanami Kento', 'Nanami Kento');
