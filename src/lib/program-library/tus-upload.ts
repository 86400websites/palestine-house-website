/* A small resumable (TUS 1.0) upload client for the Program Library editor
   (PL1). Browser-only; imported by the editor, never by a server file.

   Why hand-rolled: the protocol is three requests (create, PATCH chunks, HEAD
   to resume) and the repo avoids a new dependency for that (CLAUDE.md
   "Dependency rules").

   Supabase specifics (Storage "Resumable uploads", signed-upload variant):
     - endpoint  {NEXT_PUBLIC_SUPABASE_URL}/storage/v1/upload/resumable/sign
     - headers   apikey (the PUBLISHABLE key, a public value) and x-signature
                 (the one-path token the server action minted)
     - metadata  bucketName, objectName, contentType, cacheControl
     - chunks    exactly 6 MB (Supabase requires it); the last may be smaller

   THE TOKEN IS THE AUTHORITY, and the server trusts nothing it carries.
   Storage checked the admin's insert policy when the server minted the token;
   from then until it expires the token authorises this one path, without
   upsert, so it cannot overwrite an object that exists. The server records
   the finished object's identity and checks it (admin-actions.ts, 0039).

   LIFETIMES are hosted Storage settings this code does not assume. An expired
   or rejected token comes back as 400 (or 401/403): Storage names the
   signature or the "exp" claim in the body, and a HEAD has no body. On such a
   refusal the client asks the server for a fresh token for the same reserved
   path (renewToken, retried briefly if that call fails) and resumes from
   Storage's own offset. A renewal is allowed only after progress since the
   last one, so a refusal a fresh token does not cure ends the upload instead
   of looping. No secret is used or needed here.

   STALLS (PL1-FIX-01). A request that goes quiet is given up, never the whole
   upload: a film may take hours as long as bytes keep moving. The clock
   restarts with every byte sent, then waits once more for the answer. After a
   stall the client asks Storage for its own offset and goes on from there; if
   only the answer was lost, that offset is already the whole file. Three
   stalls in a row with nothing gained end the upload, except that a large file
   already part stored waits out an outage of up to ten minutes first: starting
   a film again from its first byte costs far more than the wait. */

export const CHUNK_SIZE = 6 * 1024 * 1024;
const RETRY_DELAYS_MS = [0, 1000, 3000, 5000, 10000, 20000];
const RENEW_DELAYS_MS = [0, 2000, 5000, 10000];
/* Nothing sent for this long: the request has stalled. */
const STALL_MS = 60_000;
/* The answer to a request with no body (create, offset). */
const REPLY_MS = 30_000;
/* The answer to a chunk once it is all sent. Storage assembles a large file
   before it answers the last chunk, so that one waits longer. */
const CHUNK_REPLY_MS = 60_000;
const LARGE_FILE = 100 * 1024 * 1024;
const LARGE_FINAL_REPLY_MS = 300_000;
const MAX_STALLS = 3;
/* How long a part-stored large file waits out an outage, from its first
   failed request. A photo never does, so it cannot hold the editor. */
const OUTAGE_MS = 600_000;
/* One token renewal: the caller cancels its request at this limit, and the wait
   here ends with it. */
export const RENEW_TIMEOUT_MS = 30_000;
/* A ceiling only: the progress rule above is what stops a loop. */
const MAX_RENEWALS = 1000;
/* What Storage says when a token has expired or does not verify. */
const TOKEN_REFUSAL = /signature|jwt|"exp"|exp" claim|token|expired/i;

export type TusTicket = {
  bucket: string;
  objectName: string;
  contentType: string;
  token: string;
};

export type TusOptions = {
  file: File;
  ticket: TusTicket;
  signal: AbortSignal;
  onProgress: (sent: number, total: number) => void;
  /* A request failed or stalled and the upload is about to try again. */
  onRetry?: () => void;
  /* A fresh token for the same reserved path, or null when the server
     refuses (the reservation is gone, the session ended). */
  renewToken?: () => Promise<string | null>;
};

/* A refusal from Storage. 413 means the file is over the project's storage
   limit (Free plan: 50 MB a file), which the editor says in plain words. The
   body is kept (first 300 characters) only to recognise a token refusal; it
   is never shown. */
export class UploadHttpError extends Error {
  constructor(
    public status: number,
    public body = "",
  ) {
    super(`http ${status}`);
  }
}

