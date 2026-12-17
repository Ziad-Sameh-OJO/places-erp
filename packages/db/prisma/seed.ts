/**
 * Seed: the real organisation from the client's files — the 18 roles and their permission matrix, the 36 people
 * (KPI file + the 4 Team Leaders and their 18 salespeople, teams A–D), and the M-13 lists (areas, channels…).
 * Safe to run again: everything is an upsert, and settings the admin already changed are left alone.
 *
 * The chart of accounts is the accountant's own (M-07, 4 Nov · docs/requirements/sources/chart-of-accounts.md): every
 * account from chart.json, a child under the longest code that starts its code. No opening balances: those are entered
 * in the app on the start date (9.5).
 *
 * Accounts are created on the company's default password (client 17/12: DEFAULT_PASSWORD on the server; each person
 * makes his own at the first sign-in). Only in development, when SEED_DEV_PASSWORD is set in .env, they are ACTIVE with
 * that password so the team can sign in locally.
 */
import { readFileSync } from "node:fs";
import { hash } from "@node-rs/argon2";
import { prisma } from "../src/index.ts";
import { defaultFieldRules } from "@places/domain";

interface SeedRole { key: string; label: string; tier: string; scope: "own" | "team" | "dept" | "all"; permissions: Record<string, string[]> }
interface SeedKpiItem {
  title: string; weight: number; targetText: string; source: string; method: string; module: string | null; direction: string; goal: number;
  required?: number; report?: string; metric?: string | null; params?: { ids?: string[] } & Record<string, string | number | string[]>; enteredBy?: string[];
}
interface SeedKpiCard { follower: string | null; items: SeedKpiItem[] }
interface SeedKpis { quarter: string; cards: Record<string, SeedKpiCard>; sales: SeedKpiCard; teamLeaders: { quarter: string; people: string[]; card: SeedKpiCard } }
interface SeedAccount { code: string; name: string; kind?: string }
interface SeedPerson { ref: string; name: string; nameAr?: string; email: string; department: string; roles: string[]; teamLeader?: string; manager?: string; team?: string; dashboard?: string }

/** The settings that are lists (contracts LIST_DEFAULTS · M-13 «القوايم»). */
const LIST_KEYS = new Set(["areas", "channels", "companyCategories", "vendors", "paymentPlans", "finishings", "interactionTypes", "mkTaskTypes", "ticketDepts"]);

const load = <T>(file: string): T => JSON.parse(readFileSync(new URL(`./seed-data/${file}`, import.meta.url), "utf8"));

