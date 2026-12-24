/* The first bytes of an uploaded object, read for the format check
   (finishUploadAction). Its own small module so that
   scripts/verify-program-library-upload.ts can run it without a server.

   WHY THE ABORT SIGNAL (PL1-FIX-01). Next.js wraps fetch, and without a
   signal it hands back one half of a split (teed) response body. This read
   stops after `limit` bytes, and cancelling one half of a split body waits
   for the other half, which nobody reads: `await reader.cancel()` never
   settled, so every file of 1 KB or more hung here and no upload was ever
   accepted. A smaller file reached the end of its body first, which is why
   the 70-byte test images passed. A fetch that carries a signal is not split,
   and the abort below ends the transfer, so nothing waits on a cancel.

   The deadline covers the whole attempt, the request and the body. */
export async function readHead(
  url: string,
  limit: number,
  timeoutMs: number,
): Promise<Uint8Array | null> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });

  const read = async (): Promise<Uint8Array | null> => {
    const res = await fetch(url, {
      headers: { Range: `bytes=0-${limit - 1}` },
      cache: "no-store",
      signal: controller.signal,
    });
    const reader = res.ok ? res.body?.getReader() : undefined;
    if (!reader) return null;
    /* Up to the first `limit` bytes, then stop: even a server that ignored
       the Range header never sends a film through here. */
    const out = new Uint8Array(limit);
    let have = 0;
    while (have < limit) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const take = Math.min(value.length, limit - have);
      out.set(value.subarray(0, take), have);
      have += take;
    }
    return have > 0 ? out.slice(0, have) : null;
  };

  try {
    /* The race, not only the abort, bounds the wait: a body that ignored the
       signal would still not hold the caller. */
    return await Promise.race([read().catch(() => null), deadline]);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
