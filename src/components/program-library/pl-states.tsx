"use client";

import { useCallback, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CircleAlert, Library, SearchX } from "lucide-react";
import type { PlEntry } from "@/lib/program-library/types";

/* Shared member-library states (PL1): the empty, no-match and failed-read
   panels, and the details-dialog bookkeeping both views use. The first two
   are the prototype's copy. The failed-read panel is new copy, written to the
   brand-voice rules (short, plain, no blame) because the prototype had no
   server to fail. */

export function PlNoMatches({ onClear }: { onClear: () => void }) {
  return (
    <div className="pl-empty" role="status">
      <SearchX className="pl-icon" aria-hidden="true" />
      <h3>No matching entries</h3>
      <p>Try another word or remove the filters.</p>
      <button type="button" className="pl-outline" onClick={onClear}>
        Clear search &amp; filters
      </button>
    </div>
  );
}

export function PlNothingYet() {
  return (
    <div className="pl-empty">
      <Library className="pl-icon" aria-hidden="true" />
      <h3>Nothing here yet</h3>
      <p>New resources will appear here when published.</p>
      <Link className="pl-outline" href="/program/library">
        Program Library
      </Link>
    </div>
  );
}

export function PlReadFailed() {
  const router = useRouter();
  return (
    <div className="pl-empty" role="alert">
      <CircleAlert className="pl-icon" aria-hidden="true" />
      <h3>The library could not load</h3>
      <p>Please try again in a moment.</p>
      <button type="button" className="pl-outline" onClick={() => router.refresh()}>
        Try again
      </button>
    </div>
  );
}

/* Which entry's details are open, and where focus goes back to. */
export function useDetails() {
  const [open, setOpen] = useState<PlEntry | null>(null);
  const origin = useRef<HTMLElement | null>(null);
  const show = useCallback((entry: PlEntry, from: HTMLElement) => {
    origin.current = from;
    setOpen(entry);
  }, []);
  const close = useCallback(() => {
    setOpen(null);
    const el = origin.current;
    origin.current = null;
    if (el && el.isConnected) requestAnimationFrame(() => el.focus());
  }, []);
  return { open, show, close };
}

export function resultCount(n: number): string {
  return `${n} ${n === 1 ? "result" : "results"}`;
}
