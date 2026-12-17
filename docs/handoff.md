# Handoff — where the work stands (read first when you pick this project up)

Written for the next AI model/session working with **Ahmed Elalfy** (developer, runs the live server; GitHub
`ahmedelalfy20`) on `Ziad-Sameh-OJO/places-erp`. Last updated **Dec 17 2026 (evening)**. Update this file at the end of every
session: what changed, what is waiting, what was decided.

## 1. State right now
- `main` = `origin/main` at `845b7a98` (PR #721 merged, CI green).
- **Two local branches, not pushed yet** (push only on «ارفع»), stacked:
  1. `feature/leads-stage-cards` (4 commits, client 17/12 leads requests). It holds **two migrations**, so it should
     be split into two PRs, or the migrations folded into one (one migration per PR).
  2. `feature/client-17-12-meeting`, cut from (1). It has no migration. The client meeting of 17/12:
     - tickets: «مفتوحة» tile + tab; settled tickets leave «طلباتي» / «تيكتات ليا» / the department tab for «اتقفلت»;
       a Resolved ticket still takes a chat, and «رجوع مرحلة» moves it back to In Progress (`POST /tickets/:id/reopen`).
     - finance: «التحصيلات» tab, straight under finance (`/finance/collections`, part `tabCollections`). It is the old
       contracts collections report, with the contracts module still off.
     - finance «Cost Center»: «كشف مصروف» (`/finance/cost-center/expenses`). Filters: an expense with its
       sub-accounts, a period, the person (the voucher's partyId / the custody holder / the recipient's name).
     - reports & targets: the KPI score of the quarter instead of the showings column; the team average
       (`TargetRow.kpi`, `TeamRow.kpiAvg`, field key `kpi`).
     - reports: «تحليل الموظفين» tab (part `tabPeople`, `/reports/people[/:id]`). Covers attendance, leaves,
       penalties, tickets, tasks, KPIs, a salesperson's leads and target, a TL's team and 1:1s, month-by-month charts.
  When pushing: merge (1) first, then (2) as its own PR.
- «اعمل اد للـ KPIs عند السوبر ادمن والدايركتور» (17/12): the director here means the Office Manager, Nancy. It already
  works: both roles hold every `kpis` action, and the «كل الشركة» tab lists everyone without a card, with «اعمل كارت».
  The local DB has no cards (all removed), and 2026-Q4 is open. Covered by `kpi-office-manager.e2e.test.ts`.
- **The live server has none of #719, #720 or #721 yet.** Ahmed deploys it himself. Before deploying, the
  server's API `.env` needs `DEFAULT_PASSWORD=…` (the company default; Ahmed has it), or nobody can sign in;
  migrations run on deploy (they change every email to `@places-egy.com` and put all accounts on the default).
- Local run: Postgres, Redis, files, API :4000, web :3000 (production build), worker (one copy). See
  `docs/testing.md` «Running the whole thing locally». Phone on the office Wi-Fi: `http://<ipconfig getifaddr en0>:3000`.

## 2. How Ahmed wants to work (follow exactly)
- **Everything he sees in Egyptian Arabic**: replies, progress lines, the task list, command descriptions, questions,
  PR titles/descriptions. Describe changes as he will see them in the system (page, button, who sees what), not
  files or code. Report each finished piece right away with ✅. Code, comments and AI docs stay English.
- **Local first.** Edits go live on his machine at once (restart API / rebuild web as needed). Commit locally on a
  branch. **Push / PR / merge only when he says «ارفع»**; then merge after CI passes. «ادمج» = merge once CI is green.
- Before working: pull new `main` commits (others push too: Ziad, Saud-karim), install, migrate, restart.
- A change asked in one Team Leader's account applies to all four TLs (Abdallah Sleem, Abdelrahman Younis,
  Mahmoud Ali, Moustafa Ezzat).
- Business rule not settled by the requirements → stop and ask (CLAUDE.md). Squash merges only.
- Leave Dependabot PR #695 alone.

## 3. Hard rules (learned the hard way)
- **Never run e2e against the dev DB** (it wiped his local data once). Use the separate `places_test` flow in
  `docs/testing.md`. Never reset the dev DB.
- **The company default password is a secret**: only in `.env` (`DEFAULT_PASSWORD`). Never print, commit, log, put
  in memory, or type it in a browser. Signed-in browser checks need Ahmed to sign in himself.
- Settings can hold **emails** (`procurementBigApprovers`): any future email change must map them too.
- One migration per PR; never edit a merged migration. Audit in the same transaction. Deny-by-default auth.
- Stop only processes you started; check for an old worker/API copy first (`ps aux | grep "node --watch src/main.ts"`,
  `lsof -iTCP:4000 -sTCP:LISTEN`).
- `api.github.com` is slow from this Mac: wrap `gh` calls in retries. gh: `~/.local/toolchain/gh/bin/gh`.

## 4. Decisions already taken (don't re-ask)
- Official emails + one shared default password for everyone; **no forced password change** at first sign-in — not
  even for Super Admin / CEO / finance / HR (Ahmed said «لا» on Dec 17 after being warned). He'll say if that changes.
- Sara Abdelhalim's account is closed (DISABLED, not deleted); HR account = `hr.manager@places-egy.com`.
- A bulk lead import does **not** take the routing lock (a 2-minute import would block every new lead).
- The rotation: an SLA / No Answer pull uses a turn like a new lead (M-01 2.4); the one it leaves is skipped in place.

## 5. Waiting on the client (don't change without an answer)
- HR can approve the month's deductions from the 16th: absences/KPIs after that miss payroll.
- Photographers and Randa see the owner's name/phone in marketing tasks but not in the inventory.
- A visit can be marked «Done» before its time.
- `ownedBy` scope for an account with no employee record (reachable only by system/seed accounts).
- Not raised yet: the notifications sender is still `notifications@places.com` (setting «notificationsFrom» and
  `MAIL_FROM`); with the company on `places-egy.com` the mail server may need the new domain.

## 6. What happened recently (for context)
- Dec 14–16: client requests from 14/12 and Nancy's per-part permissions (#705–#718).
- Dec 17: official emails + default password (#719); a full logic review of every area, ~55 fixes, new tests,
  `docs/testing.md` (#720); the last two official emails + the approvers' list fix + this handoff file (#721).

## 7. Where to look
- `CLAUDE.md` / `AGENTS.md`: project rules and structure. `docs/testing.md`: how to test and run locally.
- `docs/requirements/requirements.md` (generated), `docs/tasks.md`, `docs/roadmap.md`, `demo/design-2/`.
