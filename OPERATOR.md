# Ballot box — operator setup

The ballot box is a private Pages app. It is not linked from the public site. Seat members open a private link. Operator pages require sign-in.

A local dry run, with made-up replies, is:

```bash
node scripts/ballot-preview.mjs
```

That listens only on this machine, at `http://127.0.0.1:43148/ballot-box/op`. It is not the deployed box.

## 1. Create the database

From this repository:

```bash
npx wrangler d1 create somang-ballot-box
```

Copy the database id it prints into `wrangler.toml`, replacing `00000000-0000-4000-8000-000000000000`. The binding name stays `BALLOT_DB`.

Apply the migration:

```bash
npx wrangler d1 migrations apply somang-ballot-box --remote
```

A local copy, for `wrangler pages dev`, uses `--local` instead of `--remote`.

The migration creates the tables and a boot roster of 20 seats. Confirm or replace that roster on the Roster page before a real ballot. Seats 1, 2, 7, 10, and 14 follow the 7 December 2026 notes (Unit 12, Iljimae, Isha, No Name, Chigiri). The other seats are the remaining public English names, in roster order, so the box can start.

## 2. Set the environment

In the Pages project settings for `intellicair`, set:

| Name | Kind | Value |
|---|---|---|
| `BALLOT_SEAL_KEY` | Secret | A long random string. The box derives a per-ballot key from it. |
| `ACCESS_TEAM_DOMAIN` | Variable | The Access team host, such as `your-team.cloudflareaccess.com` |
| `ACCESS_AUD` | Variable | The audience tag of the Access application |

Do not put these in `wrangler.toml`. From the CLI, a secret can be set with:

```bash
npx wrangler pages secret put BALLOT_SEAL_KEY --project-name intellicair
```

If `BALLOT_SEAL_KEY` is missing, the box refuses to seal a filing. If the Access variables are missing, operator pages fail closed.

## 3. Protect only the operator paths

Create an Access application on the Pages hostname, not on the whole site. Allow the operator, the recorder, and the counters.

Protect these paths:

- `intellicair.pages.dev/ballot-box/op`
- `intellicair.pages.dev/ballot-box/op/*`
- `intellicair.pages.dev/api/ballot-box/op`
- `intellicair.pages.dev/api/ballot-box/op/*`

Leave these open to the seat link alone:

- `intellicair.pages.dev/ballot-box/s/*`
- `intellicair.pages.dev/api/ballot-box/seat/*`

Do not put Access on the whole hostname. The public doors must stay public, and a seat that cannot complete a sign-in page still needs its link.

The seat link is checked by the app. Operator routes also require the `Cf-Access-Jwt-Assertion` header and check it against `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`.

## 4. Make the seat links

```bash
node scripts/ballot-seat-tokens.mjs --sheet /tmp/somang-seat-links.txt > /tmp/somang-seat-hashes.sql
npx wrangler d1 execute somang-ballot-box --remote --file /tmp/somang-seat-hashes.sql
```

Stdout is hashes only. The links are written to the sheet path, mode 600. The script refuses to write that sheet inside the repository. Do not commit either file.

Give each member only their own line. A link is for one seat and every open ballot. It stays until you revoke it. Revoke from the Roster page, or:

```sql
UPDATE seat_token SET revoked_at = '2026-12-08T00:00:00.000Z' WHERE seat_no = 7 AND revoked_at IS NULL;
```

To replace a link, run the script again, save the new hash on the Roster page, and tick “Revoke this seat’s older links”. Paste the hash, not the link.

## 5. How a ballot runs

1. Open a ballot. The deadline is Mountain Time. Pacific Time is shown beside it. The relay window defaults to 72 hours.
2. A seat with a link files on `/ballot-box/s/…`. The reply is sealed. The seat sees the receipt and the exact words once. Until the deadline, a later visit shows the receipt only.
3. For a seat that cannot reach the app, paste the reply on the ballot page. Enter the member’s filing time if you have it. The relay time is the server clock. The two times stay separate. A filing time before the deadline still counts when the relay is later, inside the relay window.
4. The page shows `RECEIVED n of 20`. It does not show the words before the deadline.
5. At the deadline the direct link locks. The relay window can still take a paste. When all 20 are in, or the window ends, the second-count page opens.
6. The second counter enters totals from the 20-line sheet. The box then shows its own totals beside them and flags any mismatch. The sheet downloads as Markdown from the ballot page after the deadline.

A vote is sealed as one line: seat, each answer, and the seat name. A work note is sealed as typed, with line breaks stored as LF and nothing else changed. The receipt code is the first 12 characters of the SHA-256 of those bytes.

## Decisions for this version

- One seat link covers every open ballot. It is not limited to a single ballot, and it does not expire on its own.
- The boot roster is a starting point. Replace it before a real ballot. A ballot keeps the roster it was opened with.
- Sealed text is encrypted with a key derived from `BALLOT_SEAL_KEY`. The app will not decrypt it before the deadline. Split custody of that key is still an open question; this version uses one secret.
- Numeric totals stay off the ballot page. They appear on the second-count page only after the second count is entered, so the count can be blind even though operator pages share one sign-in.
- A clean vote line is tallied. A paste that is not a clean line is sealed and marked “needs reading” until a reading is recorded after the deadline.
- A relay can be marked “needs CONFIRM”. It is not counted until CONFIRM is recorded.
- There is no public result page, and no link from Home or the Corps pages.
- Anchoring and the later governance app are out of scope.
