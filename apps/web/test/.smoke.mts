import { chromium, devices, type Page } from "playwright-core";
const WEB = "http://localhost:3000";
const ACCOUNTS = (process.env.ACCOUNTS ?? "").split(" ").filter(Boolean).map((x) => x.split("="));
const browser = await chromium.launch();
const problems: string[] = [];
let visited = 0, tabsClicked = 0;
async function watch(page: Page, who: string, where: () => string) {
  page.on("pageerror", (e) => problems.push(`${who} ${where()} PAGE-ERROR ${e.message.slice(0, 160)}`));
  page.on("console", (m) => { if (m.type() === "error" && !/favicon|Failed to load resource/.test(m.text())) problems.push(`${who} ${where()} CONSOLE ${m.text().slice(0, 160)}`); });
  page.on("response", (r) => {
    const u = r.url();
    if (u.includes("/api/v1/") && (r.status() >= 500 || r.status() === 403)) problems.push(`${who} ${where()} API ${r.status()} ${r.request().method()} ${u.replace(WEB, "").slice(0, 110)}`);
  });
}
for (const [role, email] of ACCOUNTS) {
  for (const phone of process.env.PHONE ? [false, true] : [false]) {
    const who = `${role}${phone ? "/phone" : ""}`;
    const ctx = await browser.newContext(phone ? { ...devices["iPhone 13"], locale: "ar-EG" } : { viewport: { width: 1360, height: 860 }, locale: "ar-EG" });
    const page = await ctx.newPage();
    let at = "/";
    await watch(page, who, () => at);
    const r = await page.request.post(`${WEB}/api/v1/auth/login`, { data: { email, password: process.env.SEED_DEV_PASSWORD } });
    if (!r.ok()) { problems.push(`${who} LOGIN ${r.status()}`); await ctx.close(); continue; }
    await page.goto(`${WEB}/`); await page.waitForLoadState("networkidle");
    // the pages in his menu (on the phone the «المزيد» sheet holds them too: read the desktop list instead)
    const links = phone ? (process.env[`PAGES_${role}`] ?? "").split(",").filter(Boolean)
      : [...new Set(await page.locator("aside a[href^='/'], nav a[href^='/']").evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).getAttribute("href")!.split("?")[0]!)))];
    if (!phone) console.log(`PAGES_${role}=${links.join(",")}`);
    for (const href of ["/", ...links.filter((h) => h !== "/")]) {
      at = href;
      try {
        await page.goto(`${WEB}${href}`, { waitUntil: "networkidle", timeout: 30000 });
        visited++;
        if (await page.getByText("Application error").count()) problems.push(`${who} ${href} CRASH`);
        if (phone) {
          const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
          if (over > 2) problems.push(`${who} ${href} OVERFLOW ${over}px`);
        }
        const tabs = page.locator("[role=tab]");
        const n = Math.min(await tabs.count(), 12);
        for (let i = 0; i < n; i++) {
          const tab = tabs.nth(i);
          if (!(await tab.isVisible())) continue;
          const label = (await tab.innerText()).trim().split("\n")[0];
          at = `${href} [${label}]`;
          await tab.click({ timeout: 5000 }).catch(() => {});
          await page.waitForLoadState("networkidle").catch(() => {});
          tabsClicked++;
          if (await page.getByText("Application error").count()) { problems.push(`${who} ${at} CRASH`); await page.goto(`${WEB}${href}`); }
        }
      } catch (e) { problems.push(`${who} ${href} NAV ${(e as Error).message.slice(0, 100)}`); }
    }
    await ctx.close();
  }
}
await browser.close();
console.log(`visited=${visited} tabs=${tabsClicked} problems=${problems.length}`);
for (const p of [...new Set(problems)]) console.log(p);
