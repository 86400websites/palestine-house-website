// Requires a disposable local database with migrations through 0052.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
const args = ["-h","127.0.0.1","-p",process.env.DARB_LOCAL_PGPORT ?? "55432","-U","postgres","-d","darb","-qXtA","-v","ON_ERROR_STOP=1","-v","VERBOSITY=verbose"];
const sql = (s) => execFileSync("psql",args,{input:s,encoding:"utf8",stdio:["pipe","pipe","pipe"]}).trim();
const run = (s) => new Promise((resolve) => { const p=spawn("psql",args); let err=""; p.stderr.on("data",x=>err+=x); p.on("close",code=>resolve({code,err})); p.stdin.end(s); });
const owner=randomUUID(), event=randomUUID();
sql(`insert into auth.users(id,email) values ('${owner}','${owner}@example.test'); update public.profiles set is_approved=true where id='${owner}'; insert into public.planning_events(id,owner_id,title,expected_attendance) values ('${event}','${owner}','Fixture',50);`);
for (const mode of ["edit","complete","delete"]) {
  const id=randomUUID();
  sql(`insert into public.planning_tasks(id,event_id,title,stage,status,source) values ('${id}','${event}','Arrange five tables','logistics','todo','user');`);
  const change = mode === "delete" ? `delete from public.planning_tasks where id='${id}'` : `update public.planning_tasks set ${mode === "edit" ? "title='Changed elsewhere'" : "status='done'"} where id='${id}'`;
  const first=run(`begin; ${change}; select pg_sleep(1); commit;`);
  await new Promise(resolve=>setTimeout(resolve,200));
  const revision=JSON.stringify([{id,old_title:"Arrange five tables",new_title:"Confirm seating for 100",status:"todo"}]);
  const second=run(`begin; set local role authenticated; select set_config('request.jwt.claim.sub','${owner}',true); select * from public.planning_apply_review_with_task_revisions('${event}',1,'{"expected_attendance":100}','{}','{}','{}','{}','${revision}'); commit;`);
  const [a,b]=await Promise.all([first,second]); assert.equal(a.code,0); assert.notEqual(b.code,0); assert.match(b.err,/PT409/);
  assert.equal(sql(`select expected_attendance from public.planning_events where id='${event}'`),"50");
}
console.log("PASS: overlapping task edit, completion and deletion reject review atomically");
