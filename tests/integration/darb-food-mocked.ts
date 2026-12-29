/* Synthetic eleven-turn integration fixture. Uses the real planning SQL,
   provider adapter, memory/update helpers and Word builder; it does NOT run
   the HTTP route or a browser. The provider fetch is an in-process mock. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import mammoth from "mammoth";
import { createGeminiProvider } from "../../src/lib/planning/ai/gemini";
import { StreamSplitter, UPDATE_MARKER } from "../../src/lib/planning/ai/stream-split";
import { buildSystemInstruction } from "../../src/lib/planning/ai/system-instruction";
import { buildModelContext, mergeAiUpdate, selectRecentMessages } from "../../src/lib/planning/memory";
import { computeProgress } from "../../src/lib/planning/progress";
import { parseAiUpdate } from "../../src/lib/planning/updates";
import { buildPlanWord } from "../../src/lib/planning/plan-word";
import { makeEvent } from "../unit/planning-fixtures";
import type { PlanningMessage, PlanningEvent } from "../../src/lib/planning/types";

async function main() {
  if (!process.env.DARB_PGLITE_MODULE) throw new Error("Set DARB_PGLITE_MODULE to a local PGlite entry point");
  const { PGlite } = await import(pathToFileURL(process.env.DARB_PGLITE_MODULE).href);
  const db = new PGlite();
  const user = "00000000-0000-4000-8000-000000000001";
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to anon,authenticated;
    create table public.profiles(id uuid primary key references auth.users,is_approved boolean not null);
    create function public.is_approved() returns boolean language sql stable security definer set search_path='' as $$
      select exists(select 1 from public.profiles where id=auth.uid() and is_approved) $$;
    revoke all on function public.is_approved() from public,anon; grant execute on function public.is_approved() to authenticated;
    insert into auth.users values ('${user}'); insert into public.profiles values ('${user}',true);`);
  await db.exec(`create table public.program_library_entries(id uuid primary key, collection text not null, is_published boolean not null, updated_at timestamptz not null);
    create function public._program_library_visible(p_id uuid) returns boolean language sql stable as $$ select is_published from public.program_library_entries where id=p_id $$;`);
  const withHistory = process.env.DARB_FIXTURE_WITH_HISTORY === "1";
  const migrations = ["0035_event_planning.up.sql", "0036_ai_trust_boundary.up.sql", "0044_darb_ai_catalogue.up.sql", "0046_darb_pending_drafts.up.sql", "0048_darb_accepted_resources.up.sql"];
  if (withHistory) migrations.push("0047_darb_decision_history.up.sql");
  for (const name of migrations) {
    await db.exec(await readFile(`supabase/sql/migrations/${name}`, "utf8"));
  }
  const film = "00000000-0000-4000-8000-000000000010";
  await db.exec(`insert into public.program_library_entries values ('${film}','films',true,'2026-01-01');
    insert into public.darb_ai_catalogue(entry_id,approved,source_updated_at,expires_at,title,category) values ('${film}',true,'2026-01-01','2099-01-01','[Sample] Film','film');`);
  await db.exec(`set request.jwt.claim.sub='${user}'; set role authenticated`);
  const eventId = (await db.query("select public.planning_create_event($1,$2,$3,$4) as id", [crypto.randomUUID(),"Palestine Food Nights",null,null])).rows[0].id;
  await db.query("select public.planning_set_ai_consent($1,true)", ["2026-12"]);
  await db.exec("reset role");
  const messages = [
    "I want to organise a series of Palestinian food nights for the local non-Palestinian community. I believe food is a powerful way to introduce people to Palestinian culture. Help me develop this idea into a meaningful experience.",
    "I like the idea of a communal dinner that combines Palestinian food, storytelling and cultural exchange. How can we make it different from a traditional dinner?",
    "Most of our guests will have very little knowledge of Palestine. How can we make the evening welcoming, engaging and culturally meaningful without overwhelming them?",
    "Let's include shared tables, personal stories behind the dishes and interactive conversations. Design the guest experience from arrival to departure.",
    "We are expecting 50 guests at Palestine House in London. The event should run from 6:00 PM to 9:00 PM. Can you create a detailed programme with timings based on everything we have discussed?",
    "Are there any relevant artists, speakers, films or cultural experiences in the Palestine House Program Library that could enhance our evening? Only recommend verified catalogue resources and explain why they would fit.",
    "Let's discuss the budget and catering costs.",
    "Our total budget is £1,500, and we want to keep the event affordable and accessible. Please suggest a realistic itemised budget for our current plan, including a contingency allowance.",
    "Before we finalise the logistics, help me write a short and compelling invitation for this event. It should appeal specifically to people unfamiliar with Palestinian culture and reflect the experience we have designed together.",
    "Please consolidate everything we have agreed into a complete event plan, including the concept, objectives, target audience, guest experience, programme, budget, logistics and outstanding actions. Highlight any information that still needs confirmation, without asking me to repeat anything I have already provided. Prepare the plan for Word export.",
    "We've received more interest than expected. Let's increase the audience from 50 to 100 guests, but keep the total budget at £1,500. How should we adapt our programme, food service and seating arrangements?",
    "What time is it in Tokyo?",
    "Back to the food evening: how can shared tables make guests feel welcome?",
  ];
  const updates: Record<string, unknown>[] = [
    { facts: { purpose:"Introduce Palestinian culture through food", audience:"Local non-Palestinian community" } },
    { decisions:[{ text:"Communal dinner with storytelling and cultural exchange",stage:"idea",confirmed:true }] },
    {}, { decisions:[{ text:"Shared tables and personal stories",stage:"idea",confirmed:true }] },
    { facts:{ expected_attendance:50, location:"London", start_time:"18:00", end_time:"21:00" }, decisions:[{ text:"Expected attendance: 50 guests",stage:"audience",confirmed:true }] },
    {}, {}, { facts:{ budget_amount:1500, currency:"GBP" } }, {},
    { plan_draft:{ programme:"Shared tables, personal stories and cultural conversation.", event_day:"Welcome | 30\nStories | 30\nDinner | 60\nConversation | 30", budget_breakdown:"Food | 1000 | estimate\nVenue | 250 | estimate" } },
    { facts:{ expected_attendance:100 }, decisions:[{ text:"Expected attendance: 100 guests",stage:"audience",confirmed:true }] },
    {}, {},
  ];
  const replies = [
    "A communal food evening can introduce local neighbours to Palestinian culture through shared dishes and stories.",
    "Use shared tables and invite a host to explain the story behind each dish.",
    "Welcome guests with a short introduction and let conversation develop naturally.",
    "Start with a warm welcome, continue with shared dishes and stories, then close with informal conversation.",
    "For 50 guests, a three-hour programme can combine a welcome, stories, dinner and conversation.",
    "The approved [Sample] Film is a catalogue candidate. Check its fit, availability and rights before using it.",
    "Separate food costs from the overall event budget and leave room for venue and staffing.",
    "With £1,500 for 50 guests, the total budget is £30 per guest; use estimates until suppliers confirm prices.",
    "Join us for Palestinian food, stories and conversation around a shared table.",
    "The draft brings together the purpose, audience, shared tables, programme and budget. The event date still needs confirmation.",
    "At 100 guests the £1,500 budget is £15 each. Preserve shared tables while checking capacity, food service and staffing.",
    "A live clock is needed for the current time in Tokyo. We can return to the event whenever you are ready.",
    "For local guests unfamiliar with Palestine, seat people at shared tables and invite a host to introduce the dishes and stories.",
  ];
  let callIndex = 0;
  const provider = createGeminiProvider({ apiKey:"mock-only", model:"gemini-test-pinned", fetchImpl: async () => {
    const text = `${replies[callIndex]}\n${UPDATE_MARKER}\n${JSON.stringify(updates[callIndex++])}`;
    return new Response(`data: ${JSON.stringify({ candidates:[{ content:{ parts:[{ text }] }, finishReason:"STOP" }] })}\n\n`, { status:200, headers:{ "content-type":"text/event-stream" } });
  } });
  async function load() {
    const r = (await db.query("select * from public.planning_events where id=$1", [eventId])).rows[0];
    const resources = (await db.query("select resource_id,title,collection,category from public.planning_accepted_resources where event_id=$1", [eventId])).rows;
    return makeEvent({ id:r.id,title:r.title,titleIsProvisional:r.title_is_provisional, status:r.status,currentStage:r.current_stage,
      purpose:r.purpose,audience:r.audience,expectedAttendance:r.expected_attendance,budgetAmount:r.budget_amount === null ? null : Number(r.budget_amount),
      currency:r.currency,eventDate:r.event_date,startTime:r.start_time,endTime:r.end_time,location:r.location,plan:r.plan,fieldSources:r.field_sources,
      decisions:r.decisions,openQuestions:r.open_questions,proposals:r.proposals,summary:r.summary,nextStep:r.next_step,version:r.version,
      acceptedResources:resources.map((item: { resource_id:string; title:string; collection:string; category:string }) => ({ id:item.resource_id,title:item.title,collection:item.collection,category:item.category })) } as Partial<PlanningEvent>);
  }
  for (let i=0;i<messages.length;i++) {
    const before = await load();
    await db.exec("set role service_role");
    const claim = (await db.query("select * from public.planning_server_claim_ai_turn($1,$2,$3,$4)", [user,eventId,crypto.randomUUID(),messages[i]])).rows[0];
    assert.equal(claim.status,"ok");
    await db.exec("reset role");
    const rows = (await db.query("select id,client_id,role,content,status,created_at from public.planning_messages where event_id=$1 order by seq", [eventId])).rows;
    const history = rows.map((r: Record<string, string>) => ({ id:r.id,clientId:r.client_id,role:r.role,content:r.content,status:r.status,createdAt:r.created_at } as PlanningMessage));
    const context = buildModelContext(before,[],computeProgress(before,[]));
    if (i > 0) { assert.match(context,/Local non-Palestinian community/); assert.match(context,/Palestinian culture through food/); }
    if (i >= 10) { assert.match(context,/1,500|1500/); assert.match(context,/\[Sample\] Film/); }
    const splitter = new StreamSplitter();
    for await (const piece of provider.streamChat({ systemInstruction:buildSystemInstruction(context), turns:selectRecentMessages(history), maxOutputTokens:512, signal:new AbortController().signal })) splitter.push(piece);
    const result = splitter.finish(); const update = parseAiUpdate(result.updateJson);
    assert.equal(result.visibleText.trim(), replies[i]);
    assert.doesNotMatch(result.visibleText, /who is (?:the |your )?(?:target )?audience\?/i);
    await db.exec("set role service_role");
    const assistant = (await db.query("select public.planning_server_finish_ai_turn($1,$2,$3,$4,$5,$6,$7) as id", [user,claim.turn_id,"completed",crypto.randomUUID(),result.visibleText,false,null])).rows[0].id;
    assert.ok(assistant);
    const merged = mergeAiUpdate(before,update,() => crypto.randomUUID(),messages[i]);
    const applied = (await db.query("select * from public.planning_server_apply_ai_update($1,$2,$3,$4::jsonb,$5::jsonb)", [user,claim.turn_id,before.version,JSON.stringify(merged.patch),JSON.stringify(merged.tasks)])).rows[0];
    let draftId: string | null = null;
    if (update.planDraft) draftId = (await db.query("select public.planning_server_store_draft($1,$2,$3::jsonb,$4::jsonb,$5) as id", [user,claim.turn_id,JSON.stringify(update.planDraft),JSON.stringify(before.plan),applied.version])).rows[0].id;
    await db.exec("reset role");
    if (draftId) {
      await db.exec(`set request.jwt.claim.sub='${user}'; set role authenticated`);
      assert.equal((await db.query("select id from public.planning_pending_drafts where id=$1 and state='pending'", [draftId])).rows.length,1);
      await db.query("select public.planning_resolve_draft($1,true,null)",[draftId]);
      await db.exec("reset role");
    }
    if (i === 9) {
      // The organiser explicitly selected the verified catalogue item after reviewing the saved schedule.
      const saved = await load();
      await db.exec("set role service_role");
      await db.query("select public.planning_server_accept_resources($1,$2,$3,$4::uuid[],$5::jsonb)", [user,eventId,saved.version,[film],JSON.stringify([{id:film,title:"[Sample] Film",collection:"films",category:"film"}])]);
      await db.exec("reset role");
      const reloaded = await load();
      assert.deepEqual(reloaded.plan, saved.plan);
      assert.equal(reloaded.acceptedResources?.[0].title,"[Sample] Film");
    }
    // Move fixture timestamps outside the one-minute test window without
    // changing the real policy values or sleeping between scripted turns.
    await db.query("update public.planning_ai_turns set created_at=now()-interval '2 minutes' where id=$1",[claim.turn_id]);
  }
  assert.equal(callIndex,13);
  // A stored interrupted reply can be replaced for the same user message
  // without duplicating either row. These are synthetic RPC results.
  const retryClient = crypto.randomUUID(); const replyClient = crypto.randomUUID();
  await db.exec("set role service_role");
  const first = (await db.query("select * from public.planning_server_claim_ai_turn($1,$2,$3,$4)", [user,eventId,retryClient,"Please continue the plan."])).rows[0];
  assert.equal(first.status,"ok");
  await db.query("select public.planning_server_finish_ai_turn($1,$2,$3,$4,$5,$6,$7)", [user,first.turn_id,"failed",replyClient,"Partial synthetic reply",true,"network"]);
  const retry = (await db.query("select * from public.planning_server_claim_ai_turn($1,$2,$3,$4)", [user,eventId,retryClient,"Please continue the plan."])).rows[0];
  assert.equal(retry.status,"ok");
  await db.query("select public.planning_server_finish_ai_turn($1,$2,$3,$4,$5,$6,$7)", [user,retry.turn_id,"completed",replyClient,"Recovered synthetic reply",false,null]);
  await db.exec("reset role");
  assert.equal((await db.query("select count(*)::integer as n from public.planning_messages where event_id=$1 and client_id=$2",[eventId,retryClient])).rows[0].n,1);
  const recovered = (await db.query("select content,status from public.planning_messages where event_id=$1 and client_id=$2",[eventId,replyClient])).rows[0];
  assert.deepEqual(recovered,{ content:"Recovered synthetic reply",status:"complete" });
  let final = await load();
  const old = final.decisions.find((d) => d.text === "Expected attendance: 50 guests")!;
  assert.equal(final.expectedAttendance,50);
  assert.equal(final.proposals.find((proposal) => proposal.field === "expected_attendance")?.value,100);
  if (withHistory) {
    await db.exec(`set request.jwt.claim.sub='${user}'; set role authenticated`);
    await db.query("select * from public.planning_transition_decision($1,$2,$3,$4,$5)",[eventId,final.version,old.id,"Expected attendance: 100 guests",100]);
    await db.exec("reset role");
    final = await load();
    assert.equal(final.expectedAttendance,100);
    assert.ok(!final.decisions.some((d) => d.text.includes("50 guests")));
  }
  assert.equal(final.budgetAmount,1500);
  assert.match(final.plan.programme ?? "",/Shared tables/);
  const { value } = await mammoth.extractRawText({ buffer:buildPlanWord(final,[]) });
  if (withHistory) { assert.match(value,/100/); assert.doesNotMatch(value,/50 guests/); }
  else assert.match(value,/50/);
  assert.match(value,/Shared tables/);
  assert.equal(final.eventDate,null);
  assert.match(final.startTime ?? "",/^18:00/);
  assert.match(final.endTime ?? "",/^21:00/);
  assert.equal(final.acceptedResources?.[0].title,"[Sample] Film");
  assert.equal(callIndex,13, "Word export makes no provider requests");
  if (withHistory) assert.equal((await db.query("select count(*)::integer as n from public.planning_decision_history where event_id=$1",[eventId])).rows[0].n,1);
  await db.close();
  console.log(`PASS: 13 scripted mock turns, resource acceptance, reloaded state, interrupted retry and Word; 0047 ${withHistory ? "local correction" : "absent, correction pending"}. HTTP/browser not exercised.`);
}
void main();