/* An expired or rejected upload token, which a fresh token may cure. */
function tokenRefusal(err: unknown): boolean {
  if (!(err instanceof UploadHttpError)) return false;
  if (err.status === 401 || err.status === 403) return true;
  return err.status === 400 && (err.body === "" || TOKEN_REFUSAL.test(err.body));
}

export class UploadAbortedError extends Error {
  constructor() {
    super("aborted");
  }
}

/* A request that went quiet (STALLS above). */
class UploadStalledError extends Error {
  constructor() {
    super("stalled");
  }
}

function b64(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin);
}

function endpoint(): string {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  return `${base.replace(/\/+$/, "")}/storage/v1/upload/resumable/sign`;
}

function baseHeaders(token: string): Record<string, string> {
  return {
    "Tus-Resumable": "1.0.0",
    apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "",
    "x-signature": token,
  };
}

type XhrResult = { status: number; body: string; header: (name: string) => string | null };

function send(
  method: string,
  url: string,
  headers: Record<string, string>,
  body: Blob | null,
  signal: AbortSignal,
  replyMs: number,
  onUpload?: (loaded: number) => void,
): Promise<XhrResult> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new UploadAbortedError());
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    let timer: ReturnType<typeof setTimeout> | undefined;
    /* (Re)start the clock: quiet for `ms`, and the request is given up. It
       settles here, not through onabort, which a browser may not send. */
    const expectWithin = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        settle();
        reject(new UploadStalledError());
        xhr.abort();
      }, ms);
    };
    if (body) {
      xhr.upload.onprogress = (e) => {
        expectWithin(e.loaded < body.size ? STALL_MS : replyMs);
        onUpload?.(e.loaded);
      };
      xhr.upload.onload = () => expectWithin(replyMs);
    }
    const abort = () => xhr.abort();
    signal.addEventListener("abort", abort, { once: true });
    const settle = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    };
    xhr.onload = () => {
      settle();
      let body = "";
      try {
        body = method === "HEAD" ? "" : (xhr.responseText ?? "").slice(0, 300);
      } catch {
        body = "";
      }
      resolve({ status: xhr.status, body, header: (n) => xhr.getResponseHeader(n) });
    };
    xhr.onerror = () => {
      settle();
      reject(new Error("network"));
    };
    xhr.onabort = () => {
      settle();
      reject(new UploadAbortedError());
    };
    expectWithin(body ? STALL_MS : replyMs);
    xhr.send(body);
  });
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new UploadAbortedError());
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        reject(new UploadAbortedError());
      },
      { once: true },
    );
  });
}

/* Resolve the Location the server returned against the endpoint, and never
   let it downgrade to http or leave the Supabase origin. */
function uploadUrlFrom(location: string | null): string {
  if (!location) throw new Error("no upload url");
  const ep = new URL(endpoint());
  const url = new URL(location, ep);
  if (url.host !== ep.host) throw new Error("unexpected upload url");
  url.protocol = ep.protocol;
  return url.toString();
}

async function createUpload(opts: TusOptions, token: string): Promise<string> {
  const { file, ticket, signal } = opts;
  const metadata = [
    `bucketName ${b64(ticket.bucket)}`,
    `objectName ${b64(ticket.objectName)}`,
    `contentType ${b64(ticket.contentType)}`,
    `cacheControl ${b64("3600")}`,
  ].join(",");
  const res = await send(
    "POST",
    endpoint(),
    {
      ...baseHeaders(token),
      "Upload-Length": String(file.size),
      "Upload-Metadata": metadata,
      /* The token decides (it was minted without upsert); this only says
         the same, so no Storage version reads its absence as consent. */
      "x-upsert": "false",
    },
    null,
    signal,
    REPLY_MS,
  );
  if (res.status !== 201) throw new UploadHttpError(res.status, res.body);
  return uploadUrlFrom(res.header("Location"));
}

async function currentOffset(url: string, token: string, signal: AbortSignal): Promise<number> {
  const res = await send("HEAD", url, baseHeaders(token), null, signal, REPLY_MS);
  if (res.status !== 200 && res.status !== 204) throw new UploadHttpError(res.status, res.body);
  const offset = Number(res.header("Upload-Offset"));
  if (!Number.isFinite(offset) || offset < 0) throw new Error("no offset");
  return offset;
}

