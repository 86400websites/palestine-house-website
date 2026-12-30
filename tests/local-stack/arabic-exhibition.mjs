/* A different event, planned in Arabic: an embroidery exhibition whose
   budget, venue, date and programme all change after they were saved. */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { BASE, SHOTS, event, launch, modelRequests, newEvent, open, rows, say, seed, settled } from "./browser.mjs";

let count = 0;
const ok = (name) => { count += 1; console.log("ok", name); };
const reply = (text, update, marker = "<<<PH_PLAN_UPDATE>>>") => ({ text: `${text}\n${marker}\n${JSON.stringify(update)}`, chunk: 13, delayMs: 1 });
await seed();
const browser = await launch();
const page = await open(browser, { width: 390, height: 844, locale: "ar" });
const shot = (name) => page.screenshot({ path: `${SHOTS}/${name}.png` });
const card = page.locator(".pe-review-card");
const approve = async (name) => {
  await card.locator(".pe-btn").first().click();
  await page.locator(".pe-review").waitFor();
  if (name) await shot(name);
  await page.getByRole("button", { name: /^حفظ|^Save to event plan/ }).click();
  await page.locator(".pe-review").waitFor({ state: "detached" });
};
await newEvent(page);
await say(page, "أريد تنظيم معرض للتطريز الفلسطيني للعائلات في تورونتو، بعنوان خيوط الذاكرة. نتوقع 60 ضيفاً يوم 14 مارس 2027 من الساعة 13:00 إلى 16:00 في مكتبة الحي، والميزانية 2400 دولار كندي.",
  reply("فكرة جميلة. أقترح أن يبدأ المعرض بركن للقطع العائلية مع بطاقة قصيرة لكل قطعة، ثم ورشة غرز بسيطة للأطفال.\n\nالحضور المتوقع 60 ضيفاً، والميزانية CAD 2,400.", {
    facts: { title: "خيوط الذاكرة", category: "معرض", audience: "العائلات", expected_attendance: 60, event_date: "2027-03-14", start_time: "13:00", end_time: "16:00", venue: "مكتبة الحي", location: "تورونتو", budget_amount: 2400, currency: "CAD" },
    decisions: [{ text: "معرض لعدد 60 ضيفاً في مكتبة الحي", stage: "logistics", confirmed: true }],
    choices: ["نبدأ ببطاقات القطع العائلية", "نبدأ بورشة الغرز للأطفال"],
  }));
let e = event();
assert.deepEqual([e.expected_attendance, e.budget_amount, e.currency, e.event_date, e.venue, e.location], [60, 2400, "CAD", "2027-03-14", "مكتبة الحي", "تورونتو"]);
ok("facts stated in Arabic are saved without being asked again");
const bubble = page.locator(".pe-messages .pe-msg-bubble").last();
assert.equal(await bubble.evaluate((el) => getComputedStyle(el.querySelector("p")).direction), "rtl");
await shot("ar-01-reply");

await say(page, "اقترح برنامجاً وميزانية مفصلة وأضفهما إلى الخطة",
  reply("أضفت برنامجاً من 180 دقيقة وميزانية مفصلة إلى التحديث المقترح.", { plan_draft: {
    programme: "الاستقبال | 30\nجولة في القطع العائلية | 60\nورشة غرز للأطفال | 60\nضيافة وختام | 30",
    budget_breakdown: "طباعة البطاقات | 300 | تقدير\nمواد الورشة | 700 | تقدير\nالضيافة | 600 | تقدير\nنقل القطع | 400 | تقدير",
    logistics: "المكان: مكتبة الحي\nطاولات عرض على الجوانب",
  } }, "*PH_PLAN_UPDATE*"));
await approve("ar-02-review");
e = event();
assert.match(e.plan.programme, /ورشة غرز للأطفال \| 60/);
ok("programme and budget saved from Arabic");

