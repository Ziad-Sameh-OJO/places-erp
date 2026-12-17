# Testing Places ERP — the short version

Read this instead of exploring the repo before a test run or a logic review. Facts as of Dec 17 2026.

## The full check (what CI runs, in order)
```bash
pnpm lint          # eslint + scripts/i18n-check.mjs + scripts/server-text-check.mjs
pnpm typecheck     # 6 packages
pnpm test          # domain unit tests (packages/domain/test, ~550, a few seconds)
(cd apps/api && pnpm exec nest build)   # the e2e API serves dist/main: rebuild after any API change
# e2e: 174 files, ~900 tests, ~35 s of tests once the API is up — see "e2e" below for HOW (never the dev DB)
```
CI (`.github/workflows/ci.yml`) also: `pnpm build`, a fresh DB + seed, the e2e on :4000, the browser tour
(`apps/web/test/tour.test.ts`, desktop + 375px) and "the worker boots and registers every job in JOBS".

## e2e — the rules
- **Never against the dev DB.** A file whose `before()` fails still runs `after()` with undefined ids, and
  `deleteMany({ where: { id: undefined } })` wipes whole tables (it happened, Nov 11 2026).
- `pnpm --filter @places/api test:e2e` uses `.env`'s `DATABASE_URL` (= the dev DB locally): only safe in CI.
- Locally use a separate DB `places_test` + an API on :4001. On the main dev Mac that is the wrapper
  `~/.local/toolchain/bin/places-e2e [files…]` (no args = all): it migrates `places_test` (no re-seed), starts
  `dist/main` on :4001 (log `/tmp/places-e2e-api.log`), runs `node --test`, stops the API.
  Elsewhere, the same by hand: `DATABASE_URL=<…>/places_test`, `prisma migrate deploy`, `PORT=4001 node dist/main`,
  then `API_URL=http://localhost:4001 node --env-file=../../.env --test test/<files>`.
- Tests sign in with `SEED_DEV_PASSWORD` (`helpers.ts` `PW`); the company default is `DEFAULT_PW` (= `.env`
  `DEFAULT_PASSWORD`, never printed). Both must be in `.env`.
- The browser tour signs in to the API on :4000 and creates a lead there: don't run it against the dev DB.
- Run only what a change touches first (globs below), the whole suite last.

### Which files for which area (`apps/api/test/<name>.e2e.test.ts`)
| Area | Files |
|---|---|
| Leads & routing | `lead*` `leads*` `no-answer` `routing` `visits` `visit-day` `drafts*` `draft-admin` `bulk` `imports` `home*` `search` `safwat-deals` |
| Calls / Telesales | `calls` `telesales-*` |
| Deals & contracts | `deal*` `done-deal-client` `tcr-reports` `commission-payout` `contracts` `installments` `usd-safe` |
| Finance | `finance*` `vouchers` `journal` `payroll` `bills` `claims` `statements` `cost-center` `auto-entries` `year-close` `insurance` `procurement` `office-assets` `rewards` |
| Inventory | `inventory*` `unit-*` `not-active*` `owner-data-access` `rented-tabs` `rent-until` `list-requests` `seats-*` `stale-units` `recommendations` `marketing-units` |
| Clients / companies | `clients*` `companies*` `company-*` |
| Access / auth | `access*` `auth` `handover` `field-permissions*` `page-parts` `my-photo` `mail` `push` `bell` |
| HR | `hr*` `attendance` `leaves` `holidays` `excuses` `warnings` `employee-file` `career` `fun-days` `people-care` `ideal` |
| KPIs / dashboards / reports | `kpi*` `dashboard*` `reports*` `target-*` `period` `exports` `companies-report` |
| Marketing & tasks | `campaigns` `posts` `marketing-*` `channel-types` `broadcasts` `tasks` `team-tasks` `in-team-tasks` `task-photos` `checklists` |
| Sheets / papers / files | `sheets` `papers` `documents*` `files` `unit-documents` |
| Other | `tickets` `settings-lists` `worker-push` `worker-days` (daily jobs on days off) |
Worker jobs are tested from these files by importing their tick functions (e.g. `kpiRefreshTick`).

## Writing e2e tests that don't flake
All files run **in parallel on one DB and one API**. Every flake seen so far was one of these:
1. **Another file's clean-up deletes rows mid-request.** Prisma reads relations in separate queries, so a list
   can find a visit/draft/installment whose lead/deal is already gone (500). Production never hard-deletes leads
   or deals; list reads skip such rows (`today.service`, `drafts.service`) or the test re-reads.
2. **New accounts are ACTIVE at once** when `DEFAULT_PASSWORD` is set. A `sales` test account joins today's order,
   the bulk split, the routing pools and a TL's team. If the role doesn't matter, use one nothing counts
   (`designer`); not `procurement` (the owners' dashboard lists Procurement custody).
3. **`findFirst` without `orderBy`** returns whichever row Postgres reaches first. Add `orderBy` and exclude the
   account the test checks against.
4. **Seed numbers aren't the client's**: a salesperson's commission % can be 0 in the test DB. Compare before/after
   instead of asserting `> 0`.
5. **Order-dependent results** (who gets the extra lead, who is first today) move while other files run (visits,
   sign-ins). Assert the split (sorted), then that the result matches the preview.
6. Shared settings and the calendar: wrap in `kpiQuarterLock` / `todayHolidayLock` / `calendarLock` (helpers.ts).
7. Counts compared across two reads: retry until a quiet moment (see `leads.e2e` summary test).
8. Mark what the file creates with `mark(stamp)` and delete only its own rows in `after()` (by stamp, never by an
   id that may be undefined).

## Running the whole thing locally (dev Mac)
`source ~/.local/toolchain/env.sh` first. Postgres `pnpm db:local`, Redis `pnpm redis:local`, files `pnpm files:local`.
- API (:4000): `cd apps/api && pnpm exec dotenv -e ../../.env -- nest start --watch` (plain `pnpm dev` fails to
  log in). Stale watchers hold the port: `pkill -f "nest.js start --watch"; pkill -f dist/main` first.
  Up when `curl localhost:4000/api/v1/auth/me` → 401.
- Web (:3000) runs in production mode: `cd apps/web && pnpm exec next build && pnpm exec next start -p 3000`.
  Any web/ui/contracts change needs that rebuild to show.
- Worker: `cd apps/worker && pnpm exec dotenv -e ../../.env -- node --watch src/main.ts` → "worker: up · N job(s)".
- Dev accounts sign in with the company default password (all are on it since `20261217100000_official_emails`):
  a browser check of signed-in pages needs the person at the keyboard to sign in.

## A full logic review (what worked on Dec 17)
1. One read-only reviewer per area (leads/calls · deals/finance/contracts · inventory/sheets/papers/clients/marketing
   · access/auth/hr/tickets/notifications · web screens), each told: no edits, no DB, no e2e; findings with
   file:line, a concrete scenario, a fix, and "unconfirmed" when unsure.
2. Verify each finding in the code; business rules the requirements don't settle go to the client (CLAUDE.md).
3. One fixer per area with **disjoint files**, told not to commit, not to touch the DB, not to run e2e; each adds
   domain tests and the e2e it needs (run later, together).
4. Review the diffs, then the full check above. Decisions still open with the client (Dec 17): payroll deductions
   approved from the 16th; photographers/Randa see owner data in marketing tasks; «Done» on a future visit;
   `ownedBy` with a null employee.
