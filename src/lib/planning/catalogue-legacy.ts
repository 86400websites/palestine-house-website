/* Legacy references are plain text: never guess their IDs or remove them via AI. */
export function replacesLegacyCatalogueNotes(current: string | undefined, proposed: string | null | undefined): boolean {
  return Boolean(current?.includes("Palestine House Program Library:") && proposed !== undefined && proposed !== current);
}
