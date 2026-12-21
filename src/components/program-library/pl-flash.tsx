"use client";

import { useEffect } from "react";
import { X } from "lucide-react";

/* The prototype's toast (PL1-J/K): one message, announced politely, closed
   by its X or after 6.5 seconds. */

const FLASH_MS = 6500;

export function PlFlash({ message, onClose }: { message: string | null; onClose: () => void }) {
  useEffect(() => {
    if (!message) return;
    const t = window.setTimeout(onClose, FLASH_MS);
    return () => window.clearTimeout(t);
  }, [message, onClose]);

  return (
    <div role="status" aria-live="polite">
      {message ? (
        <div className="pl-flash">
          <span>{message}</span>
          <button type="button" className="pl-round" aria-label="Close" title="Close" onClick={onClose}>
            <X className="pl-icon" aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </div>
  );
}

export const SAVED_MESSAGES = {
  published: "Published for members",
  changes: "Changes published",
  draft: "Draft saved · Hidden from members",
  unpublished: "Unpublished · Saved as a draft",
} as const;

export type PlSavedKind = keyof typeof SAVED_MESSAGES;

export function isSavedKind(v: unknown): v is PlSavedKind {
  return typeof v === "string" && v in SAVED_MESSAGES;
}