/* A fresh token from the server. A thrown call (a dropped connection), an
   empty answer or none in time is tried again briefly before giving up. */
async function freshToken(
  renew: () => Promise<string | null>,
  signal: AbortSignal,
): Promise<string | null> {
  for (const delay of RENEW_DELAYS_MS) {
    if (delay) await wait(delay, signal);
    try {
      const token = await Promise.race([renew(), wait(RENEW_TIMEOUT_MS, signal).then(() => null)]);
      if (signal.aborted) throw new UploadAbortedError();
      if (token) return token;
    } catch (err) {
      if (err instanceof UploadAbortedError || signal.aborted) throw new UploadAbortedError();
    }
  }
  return null;
}

/* Upload the whole file. Resolves when Storage holds every byte; rejects with
   UploadAbortedError when the admin cancels, or an Error after the retries
   are spent. Network drops resume from the server's own offset. */
export async function tusUpload(opts: TusOptions): Promise<void> {
  const { file, ticket, signal, onProgress, onRetry, renewToken } = opts;
  let token = ticket.token;
  let url: string | null = null;
  let offset = 0;
  let attempt = 0;
  let stalls = 0;
  /* The most Storage has ever held: only beating it counts as progress. */
  let best = 0;
  let failingSince = 0;
  let renewals = 0;
  let renewedAt = -1;
  let resync = false;

  onProgress(0, file.size);
  while (true) {
    try {
      if (!url) {
        url = await createUpload(opts, token);
        offset = 0;
      } else if (attempt > 0 || resync) {
        const held = await currentOffset(url, token, signal);
        /* Storage kept part of what a failed request sent: that is progress,
           so a link too slow for a whole chunk still gets there. */
        if (held > best) {
          best = held;
          attempt = 0;
          stalls = 0;
        }
        offset = held;
        resync = false;
        onProgress(offset, file.size);
      }
      while (offset < file.size) {
        const end = Math.min(offset + CHUNK_SIZE, file.size);
        const start = offset;
        const res = await send(
          "PATCH",
          url,
          {
            ...baseHeaders(token),
            "Upload-Offset": String(start),
            "Content-Type": "application/offset+octet-stream",
          },
          file.slice(start, end),
          signal,
          end === file.size && file.size > LARGE_FILE ? LARGE_FINAL_REPLY_MS : CHUNK_REPLY_MS,
          (loaded) => onProgress(Math.min(file.size, start + loaded), file.size),
        );
        if (res.status !== 204 && res.status !== 200) throw new UploadHttpError(res.status, res.body);
        const next = Number(res.header("Upload-Offset"));
        offset = Number.isFinite(next) && next > start ? next : end;
        best = Math.max(best, offset);
        onProgress(offset, file.size);
        attempt = 0;
        stalls = 0;
      }
      return;
    } catch (err) {
      if (err instanceof UploadAbortedError || signal.aborted) throw new UploadAbortedError();
      /* An expired or rejected token: renew it for the same path and resume
         from the server's own offset. Not counted as a retry. A refusal
         straight after a renewal, with no bytes gained, is a real refusal:
         it falls through to the rules below and ends the upload. */
      if (tokenRefusal(err) && renewToken && renewals < MAX_RENEWALS && offset > renewedAt) {
        renewals += 1;
        renewedAt = offset;
        const fresh = await freshToken(renewToken, signal);
        if (fresh) {
          token = fresh;
          resync = true;
          continue;
        }
        throw err;
      }
      /* A plain refusal will not change on retry; a conflict, lock or rate
         limit might. */
      if (
        err instanceof UploadHttpError &&
        err.status >= 400 &&
        err.status < 500 &&
        ![409, 423, 429].includes(err.status)
      ) {
        throw err;
      }
      attempt += 1;
      if (attempt === 1) failingSince = Date.now();
      if (err instanceof UploadStalledError) stalls += 1;
      const spent = attempt >= RETRY_DELAYS_MS.length || stalls >= MAX_STALLS;
      const waitItOut =
        file.size > LARGE_FILE && best > 0 && Date.now() - failingSince < OUTAGE_MS;
      if (spent && !waitItOut) throw err;
      onRetry?.();
      await wait(RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)], signal);
    }
  }
}
