import { chromium, type Page } from "playwright-core";
const WEB = "http://localhost:3000", TAG = process.env.TAG!, LEAD = process.env.LEAD!, OUT = process.env.OUT!;
const browser = await chromium.launch();
const results: string[] = [];
const ok = (name: string, pass: boolean, extra = "") => results.push(`${pass ? "PASS" : "FAIL"} ${name}${extra ? ` · ${extra}` : ""}`);
async function as(email: string): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, locale: "ar-EG" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => results.push(`FAIL page error (${email}) ${e.message.slice(0, 120)}`));
  const r = await page.request.post(`${WEB}/api/v1/auth/login`, { data: { email, password: process.env.SEED_DEV_PASSWORD } });
  if (!r.ok()) throw new Error(`login ${email} ${r.status()}`);
  return page;
}
const settle = (p: Page) => p.waitForLoadState("networkidle").catch(() => {});
const drawerText = async (p: Page) => {
  let all = await p.locator("body").innerText();
  const tabs = p.locator(".drawer [role=tab], .sheet [role=tab], aside[role=dialog] [role=tab], [role=dialog] [role=tab]");
  for (let i = 0; i < await tabs.count(); i++) { await tabs.nth(i).click().catch(() => {}); await settle(p); all += "\n" + await p.locator("body").innerText(); }
  return all;
};

// 1 · a comment for the Team Leader, from Nancy, on its own (no move)
const nancy = await as("nancy.islam@places.com");
await nancy.goto(`${WEB}/leads?open=${LEAD}`); await settle(nancy);
const box = nancy.getByPlaceholder("اكتب للتيم ليدر حاجة عن الليد ده");
ok("TL comment box shows for the Office Manager", await box.count() === 1);
await box.fill(`${TAG} تابع العميل ده بنفسك`);
await nancy.getByRole("button", { name: "ابعت للتيم ليدر" }).click();
await nancy.getByText("الكومنت وصل للتيم ليدر").first().waitFor({ timeout: 8000 }).then(() => ok("TL comment sent (toast)", true), () => ok("TL comment sent (toast)", false));
await settle(nancy);
ok("Nancy sees it with «للتيم ليدر بس»", (await drawerText(nancy)).includes(TAG) && await nancy.getByText("للتيم ليدر بس").count() > 0);
await nancy.screenshot({ path: `${OUT}/flow-tlcomment-nancy.png` });
const sales = await as(process.env.SALES!);
await sales.goto(`${WEB}/leads?open=${LEAD}`); await settle(sales);
ok("the salesperson on the lead does NOT see it (Activity + Logs)", !(await drawerText(sales)).includes(TAG));
const tl = await as(process.env.TL!);
await tl.goto(`${WEB}/leads?open=${LEAD}`); await settle(tl);
ok("his Team Leader sees it", (await drawerText(tl)).includes(TAG));
const bell = await tl.request.get(`${WEB}/api/v1/notifications?pageSize=20`);
ok("his Team Leader got the notification", (await bell.text()).includes(TAG));
const salesBell = await sales.request.get(`${WEB}/api/v1/notifications?pageSize=20`);
ok("the salesperson got no notification", !(await salesBell.text()).includes(TAG));

// 2 · companies sheet: «شركة جديدة» with every column, then open it and edit
await nancy.goto(`${WEB}/companies`); await settle(nancy);
await nancy.getByRole("button", { name: "شركة جديدة" }).first().click();
const modal = nancy.locator("[role=dialog], .modal").last();
await modal.locator("input[name=name]").fill(`${TAG} شركة`);
await modal.locator("select[name=category]").selectOption({ index: 1 });
await modal.locator("input[name=number]").fill(`0155${Date.now().toString().slice(-7)}`);
await modal.locator("input[name=contactName]").fill("أستاذ تجربة");
await modal.locator("input[name=email]").fill("test@example.com");
await modal.locator("input[name=currentLocation]").fill("المعادي");
await modal.getByRole("button", { name: "أضف" }).click();
await nancy.getByText("اتضافت للشيت").first().waitFor({ timeout: 8000 }).then(() => ok("company added (toast)", true), () => ok("company added (toast)", false));
await nancy.locator("input[type=search]").first().fill(TAG); await nancy.waitForTimeout(900); await settle(nancy);
const row = nancy.getByText(`${TAG} شركة`).first();
ok("the new company is in the sheet", await row.count() > 0);
await row.click(); await nancy.waitForTimeout(500);
const edit = nancy.locator("[role=dialog], .modal").last();
ok("clicking it opens all its details", (await edit.locator("input[name=contactName]").inputValue()) === "أستاذ تجربة" && (await edit.locator("input[name=currentLocation]").inputValue()) === "المعادي");
await nancy.screenshot({ path: `${OUT}/flow-company-edit.png` });
await edit.locator("input[name=contactName]").fill("أستاذة تجربة");
await edit.getByRole("button", { name: "احفظ" }).click();
await nancy.getByText("اتعدّلت").first().waitFor({ timeout: 8000 }).then(() => ok("company edited (toast)", true), () => ok("company edited (toast)", false));

// 3 · Calls «+ رقم» from Nancy (Office Manager) and from the salesperson
for (const [who, page] of [["Office Manager", nancy], ["salesperson", sales]] as const) {
  await page.goto(`${WEB}/calls`); await settle(page);
  await page.getByRole("button", { name: "+ رقم" }).first().click();
  const m = page.locator("[role=dialog], .modal").last();
  await m.locator("input").nth(2).fill(`${TAG} رقم ${who}`);
  await m.getByRole("button", { name: "سجّل" }).click();
  await page.getByText("اتضاف · ظهر في").first().waitFor({ timeout: 8000 }).then(() => ok(`«+ رقم» by the ${who}`, true), () => ok(`«+ رقم» by the ${who}`, false));
  await page.getByRole("tab", { name: /زوّدتها بنفسي/ }).first().click(); await settle(page);
  ok(`it shows in «زوّدتها بنفسي» (${who})`, await page.getByText(`${TAG} رقم ${who}`).count() > 0);
}
ok("no «مراجعة منار» tab on Calls", await nancy.getByText(/مراجعة منار/).count() === 0);
await nancy.getByRole("button", { name: "اطلب شيت من الانفنتوري" }).first().click(); await nancy.waitForTimeout(500);
ok("«اطلب شيت من الانفنتوري» opens for the Office Manager", await nancy.locator("[role=dialog], .modal").count() > 0);
await nancy.keyboard.press("Escape");
await nancy.screenshot({ path: `${OUT}/flow-calls-nancy.png` });

// 4 · Manar's Not Active page: no «نتايج الكولز» card
const manar = await as("manar.ahmed@places.com");
await manar.goto(`${WEB}/notactive`); await settle(manar);
ok("no «نتايج الكولز» review card on Manar's Not Active", await manar.getByText("نتايج الكولز").count() === 0);

// 5 · the deal form: the expected commission isn't required
await nancy.goto(`${WEB}/leads`); await settle(nancy);
const dealBtn = nancy.getByRole("button", { name: /Done Deal/ }).first();
if (await dealBtn.count()) {
  await dealBtn.click(); await nancy.waitForTimeout(800);
  const c = nancy.locator("input[name=commissionOwner]");
  ok("deal form: expected commission is not required", await c.count() > 0 && !(await c.evaluate((e) => (e as HTMLInputElement).required)));
  await nancy.keyboard.press("Escape");
} else ok("deal form opened", false, "no Done Deal button for this account");
await browser.close();
console.log(results.join("\n"));
