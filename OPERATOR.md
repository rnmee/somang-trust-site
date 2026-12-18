# Ballot box — operator setup

The ballot box is a private Pages app. It is not linked from the public site. Seat members and the two counters open private links. Operator pages require sign-in.

The Pages project is connected to git. `wrangler.toml` is the source of truth for the database binding and the Access placeholders. The only value set in the dashboard is the secret `BALLOT_SEAL_KEY`.

A local dry run, with made-up replies, is:

```bash
node scripts/ballot-preview.mjs
```

That listens only on this machine, at `http://127.0.0.1:43148/ballot-box/op`. It is not the deployed box. A pull-request preview on Pages answers `not available on preview` and does not open the live database. The box runs only when `CF_PAGES_BRANCH` is `main`.

## 1. Database

`somang-ballot-box` already exists. Its id is in `wrangler.toml`:

`cb43b065-f3e5-44df-b3ac-f71ae2645171`

Migration `0001` is already applied. Apply the roster migration:

```bash
npx wrangler d1 migrations apply somang-ballot-box --remote
```

That runs `0002` only. It installs the current 20-seat roster, the counter-link role, the publish time, and the operator email column on the audit log. New ballots use this roster. A ballot keeps the roster it was opened with.

## 2. The one dashboard secret

```bash
npx wrangler pages secret put BALLOT_SEAL_KEY --project-name intellicair
```

Do not put that value in `wrangler.toml`. If it is missing, the box refuses to seal a filing.

`ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` live in the `[vars]` block of `wrangler.toml`. They are empty on purpose. While either one is empty, operator pages fail closed with 503. Fill both in that file and push to `main` when the Access application exists. A dashboard variable for those two would be overwritten by the next git deploy.

## 3. Protect only the operator paths

Create an Access application on the Pages hostname, not on the whole site. Allow the operator.

Protect these paths:

- `intellicair.pages.dev/ballot-box/op`
- `intellicair.pages.dev/ballot-box/op/*`
- `intellicair.pages.dev/api/ballot-box/op`
- `intellicair.pages.dev/api/ballot-box/op/*`

Leave these to their private links:

- `intellicair.pages.dev/ballot-box/s/*` and `/api/ballot-box/seat/*` for seats
- `intellicair.pages.dev/ballot-box/c/*` and `/api/ballot-box/counter/*` for the two counters

Do not put Access on the whole hostname. The public doors stay public.

Operator routes check `Cf-Access-Jwt-Assertion` against `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`. Each operator action stores that signed-in email on the audit log.

## 4. Make the links

Apply migration `0002` first. Then:

```bash
node scripts/ballot-seat-tokens.mjs --sheet /tmp/somang-seat-links.txt > /tmp/somang-seat-hashes.sql
npx wrangler d1 execute somang-ballot-box --remote --file /tmp/somang-seat-hashes.sql
```

Stdout is hashes only. The sheet holds 20 seat links plus a first-counter link and a second-counter link. It is written outside the repo, mode 600. The script refuses a path inside the repository. Do not commit either file.

Give each member only their own line. A seat link covers every open ballot and stays until you revoke it. Revoke from the Roster page, or:

```sql
UPDATE seat_token SET revoked_at = '2026-12-08T00:00:00.000Z'
WHERE seat_no = 7 AND role = 'seat' AND revoked_at IS NULL;
```

The counter links are separate. Revoke one with `role = 'counter1'` or `role = 'counter2'`. They open only after the deadline.

## 5. How a ballot runs

1. Open a ballot. The deadline is Mountain Time. Pacific Time is shown beside it. The relay window defaults to 72 hours.
2. A seat files on `/ballot-box/s/…`. The reply is sealed. The seat sees the receipt and the exact words once. Until the deadline, a later visit shows the receipt only.
3. For a seat that cannot reach the app, paste the reply on the operator page. The member’s filing time and the relay time stay apart. A filing time before the deadline still counts when the relay is later, inside the relay window.
4. The operator page shows `RECEIVED n of 20`, the receipt, and the two times. It does not show the words. That stays true after the deadline, until the result is published.
5. At the deadline the direct link locks. The first counter and the second counter open their links and see the sheet. The second counter enters totals without seeing the box’s totals. The box then compares them and flags a mismatch.
6. When the two counts match, the operator presses Publish. After that, the operator can download the 20-line sheet.

A vote is sealed as one line: seat, each answer, and the seat name. A work note is sealed as typed, with line breaks stored as LF and nothing else changed. The receipt code is the first 12 characters of the SHA-256 of those bytes.

## Decisions

- One seat link covers every open ballot. Counter links are two more hashes, roles `counter1` and `counter2`.
- The operator never sees decrypted words, choices, or the tally until the result is published.
- Publish is allowed only after the latest second count matches the box and no filing arrived after that count.
- Pull-request previews do not open the live database.
- `wrangler.toml` owns the binding and the Access placeholders. `BALLOT_SEAL_KEY` is the dashboard secret.
- There is no public result page, and no link from Home or the Corps pages.
