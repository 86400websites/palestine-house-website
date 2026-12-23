/* The toast messages the editor hands back to the manager on its URL
   (?saved=…), PL1-J/K. A plain module, not a client one: the manager's
   server page validates the parameter with isSavedKind(), and a function
   exported from a "use client" file cannot be called on the server (the
   Preview answered that page with the error screen until this moved). */

export const SAVED_MESSAGES = {
  published: "Published for members",
  changes: "Changes published",
  draft: "Draft saved · Hidden from members",
  unpublished: "Unpublished · Saved as a draft",
} as const;

export type PlSavedKind = keyof typeof SAVED_MESSAGES;

export function isSavedKind(v: unknown): v is PlSavedKind {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(SAVED_MESSAGES, v);
}
