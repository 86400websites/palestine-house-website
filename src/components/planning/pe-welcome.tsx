"use client";

import { PeBetaBadge, PeBetaNotice } from "./pe-beta";
import { StarMark } from "@/components/shared/ornament";
import { ASSISTANT_GREETING } from "@/lib/planning/copy";
import { STARTING_PATHS } from "@/lib/planning/stages";

const starters = [
  { id: "find-idea", label: "Help me find an idea" },
  { id: "cultural-evening", label: "Plan a cultural evening" },
  { id: "first-event", label: "I’m organising my first event" },
] as const;

export function PeWelcome({ headingId, page = false, live = false, arabic = false }: { headingId?: string; page?: boolean; live?: boolean; arabic?: boolean }) {
  const Heading = page ? "h1" : "h2";
  return (
    <div className="pe-welcome">
      <span className="pe-welcome-seal" aria-hidden="true"><StarMark /></span>
      {page && <p className="pe-darb-label">Darb <span aria-hidden="true">·</span> <span lang="ar" dir="rtl">درب</span> <PeBetaBadge /></p>}
      <Heading id={headingId}>What are you imagining?</Heading>
      <p>{live ? ASSISTANT_GREETING : "Every meaningful gathering starts with an idea."}</p>
      {page && <PeBetaNotice arabic={arabic} />}
    </div>
  );
}

export function PeStarterOptions({ onChoose, selected }: {
  onChoose: (path: (typeof STARTING_PATHS)[number]) => void;
  selected?: string | null;
}) {
  return (
    <ul className="pe-starter-options" aria-label="Starting ideas">
      {starters.map(({ id, label }) => {
        const path = STARTING_PATHS.find((option) => option.id === id)!;
        return <li key={id}><button type="button" onClick={() => onChoose(path)} aria-pressed={selected === undefined ? undefined : selected === id}>{label}</button></li>;
      })}
    </ul>
  );
}
