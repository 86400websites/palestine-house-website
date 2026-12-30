/* Local stand-ins for Supabase Auth, the Supabase REST gateway and Gemini.
   Tests only. The database behind it is real PostgreSQL 16 (database.sh) and
   the REST layer is real PostgREST, so permissions and row security are the
   repository's own. Only sign-in and the model's words are simulated.

     node tests/local-stack/services.mjs <folder with key.pem and cert.pem>

   Control, on http://127.0.0.1:4480:
     POST /user   {email, name, approved, admin}         creates an account
     POST /replies [{text, chunk?, delayMs?, cutAfter?, status?}]  queues model replies
     GET  /requests                                      what the app sent to the model */
import https from "node:https";
import http from "node:http";
import { readFileSync } from "node:fs";
import { createHmac, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";

const dir = process.argv[2];
const SECRET = "local-only-jwt-secret-with-at-least-32-characters";
const PASSWORD = "local-only-password";
const REST = { host: "127.0.0.1", port: Number(process.env.DARB_LOCAL_REST_PORT || 3301) };
const PUBLISHABLE = "sb_publishable_local", SERVICE = "sb_secret_local";
const b64 = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
const sign = (claims) => { const h = `${b64({ alg: "HS256", typ: "JWT" })}.${b64(claims)}`; return `${h}.${createHmac("sha256", SECRET).update(h).digest("base64url")}`; };
const read = (token) => {
  const [h, p, s] = String(token ?? "").split(".");
  if (!s || createHmac("sha256", SECRET).update(`${h}.${p}`).digest("base64url") !== s) return null;
  const c = JSON.parse(Buffer.from(p, "base64url")); return c.exp > Date.now() / 1000 ? c : null;
};
const now = () => Math.floor(Date.now() / 1000);
const sql = (text) => execFileSync("psql", ["-h", "127.0.0.1", "-p", process.env.DARB_LOCAL_PGPORT || "55432", "-U", "postgres", "-qXtA", "-v", "ON_ERROR_STOP=1", "darb"], { input: text, encoding: "utf8" }).trim();
const lit = (v) => `'${String(v).replace(/'/g, "''")}'`;
const users = new Map(), refresh = new Map();
for (const row of JSON.parse(sql("select coalesce(jsonb_agg(jsonb_build_object('id',id,'email',email)),'[]') from auth.users") || "[]")) users.set(row.email, row);
const userOf = (u) => ({ id: u.id, aud: "authenticated", role: "authenticated", email: u.email, email_confirmed_at: "2026-12-01T00:00:00Z", app_metadata: {}, user_metadata: {}, identities: [], created_at: "2026-12-01T00:00:00Z" });
const session = (u) => {
  const token = randomUUID(); refresh.set(token, u);
  return { access_token: sign({ sub: u.id, email: u.email, role: "authenticated", aud: "authenticated", session_id: randomUUID(), iat: now(), exp: now() + 3600 }), token_type: "bearer", expires_in: 3600, expires_at: now() + 3600, refresh_token: token, user: userOf(u) };
};
const body = (req) => new Promise((ok) => { const parts = []; req.on("data", (c) => parts.push(c)); req.on("end", () => ok(Buffer.concat(parts))); });
const json = (res, status, value) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(value)); };

let replies = []; const requests = [];
async function gemini(req, res) {
  const sent = JSON.parse(await body(req)); requests.push(sent);
  const reply = replies.shift() ?? { text: "Here is one more thought for your evening." };
  if (reply.status) return json(res, reply.status, { error: { code: reply.status, status: "UNAVAILABLE", message: "local" } });
  res.writeHead(200, { "content-type": "text/event-stream" });
  const size = reply.chunk ?? 24, chars = [...reply.text];
  for (let i = 0, n = 0; i < chars.length; i += size, n++) {
    if (reply.cutAfter !== undefined && n >= reply.cutAfter) return res.destroy();
    res.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: chars.slice(i, i + size).join("") }] }, ...(i + size >= chars.length ? { finishReason: reply.finish ?? "STOP" } : {}) }] })}\n\n`);
    if (reply.delayMs) await new Promise((r) => setTimeout(r, reply.delayMs));
    if (res.destroyed) return;
  }
  res.end();
}

async function auth(req, res, url) {
  const bearer = read((req.headers.authorization ?? "").replace(/^Bearer /, ""));
  if (url.pathname.endsWith("/token")) {
    const input = JSON.parse(await body(req));
    const user = url.searchParams.get("grant_type") === "refresh_token" ? refresh.get(input.refresh_token) : input.password === PASSWORD ? users.get(input.email) : null;
    return user ? json(res, 200, session(user)) : json(res, 400, { code: 400, error_code: "invalid_credentials", msg: "Invalid login credentials" });
  }
  if (url.pathname.endsWith("/user")) { const u = bearer && [...users.values()].find((x) => x.id === bearer.sub); return u ? json(res, 200, userOf(u)) : json(res, 403, { code: 403, error_code: "bad_jwt", msg: "invalid JWT" }); }
  if (url.pathname.endsWith("/logout")) { res.writeHead(204); return res.end(); }
  return json(res, 404, { msg: "not simulated" });
}

function rest(req, res, url) {
  const key = req.headers.apikey, bearer = (req.headers.authorization ?? "").replace(/^Bearer /, "");
  if (key !== PUBLISHABLE && key !== SERVICE) return json(res, 401, { message: "No API key found in request" });
  const token = bearer && bearer !== key ? bearer : sign({ role: key === SERVICE ? "service_role" : "anon", iat: now(), exp: now() + 60 });
  const headers = { ...req.headers, host: "local", authorization: `Bearer ${token}` }; delete headers.apikey;
  const up = http.request({ ...REST, method: req.method, path: url.pathname.replace(/^\/rest\/v1/, "") + url.search, headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  up.on("error", () => json(res, 503, { message: "rest down" })); req.pipe(up);
}

https.createServer({ key: readFileSync(`${dir}/key.pem`), cert: readFileSync(`${dir}/cert.pem`) }, (req, res) => {
  const url = new URL(req.url, "https://local");
  if (req.headers.host?.startsWith("generativelanguage")) return gemini(req, res);
  if (url.pathname.startsWith("/auth/v1/")) return auth(req, res, url);
  if (url.pathname.startsWith("/rest/v1/")) return rest(req, res, url);
  json(res, 404, { message: "not simulated" });
}).listen(Number(process.env.DARB_LOCAL_TLS_PORT || 4443), "127.0.0.1");

http.createServer(async (req, res) => {
  if (req.url === "/requests") return json(res, 200, requests);
  const input = JSON.parse((await body(req)).toString() || "null");
  if (req.url === "/replies") { replies = input; return json(res, 200, {}); }
  if (req.url === "/user") {
    const u = { id: input.id ?? randomUUID(), email: input.email };
    sql(`insert into auth.users(id,email,raw_user_meta_data) values (${lit(u.id)},${lit(u.email)},'{}') on conflict do nothing; update public.profiles set is_approved=${input.approved !== false}, full_name=${lit(input.name ?? "Test Organiser")} where id=${lit(u.id)};`);
    users.set(u.email, u); return json(res, 200, u);
  }
  json(res, 404, {});
}).listen(4480, "127.0.0.1", () => console.log("local services ready"));
