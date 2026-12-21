"use client";

import { useState } from "react";
import { COLLECTION_META, kindOf, type PlCollection } from "@/lib/program-library/collections";

/* An entry's picture (PL1): its cover when it has one; otherwise a film or
   exhibition falls back to its collection's photo, and a contact gets a
   monogram — the prototype's rules. A cover that fails to load (access
   withdrawn, a network blip) falls back the same way rather than showing a
   broken image. Covers are same-origin gated URLs, so a plain <img> is used:
   next/image would fetch them from the server without the member's session. */

export function monogramOf(title: string): string {
  const words = title.trim().split(/\s+/).filter(Boolean);
  const letters = words.slice(0, 2).map((w) => Array.from(w)[0] ?? "");
  return letters.join("").toUpperCase() || "·";
}

/* The prototype tints alternate rows: every 2nd copper, every 3rd red. */
export function toneOf(index: number): string {
  const n = index + 1;
  if (n % 3 === 0) return " is-tone-2";
  if (n % 2 === 0) return " is-tone-1";
  return "";
}

export function PlThumb({
  collection,
  title,
  coverUrl,
  index = 0,
  className = "",
  eager = false,
}: {
  collection: PlCollection;
  title: string;
  coverUrl: string | null;
  index?: number;
  className?: string;
  /* The details sheet opens on demand, so its photo loads at once rather
     than lazily (a lazy photo was still arriving when the sheet appeared). */
  eager?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const meta = COLLECTION_META[collection];
  const src = coverUrl && !failed ? coverUrl : kindOf(collection) === "contact" ? null : meta.image;

  if (!src) {
    return (
      <span className={`pl-monogram${toneOf(index)} ${className}`.trim()} aria-hidden="true">
        {monogramOf(title)}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- gated same-origin covers; see above
    <img
      src={src}
      alt=""
      className={className || undefined}
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      style={src === meta.image ? { objectPosition: meta.imagePosition } : undefined}
      onError={() => setFailed(true)}
    />
  );
}
