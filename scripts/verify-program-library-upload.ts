/**
 * scripts/verify-program-library-upload.ts — the two waits that froze the editor (PL1-FIX-01).
 *
 *   pnpm exec tsx scripts/verify-program-library-upload.ts
 *
 * 1. The server's format check (head-bytes.ts), under the fetch wrapper Next.js really
 *    installs. The first case is a control: the read as it was before the fix must still hang
 *    at 1 KB, or this script no longer reproduces the bug and its passes mean nothing.
 * 2. The resumable uploader (tus-upload.ts) against a fake Storage that loses answers, loses
 *    bytes, goes silent and drops connections. Its clocks run 1000 times faster here.
 * 3. The editor's calls around an upload (upload-api.ts): one that is never answered is given
 *    up and cancelled, and holds nothing else back.
 *
 * Offline: a local server and a fake XMLHttpRequest. No credentials, no database.
 */

import http from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { readHead } from "../src/lib/program-library/head-bytes";
import {
  CHUNK_SIZE,
  tusUpload,
  UploadAbortedError,
  UploadHttpError,
} from "../src/lib/program-library/tus-upload";
import { uploadCall } from "../src/lib/program-library/upload-api";

const nodeRequire = createRequire(__filename);
const { createDedupeFetch } = nodeRequire("next/dist/server/lib/dedupe-fetch.js") as {
  createDedupeFetch: (f: typeof fetch) => typeof fetch;
};

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

const realSetTimeout = globalThis.setTimeout;
const pause = (ms: number) => new Promise<void>((r) => realSetTimeout(r, ms));
const orHung = <T>(work: Promise<T>, ms: number) =>
  Promise.race([work, pause(ms).then(() => "HUNG" as const)]);

// ---------------------------------------------------------------------------
// 1. The format check
// ---------------------------------------------------------------------------
async function readAsBefore(url: string, limit: number): Promise<number> {
  const res = await fetch(url, { cache: "no-store" });
  const reader = res.body!.getReader();
  let have = 0;
  while (have < limit) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    have += Math.min(value.length, limit - have);
  }
  await reader.cancel().catch(() => undefined);
  return have;
}