async function main() {
  const roles = load<SeedRole[]>("roles.json");
  const people = load<SeedPerson[]>("people.json");
  const devPassword = process.env.NODE_ENV !== "production" ? process.env.SEED_DEV_PASSWORD : undefined;
  const passwordHash = devPassword ? await hash(devPassword, { memoryCost: 19_456, timeCost: 2, parallelism: 1 }) : null;

  const roleIds = new Map<string, string>();
  for (const r of roles) {
    const data = { label: r.label, tier: r.tier, scope: r.scope.toUpperCase() as "OWN" | "TEAM" | "DEPT" | "ALL", builtIn: true };
    const existing = await prisma.role.findUnique({ where: { key: r.key } });
    // a role that already exists keeps whatever the admin changed in its matrix
    const role = existing ?? (await prisma.role.create({ data: { key: r.key, ...data,
      permissions: { create: Object.entries(r.permissions).map(([module, actions]) => ({ module, actions })) },
      fieldRules: { create: defaultFieldRules(r.key).map(({ module, field, mode }) => ({ module, field, mode })) } } })); // 2.36
    roleIds.set(r.key, role.id);
  }

  const employeeIds = new Map<string, string>();
  const userIds = new Map<string, string>();
  for (const p of people) {
    // in development the dev password (and not the company's default one) opens every seeded account
    const account = passwordHash ? { status: "ACTIVE" as const, passwordHash, defaultPassword: false } : {};
    // client 17/12: elsewhere a new account signs in with the company's default password (DEFAULT_PASSWORD) and makes
    // its own at once. Only on create: seeding again never puts an account back on the default password.
    const fresh = passwordHash ? account : { status: "ACTIVE" as const, defaultPassword: true };
    const known = await prisma.user.findUnique({ where: { email: p.email } });
    const user = known
      // 14.1: the dashboard layout is only filled when empty (a change made in the app stays)
      ? await prisma.user.update({ where: { id: known.id }, data: { ...account, ...(p.dashboard && !known.dashboard ? { dashboard: p.dashboard } : {}) } })
      : await prisma.user.create({ data: { email: p.email, ...fresh, dashboard: p.dashboard ?? null, roles: { create: p.roles.map((key, i) => ({ roleId: roleIds.get(key)!, primary: i === 0 })) } } });
    const jobTitle = roles.find((r) => r.key === p.roles[0])?.label ?? p.roles[0]!;
    // salary, target and commission are entered by HR / management in the app, not seeded
    const emp = await prisma.employee.upsert({
      where: { userId: user.id },
      create: { userId: user.id, name: p.name, jobTitle, department: p.department, salary: 0, team: p.team ?? null },
      update: {},
    });
    // client, 17 Nov: account names in English, as in the email. A name still the Arabic one this seed first wrote is
    // renamed; one changed in the app since then stays.
    if (p.nameAr && emp.name === p.nameAr) await prisma.employee.update({ where: { id: emp.id }, data: { name: p.name } });
    employeeIds.set(p.ref, emp.id);
    userIds.set(p.ref, user.id);
  }
  // second pass, the org structure (M-09 7.2, KPI file): a salesperson's TL, and everyone's direct manager —
  // `manager` in people.json, or the TL for salespeople. Only empty fields are filled: changes made in the app stay.
  const ref = (r: string) => employeeIds.get(r) ?? (() => { throw new Error(`people.json: unknown ref ${r}`); })();
  for (const p of people) {
    const id = ref(p.ref);
    if (p.teamLeader) await prisma.employee.updateMany({ where: { id, teamLeaderId: null }, data: { teamLeaderId: ref(p.teamLeader) } });
    const boss = p.manager ?? p.teamLeader;
    if (boss) await prisma.employee.updateMany({ where: { id, managerId: null }, data: { managerId: ref(boss) } });
  }
  const settings = load<Record<string, unknown>>("settings.json");
  for (const [key, value] of Object.entries(settings)) {
    // the lists are {value, active} (12.7); seed-data keeps them as plain text, every value active
    const stored = LIST_KEYS.has(key) && Array.isArray(value) ? value.map((v) => ({ value: v, active: true })) : value;
    await prisma.setting.upsert({ where: { key }, create: { key, value: stored as object }, update: {} });
  }
  const chart = load<SeedAccount[]>("chart.json");
  const accountIds = new Map<string, string>();
  for (const a of [...chart].sort((x, y) => x.code.length - y.code.length)) {
    const parent = chart.filter((p) => a.code.startsWith(p.code) && p.code.length < a.code.length).sort((x, y) => y.code.length - x.code.length)[0];
    const nature = a.code[0] === "1" || a.code[0] === "5" ? "dr" : "cr"; // assets and expenses are debit (ledger.ts natureOf)
    const row = await prisma.account.upsert({
      where: { code: a.code },
      create: { code: a.code, name: a.name, nature, kind: a.kind ?? null, fixed: true, parentId: parent ? accountIds.get(parent.code)! : null },
      update: {}, // an account the accountant renamed keeps its name
    });
    accountIds.set(a.code, row.id);
  }
  // M-12 · the client's Q4 2026 KPI cards (11.1): the 14 from the file, the salespeople's card under their TL, and the TLs'
  // draft from next quarter. A card that already exists is left as it is, so changes made in the app stay.
  const kpi = load<SeedKpis>("kpi-q4-2026.json");
  const kpiCard = async (quarter: string, who: string, c: SeedKpiCard) => {
    const employeeId = employeeIds.get(who)!;
    if (await prisma.kpiCard.findUnique({ where: { quarter_employeeId: { quarter, employeeId } } })) return 0;
    const follower = c.follower === "teamLeader" ? people.find((p) => p.ref === who)!.teamLeader! : c.follower;
    await prisma.kpiCard.create({ data: { quarter, employeeId, followerId: follower ? ref(follower) : null,
      items: { create: c.items.map((it, position) => ({ ...it, position,
        enteredBy: (it.enteredBy ?? ["follower"]).map((x) => userIds.get(x) ?? x),
        params: it.params?.ids ? { ...it.params, ids: it.params.ids.map((x) => ref(x)) } : (it.params ?? {}) })) } } });
    return 1;
  };
  let kpiCards = 0;
  for (const [r, c] of Object.entries(kpi.cards)) kpiCards += await kpiCard(kpi.quarter, r, c);
  for (const p of people.filter((x) => x.teamLeader)) kpiCards += await kpiCard(kpi.quarter, p.ref, kpi.sales);
  for (const r of kpi.teamLeaders.people) kpiCards += await kpiCard(kpi.teamLeaders.quarter, r, kpi.teamLeaders.card);
  await prisma.kpiQuarter.upsert({ where: { id: kpi.quarter }, create: { id: kpi.quarter }, update: {} });
  await prisma.kpiBands.upsert({ where: { id: "default" }, create: {}, update: {} });
  // M-12 · the scheduled reports from the demo meeting of 4 Nov (11.10 · 11.12); changes made in the app stay
  const reports = [
    { id: "sr-weekly-performance", name: "أداء السيلز الأسبوعي", kind: "auto", freq: "weekly", day: 0, time: "09:00", fmt: "Excel", content: "performance", recipients: ["tl", "admin"] },
    // M-03 3.1 · 2.18: counted by the system at the end of the working day, approved by Manar, then sent to the management
    { id: "sr-inventory-daily", name: "التقرير اليومي للانفنتوري", kind: "auto", freq: "daily", day: 0, time: "19:00", content: "inventory", preparedBy: ["inventory"], recipients: ["admin", "officemgr"], on: false }, // client 14/12: the daily reports are switched off
    { id: "sr-monthly-performance", name: "تقرير الأداء الشهري", kind: "auto", freq: "monthly", day: 1, time: "09:00", fmt: "Excel", content: "performance", recipients: ["admin", "officemgr", "salesdir", "tl"] },
    { id: "sr-daily", name: "التقرير اليومي", kind: "handin", freq: "daily", day: 0, time: "18:00", daily: true, on: false, remindMin: 60, recipients: ["ops", "follower"], lateNotify: ["follower"], // client 14/12: the Daily Report is out of the system
      preparedBy: ["sales", "telesales", "ops", "inventory", "inventory_staff", "resale", "marketing", "photographer", "designer", "hr", "accountant", "procurement", "officemgr", "tl"] },
    // 11.9 · Rahma hands it in by the 30th (demo SR-7); on time it counts in her «تقرير المنافسين الشهري» item
    { id: "sr-competitors", name: "تقرير المنافسين الشهري", kind: "handin", freq: "monthly", day: 30, time: "17:00", fmt: "PDF", remindMin: 1440,
      preparedBy: [userIds.get("u11")!], recipients: [userIds.get("u1")!], lateNotify: [userIds.get("u1")!] },
  ];
  for (const r of reports) await prisma.scheduledReport.upsert({ where: { id: r.id }, create: r, update: {} });
  console.log(`seed: ${Object.keys(settings).length} settings · ${roles.length} roles · ${people.length} people · ${chart.length} accounts · ${kpiCards} new KPI cards · ${passwordHash ? "ACTIVE with the dev password" : "new ones on the default password"}`);
}

main().finally(() => prisma.$disconnect());
