/* Temporary drafts are tied to the event version used to generate them.
   Missing baselines fail closed; the server still checks the version on save. */
export function temporaryDraftIsCurrent(baseVersion: number | undefined, currentVersion: number): boolean {
  return Number.isInteger(baseVersion) && baseVersion === currentVersion;
}

export function reviewSaveBlock(visibleVersion: number, currentVersion: number, hasSections: boolean, hasTemporaryDraft: boolean): "changed" | "temporary" | null {
  if (visibleVersion !== currentVersion) return "changed";
  if (hasSections && hasTemporaryDraft) return "temporary";
  return null;
}