async function formatCheck() {
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = createDedupeFetch(nativeFetch);
  const server = http.createServer((req, res) => {
    const q = new URL(req.url!, "http://local").searchParams;
    const size = Number(q.get("size"));
    if (q.has("status")) {
      res.writeHead(Number(q.get("status"))).end("no");
    } else if (q.has("silent")) {
      /* never answers */
    } else if (q.has("half")) {
      res.writeHead(206, { "content-length": size });
      res.write(Buffer.alloc(100, 7)); /* then nothing more */
    } else {
      /* "whole" ignores the Range header, as a careless server might. */
      const n = q.has("whole") ? size : Math.min(size, 1024);
      res.writeHead(q.has("whole") ? 200 : 206, { "content-length": n }).end(Buffer.alloc(n, 7));
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/?size=`;
  try {
    check("control: the old read finishes under 1 KB", (await orHung(readAsBefore(`${base}70`, 1024), 1500)) === 70);
    check("control: the old read hangs at 1 KB", (await orHung(readAsBefore(`${base}1024`, 1024), 1500)) === "HUNG");
    for (const size of [70, 1023, 1024, 1025, 19_988, 7_900_000]) {
      const head = await orHung(readHead(`${base}${size}`, 1024, 1000), 3000);
      const got = head === "HUNG" ? head : head?.length;
      check(`reads the head of a ${size}-byte file`, got === Math.min(size, 1024), String(got));
    }
    const whole = await orHung(readHead(`${base}7900000&whole`, 1024, 1000), 3000);
    check("stops at 1 KB when Range is ignored", whole !== "HUNG" && whole?.length === 1024);
    for (const [name, q] of [
      ["a server that never answers", "9&silent"],
      ["a body that stops half way", "1024&half"],
      ["a refusal", "9&status=500"],
    ]) {
      check(`gives up on ${name}`, (await orHung(readHead(`${base}${q}`, 1024, 300), 3000)) === null);
    }
  } finally {
    globalThis.fetch = nativeFetch;
    server.closeAllConnections();
    server.close();
  }
}

// ---------------------------------------------------------------------------
// 2. The resumable uploader
// ---------------------------------------------------------------------------
type Act = "ok" | "lost-answer" | "lost-bytes" | "part" | "drop" | "slow" | "outage" | number;
const SPEED = 1000;

/* "outage": from that chunk on nothing at all is answered, for `outageMs` real milliseconds. */
function fakeStorage(size: number, patches: Act[], after: Act = "ok", outageMs = 0) {
  const log: string[] = [];
  let stored = 0;
  let darkUntil = 0;
  class FakeXhr {
    status = 0;
    responseText = "";
    upload: { onprogress?: (e: { loaded: number }) => void; onload?: () => void } = {};
    onload?: () => void;
    onerror?: () => void;
    onabort?: () => void;
    private method = "";
    private sent: Record<string, string> = {};
    private reply: Record<string, string> = {};
    private over = false;
    open(method: string) {
      this.method = method;
    }
    setRequestHeader(k: string, v: string) {
      this.sent[k] = v;
    }
    getResponseHeader(k: string) {
      return this.reply[k] ?? null;
    }
    abort() {
      if (this.over) return;
      this.over = true;
      this.onabort?.();
    }
    private answer(status: number, reply: Record<string, string> = {}) {
      if (this.over) return;
      this.over = true;
      this.status = status;
      this.reply = reply;
      this.onload?.();
    }
    async send(body: Blob | null) {
      await pause(1);
      if (performance.now() < darkUntil) return;
      if (this.method === "POST") return this.answer(201, { Location: "/storage/v1/upload/resumable/sign/x" });
      if (this.method === "HEAD") {
        log.push(`HEAD ${stored}`);
        return this.answer(200, { "Upload-Offset": String(stored) });
      }
      const from = Number(this.sent["Upload-Offset"]);
      log.push(`PATCH ${from}`);
      const act = patches.shift() ?? after;
      if (typeof act === "number") return this.answer(act);
      if (act === "outage") {
        darkUntil = performance.now() + outageMs;
        return;
      }
      if (act === "drop") {
        this.over = true;
        return this.onerror?.();
      }
      if (act === "slow") {
        /* Twenty steps of 40 "seconds": far over any one limit, never quiet. */
        for (let i = 1; i <= 20 && !this.over; i += 1) {
          await pause(40);
          this.upload.onprogress?.({ loaded: Math.floor((body!.size * i) / 20) });
        }
      }
      if (this.over) return;
      this.upload.onprogress?.({ loaded: body!.size });
      this.upload.onload?.();
      if (act === "lost-bytes") return;
      if (act === "part") {
        stored = Math.min(size, from + 700_000); /* kept some, then silence */
        return;
      }
      stored = from + body!.size;
      if (act === "lost-answer") return;
      this.answer(204, { "Upload-Offset": String(stored) });
    }
  }
  (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest = FakeXhr;
  /* Only its size and slices are read, so a film needs no real bytes. */
  const file = { size, slice: (a: number, b: number) => ({ size: b - a }) } as unknown as File;
  let retries = 0;
  const run = (extra: { signal?: AbortSignal; renewToken?: () => Promise<string | null> } = {}) =>
    orHung(
      tusUpload({
        file,
        ticket: { bucket: "b", objectName: "o", contentType: "image/png", token: "t" },
        signal: extra.signal ?? new AbortController().signal,
        renewToken: extra.renewToken,
        onProgress: () => undefined,
        onRetry: () => (retries += 1),
      }).then(
        () => "done" as const,
        (e: unknown) => e as Error,
      ),
      6000,
    );
  return { log, run, stored: () => stored, retries: () => retries };
}

async function uploader() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://storage.invalid";
  globalThis.setTimeout = ((fn: () => void, ms = 0) =>
    realSetTimeout(fn, ms / SPEED)) as unknown as typeof setTimeout;
  const realNow = Date.now;
  Date.now = () => performance.now() * SPEED;
  const SIZE = 7_900_000; /* two chunks, near the 8 MB cover limit */
  try {
    let s = fakeStorage(SIZE, []);
    check("a whole upload goes up in two chunks", (await s.run()) === "done" && s.log.join() === `PATCH 0,PATCH ${CHUNK_SIZE}`, s.log.join());

    s = fakeStorage(SIZE, ["ok", "lost-answer"]);
    check(
      "the last answer is lost: asks Storage and finishes, sending nothing twice",
      (await s.run()) === "done" && s.log.join() === `PATCH 0,PATCH ${CHUNK_SIZE},HEAD ${SIZE}` && s.retries() === 1,
      s.log.join(),
    );

    s = fakeStorage(SIZE, ["ok", "lost-bytes"]);
    check(
      "the last chunk is lost: resumes from Storage's own offset",
      (await s.run()) === "done" &&
        s.stored() === SIZE &&
        s.log.join() === `PATCH 0,PATCH ${CHUNK_SIZE},HEAD ${CHUNK_SIZE},PATCH ${CHUNK_SIZE}`,
      s.log.join(),
    );

    s = fakeStorage(SIZE, ["drop", "ok", "drop"]);
    check("a dropped connection resumes", (await s.run()) === "done" && s.stored() === SIZE);

    s = fakeStorage(SIZE, [], "lost-bytes");
    let end = await s.run();
    check(
      "a Storage that stays silent ends in an error after three stalls",
      end instanceof Error && !(end instanceof UploadAbortedError) && s.log.filter((l) => l.startsWith("PATCH")).length === 3,
      s.log.join(),
    );

    s = fakeStorage(SIZE, [], "part");
    check("a link too slow for a whole chunk still finishes, part by part", (await s.run()) === "done" && s.stored() === SIZE && s.retries() > 6, `${s.retries()} retries`);

    s = fakeStorage(SIZE, ["slow", "slow"]);
    check("a slow upload that keeps moving is never cut off", (await s.run()) === "done" && s.retries() === 0);

    /* A film: 120 MB, with 12 MB of it stored when the line goes quiet. */
    const FILM = 120_000_000;
    s = fakeStorage(FILM, ["ok", "ok", "outage"], "ok", 300);
    end = await s.run();
    check("a film waits out a five-minute outage and loses nothing", end === "done" && s.stored() === FILM && s.log.filter((l) => l === "PATCH 0").length === 1, end instanceof Error ? end.message : `${s.retries()} retries`);

    s = fakeStorage(FILM, ["ok", "ok", "outage"], "ok", 60_000);
    const from = performance.now();
    end = await s.run();
    const minutes = ((performance.now() - from) * SPEED) / 60_000;
    check("a film gives up on an outage that does not end", end instanceof Error && minutes > 10 && minutes < 20, `${minutes.toFixed(1)} minutes`);

    s = fakeStorage(SIZE, ["ok", "outage"], "ok", 60_000);
    const photoFrom = performance.now();
    end = await s.run();
    const photoMinutes = ((performance.now() - photoFrom) * SPEED) / 60_000;
    check("a photo does not hold the editor through one", end instanceof Error && photoMinutes < 5, `${photoMinutes.toFixed(1)} minutes`);

    const stop = new AbortController();
    s = fakeStorage(SIZE, [], "lost-bytes");
    realSetTimeout(() => stop.abort(), 20);
    check("leaving the editor still cancels at once", (await s.run({ signal: stop.signal })) instanceof UploadAbortedError);

    s = fakeStorage(SIZE, [413]);
    end = await s.run();
    check("a file over the storage limit is refused, not retried", end instanceof UploadHttpError && end.status === 413 && s.log.length === 1);

    s = fakeStorage(SIZE, [403]);
    end = await s.run({ renewToken: () => new Promise(() => undefined) });
    check("a token renewal that never answers ends in an error", end instanceof UploadHttpError && end.status === 403);

    s = fakeStorage(SIZE, [403]);
    check("a renewed token carries on", (await s.run({ renewToken: async () => "fresh" })) === "done" && s.stored() === SIZE);
  } finally {
    globalThis.setTimeout = realSetTimeout;
    Date.now = realNow;
  }
}

// ---------------------------------------------------------------------------
// 3. The calls around an upload
// ---------------------------------------------------------------------------
async function calls() {
  const nativeFetch = globalThis.fetch;
  let silent = 0;
  let closed = 0;
  const server = http.createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on("data", (d: Buffer) => parts.push(d));
    req.on("end", () => {
      const { op, input } = JSON.parse(Buffer.concat(parts).toString()) as { op: string; input: { uploadId: string } };
      if (input.uploadId === "silent" || input.uploadId === "half") {
        silent += 1;
        res.on("close", () => (closed += 1));
        if (input.uploadId === "half") res.writeHead(200, { "content-length": 50 }).write('{"ok":');
        return;
      }
      if (input.uploadId === "refused") return res.writeHead(404).end("Not found");
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, op }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  globalThis.fetch = (path, init) => nativeFetch(new URL(String(path), base), init);
  const call = (uploadId: string, ms: number) =>
    orHung(uploadCall("finish", { uploadId, objectName: "o" }, ms).then((r) => r.ok, () => "gave up" as const), 3000);
  try {
    const waiting = call("silent", 600);
    const from = performance.now();
    check("a call goes straight through while another is unanswered", (await call("x", 2000)) === true && performance.now() - from < 500);
    check("a call that is never answered is given up", (await waiting) === "gave up");
    check("so is one whose answer stops half way", (await call("half", 300)) === "gave up");
    await pause(100);
    check("giving up cancels the request itself", silent === 2 && closed === 2, `${closed} of ${silent}`);
    check("and the same call then works", (await call("x", 2000)) === true);
    check("a refusal is an error, not an answer", (await call("refused", 2000)) === "gave up");
  } finally {
    globalThis.fetch = nativeFetch;
    server.closeAllConnections();
    server.close();
  }
}

async function main() {
  await formatCheck();
  await uploader();
  await calls();
  console.log(failed ? `\n${failed} check(s) FAILED` : "\nAll checks passed");
  process.exit(failed ? 1 : 0);
}
void main();