const asked = (await modelRequests()).length;
await say(page, "تغيرت الخطة: خفضوا الميزانية إلى 1800 دولار كندي، وانقلوا المعرض إلى المركز الثقافي يوم 21 مارس 2027.",
  reply("سجلت التغييرات الثلاثة للمراجعة. تكفي البنود الحالية إذا خُفضت تكلفة مواد الورشة ونقل القطع.", {
    facts: { budget_amount: 1800, venue: "المركز الثقافي", event_date: "2027-03-21" } }));
const sent = JSON.stringify((await modelRequests())[asked]);
for (const known of ["2400", "مكتبة الحي", "2027-03-14", "60"]) assert.ok(sent.includes(known), known);
ok("the request carried everything already saved");
e = event();
assert.deepEqual([e.budget_amount, e.venue, e.event_date], [2400, "مكتبة الحي", "2027-03-14"]);
ok("saved details wait for approval");
await approve("ar-03-corrections");
e = event();
assert.deepEqual([e.budget_amount, e.venue, e.event_date, e.expected_attendance], [1800, "المركز الثقافي", "2027-03-21", 60]);
assert.deepEqual(e.decisions.filter((d) => d.status === "confirmed").map((d) => d.text), ["معرض لعدد 60 ضيفاً في المركز الثقافي"]);
assert.match(e.plan.logistics, /المركز الثقافي/);
ok("budget, venue and date corrected everywhere, attendance untouched");

await say(page, "غيّر البرنامج: اجعل الورشة 45 دقيقة والجولة 75 دقيقة",
  reply("عدّلت مدة الورشة والجولة، وبقي المجموع 180 دقيقة.", { plan_draft: { programme: "الاستقبال | 30\nجولة في القطع العائلية | 75\nورشة غرز للأطفال | 45\nضيافة وختام | 30" } }));
await approve("ar-04-programme");
assert.match(event().plan.programme, /\| 75\n.*\| 45/);
ok("programme corrected");
await say(page, "Please summarise for our English-speaking volunteers", reply("The exhibition خيوط الذاكرة welcomes 60 guests on 21 March 2027, 13:00 to 16:00.\n\nمرحباً بالمتطوعين في المركز الثقافي، الميزانية CAD 1,800.", {}));
const dirs = await page.locator(".pe-messages .pe-msg-bubble").last().locator("p").evaluateAll((ps) => ps.map((p) => getComputedStyle(p).direction));
assert.deepEqual(dirs, ["ltr", "rtl"]);
ok("a mixed reply keeps each paragraph in its own direction");
await shot("ar-05-mixed");
assert.deepEqual(await page.evaluate(() => window.__leaks), []);
assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
ok("nothing internal shown, nothing wider than the phone");

await page.goto(`${BASE}/my-events/${e.id}/plan?edit=1`);
await settled(page);
await page.locator("#pe-f-purpose").fill("تعريف الأطفال بفن التطريز الفلسطيني، والاحتفاء بقطع العائلات.");
await page.locator(".pe-save-bar", { hasText: /(?:^|\s)Saved/ }).waitFor();
assert.equal(await page.locator("#pe-f-purpose").evaluate((el) => getComputedStyle(el).direction), "rtl");
assert.match(rows(`select purpose from planning_events where id='${e.id}'`)[0].purpose, /الاحتفاء/);
ok("Arabic typed into the plan is right to left and saved");
await shot("ar-06-edit");
const word = await page.request.get(`${BASE}/api/planning/${e.id}/word`);
assert.equal(word.status(), 200);
writeFileSync(`${SHOTS}/../khuyut.docx`, await word.body());
await page.goto(`${BASE}/my-events/${e.id}/plan`);
await settled(page);
await page.screenshot({ path: `${SHOTS}/ar-07-plan.png`, fullPage: true });
await page.pdf({ path: `${SHOTS}/../khuyut.pdf`, format: "A4", preferCSSPageSize: true });
ok("Arabic Word and PDF made");
console.log(`${count} passed`);
await browser.close();
