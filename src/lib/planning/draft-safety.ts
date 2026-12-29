/* Temporary drafts are tied to the event version used to generate them.
   Missing baselines fail closed; the server still checks the version on save. */
export function temporaryDraftIsCurrent(baseVersion: number | undefined, currentVersion: number): boolean {
  return Number.isInteger(baseVersion) && baseVersion === currentVersion;
}
