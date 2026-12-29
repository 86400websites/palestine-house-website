/* Only unambiguous standalone statements are eligible for an automatic
   deterministic save. Questions, ranges, proposals and longer prose stay in
   the conversation for the organiser or assistant to clarify. */
export function explicitAttendanceExperimentEnabled(env: Record<string, string | undefined>): boolean {
  return env.NODE_ENV === "development" && env.DARB_EXPLICIT_ATTENDANCE_ENABLED === "true";
}

export function explicitAttendance(message: string): number | null {
  const match = /^(?:attendance\s*:\s*|(?:change|set|update)\s+(?:the\s+)?(?:expected\s+)?attendance\s+to\s+|(?:we\s+)?expect\s+)(\d{1,3}(?:,\d{3})*|\d{1,6})(?:\s+(?:people|guests|attendees))?[.!]?$/i.exec(message.trim());
  if (!match) return null;
  const value = Number(match[1].replace(/,/g, ""));
  return Number.isInteger(value) && value >= 1 && value <= 100000 ? value : null;
}

export function isExplicitAttendanceChange(message: string): boolean {
  return explicitAttendance(message) !== null && /^(?:change|set|update)\s/i.test(message.trim());
}
