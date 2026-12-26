import type {
  beginUploadAction,
  cancelUploadAction,
  finishUploadAction,
  remainingUploadsAction,
  renewUploadTokenAction,
} from "./admin-actions";

/* The editor's calls around an upload, each an ordinary request with its own
   limit. Not server actions: Next.js queues those one behind another and none
   can be cancelled, so one that never answered would hold the retry too (the
   route explains: src/app/api/program-library/upload/route.ts).

   The type import is erased; no server code reaches the browser. */

type Ops = {
  begin: typeof beginUploadAction;
  renew: typeof renewUploadTokenAction;
  finish: typeof finishUploadAction;
  cancel: typeof cancelUploadAction;
  remaining: typeof remainingUploadsAction;
};

/* Longer than the server may run one (the route's maxDuration, 60 seconds), so
   it only matters when the answer itself is lost. */
const ANSWER_MS = 75_000;

/* Rejects when the request fails, is refused outright or has no whole answer
   in time; giving up cancels it. */
export async function uploadCall<K extends keyof Ops>(
  op: K,
  input: Parameters<Ops[K]>[0],
  limitMs = ANSWER_MS,
): Promise<Awaited<ReturnType<Ops[K]>>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), limitMs);
  try {
    const res = await fetch("/api/program-library/upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op, input }),
      cache: "no-store",
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`upload call refused: ${res.status}`);
    return (await res.json()) as Awaited<ReturnType<Ops[K]>>;
  } finally {
    clearTimeout(timer);
  }
}
