# Handoff — where the work stands (read first when you pick this project up)

Written for the next AI model/session working with **Ahmed Elalfy** (developer, runs the live server; GitHub
`ahmedelalfy20`) on `Ziad-Sameh-OJO/places-erp`. Last updated **Dec 22 2026**. Update this file at the end of every
session: what changed, what is waiting, what was decided.

## 1. State right now
- `main` = `origin/main` at `6b0e9870`. **Local branch `feature/M-07-payroll-paid-sheet` waits for «ارفع»** (Dec 22, the
  open technical items of issue #690; one migration, `20261222130000_payroll_line_split`):
  - payroll: a paid month shows what was paid, from the run's lines (it was recomputed: a raise, a leaver or a settled
    advance changed it). Runs paid before the migration show the split only while it still adds up.
  - finance: an account shows under its parents in the entry, bills, claims, payroll, the expense statement and pickers.
  - tests: two broke by the calendar (a fixed 2026-12-20; a leave falling in January). **CI on `main` fails from Dec 21
    until this is merged.**
  - `infra/docker`: Node 24, the Prisma client, Chromium for PDFs; the web takes `API_URL` / `FILES_URL` as build args.
- Issue #690, already done before (tick them): the dollar safe's running balance, the pay method's field permission,
  the push allowlist, the Word templates' zip check. The hand-written `payroll_pay_method` migration has no drift
  (all 172 migrations on an empty database = the schema). Its §2 waits on the client.
- Merged on Dec 17 evening, from the client requests of 17/12:
  - #723 · leads: a broker's company, whose the mobile is, «Waiting to know», the budget per m² or total. Migration
    `20261217200000_lead_budget_unit_phone_owner`.
  - #724 · leads: any mobile as typed, the «Referral» name, a sale team and a rent team in the routing (setting
    `salesLines`, each line keeps its own turn `cursor[area|rent|sale]`), the stage cards. Migration
    `20261217210000_lead_referrer_name`.
  - #725 · the meeting (no migration):
    - tickets: the «مفتوحة» tile + tab; settled tickets leave the personal tabs for «اتقفلت»; a Resolved ticket still
      chats; «رجوع مرحلة» via `POST /tickets/:id/reopen`.
    - finance: «التحصيلات» under finance (`/finance/collections`, the old contracts report with the contracts still off).
    - finance «كشف مصروف» on the Cost Center (`/finance/cost-center/expenses`).
    - reports: the KPI score instead of the showings, and the team KPI average.
    - reports: «تحليل الموظفين» (`/reports/people[/:id]`, part `tabPeople`).
- «Add KPIs» for the Super Admin and the Office Manager (Nancy) already works: both hold every `kpis` action, and
  «كل الشركة» lists everyone without a card with «اعمل كارت». The local DB has no cards; 2026-Q4 is open.
- Open question: «التحصيلات» is the contracts installments report, so it is empty while no contracts are entered. If
  the client meant the deal commission collections, it changes.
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
