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
     - lifetime  the upload URL lasts 24 hours; the token 2 hours, so a
                 401/403 mid-upload asks the server for a fresh token for the
                 same reserved path (renewToken) and carries on from the
                 server's offset, up to MAX_RENEWALS times
   No secret is used or needed here: the token authorises this one reserved
   path only, and Storage's insert policy re-checks is_admin() and the
   reservation (0037). */

export const CHUNK_SIZE = 6 * 1024 * 1024;
const RETRY_DELAYS_MS = [0, 1000, 3000, 5000, 10000, 20000];
/* 2 hours a token: 12 renewals cover the upload URL's whole 24 hours. */
const MAX_RENEWALS = 12;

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
  /* A fresh token for the same reserved path, or null when the server
     refuses (the reservation is gone, the session ended). */
  renewToken?: () => Promise<string | null>;
};

/* A refusal from Storage. 413 means the file is over the project's storage
   limit (Free plan: 50 MB a file), which the editor says in plain words. */
export class UploadHttpError extends Error {
  constructor(public status: number) {
    super(`http ${status}`);
  }
}

export class UploadAbortedError extends Error {
  constructor() {
    super("aborted");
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

type XhrResult = { status: number; header: (name: string) => string | null };

function send(
  method: string,
  url: string,
  headers: Record<string, string>,
  body: Blob | null,
  signal: AbortSignal,
  onUpload?: (loaded: number) => void,
): Promise<XhrResult> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new UploadAbortedError());
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    if (onUpload) xhr.upload.onprogress = (e) => onUpload(e.loaded);
    const abort = () => xhr.abort();
    signal.addEventListener("abort", abort, { once: true });
    xhr.onload = () => {
      signal.removeEventListener("abort", abort);
      resolve({ status: xhr.status, header: (n) => xhr.getResponseHeader(n) });
    };
    xhr.onerror = () => {
      signal.removeEventListener("abort", abort);
      reject(new Error("network"));
    };
    xhr.onabort = () => {
      signal.removeEventListener("abort", abort);
      reject(new UploadAbortedError());
    };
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
      "x-upsert": "false",
    },
    null,
    signal,
  );
  if (res.status !== 201) throw new UploadHttpError(res.status);
  return uploadUrlFrom(res.header("Location"));
}

async function currentOffset(url: string, token: string, signal: AbortSignal): Promise<number> {
  const res = await send("HEAD", url, baseHeaders(token), null, signal);
  if (res.status !== 200 && res.status !== 204) throw new UploadHttpError(res.status);
  const offset = Number(res.header("Upload-Offset"));
  if (!Number.isFinite(offset) || offset < 0) throw new Error("no offset");
  return offset;
}

/* Upload the whole file. Resolves when Storage holds every byte; rejects with
   UploadAbortedError when the admin cancels, or an Error after the retries
   are spent. Network drops resume from the server's own offset. */
export async function tusUpload(opts: TusOptions): Promise<void> {
  const { file, ticket, signal, onProgress, renewToken } = opts;
  let token = ticket.token;
  let url: string | null = null;
  let offset = 0;
  let attempt = 0;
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
        offset = await currentOffset(url, token, signal);
        resync = false;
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
          (loaded) => onProgress(Math.min(file.size, start + loaded), file.size),
        );
        if (res.status !== 204 && res.status !== 200) throw new UploadHttpError(res.status);
        const next = Number(res.header("Upload-Offset"));
        offset = Number.isFinite(next) && next > start ? next : end;
        onProgress(offset, file.size);
        attempt = 0;
      }
      return;
    } catch (err) {
      if (err instanceof UploadAbortedError || signal.aborted) throw new UploadAbortedError();
      /* An expired token: renew it for the same path and resume from the
         server's own offset. Not counted as a retry. A refusal straight after
         a renewal, with no bytes gained, is a real refusal: give up. */
      if (
        err instanceof UploadHttpError &&
        (err.status === 401 || err.status === 403) &&
        renewToken &&
        renewals < MAX_RENEWALS &&
        offset > renewedAt
      ) {
        renewals += 1;
        renewedAt = offset;
        const fresh = await renewToken();
        if (signal.aborted) throw new UploadAbortedError();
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
      if (attempt >= RETRY_DELAYS_MS.length) throw err;
      await wait(RETRY_DELAYS_MS[attempt], signal);
    }
  }
}
