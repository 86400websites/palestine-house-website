"use client";

import { useEffect } from "react";

/* /program#topic-<slug> → /program/guides#topic-<slug> (PL1-B).

   Before PL1, /program WAS the focus-area explorer, and its deep links are in
   saved bookmarks and in the owner's guide text (markdown written into the
   database as /program#topic-…). A fragment never reaches the server, so only
   the browser can forward it. replace(), not assign(): the landing must not
   sit in the history between the member and where they meant to go. Only a
   #topic- fragment forwards; the landing itself stays the landing. */

export function PlHashForward() {
  useEffect(() => {
    const hash = window.location.hash;
    if (/^#topic-[A-Za-z0-9%_-]+$/.test(hash)) {
      window.location.replace(`/program/guides${hash}`);
    }
  }, []);
  return null;
}
