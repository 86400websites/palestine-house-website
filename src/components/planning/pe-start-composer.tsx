"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowUp, LoaderCircle } from "lucide-react";
import { createEventAction } from "@/lib/planning/actions";
import { detectSensitive, SENSITIVE_LABELS } from "@/lib/planning/redact";
import { STARTING_PATHS } from "@/lib/planning/stages";
import { newClientId } from "./pe-primitives";
import { PeStarterOptions, PeWelcome } from "./pe-welcome";

/* The new-event composer (EP1). One sentence is enough; a starting path only
   pre-fills the text and the partner can always type their own. The client
   id makes a double-submit return the same event, never two. */

export function PeStartComposer({
  aiAvailable,
  initialPathId,
  arabic = false,
}: {
  aiAvailable: boolean;
  initialPathId: string | null;
  arabic?: boolean;
}) {
  const router = useRouter();
  const initial = STARTING_PATHS.find((p) => p.id === initialPathId) ?? null;
  const [text, setText] = React.useState<string>(initial?.starter ?? "");
  const [pathId, setPathId] = React.useState<string | null>(initial?.id ?? null);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();
  const clientId = React.useRef(newClientId());
  const textRef = React.useRef<HTMLTextAreaElement>(null);
  const sensitive = detectSensitive(text);

  function choose(id: string) {
    const p = STARTING_PATHS.find((x) => x.id === id);
    if (!p) return;
    setPathId(id);
    // Replace an untouched starter; keep anything the partner typed.
    const typedOwn = text.trim() && !STARTING_PATHS.some((x) => x.starter.trim() === text.trim());
    if (!typedOwn) setText(p.starter);
    requestAnimationFrame(() => {
      const el = textRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  }

  function submit(withText: boolean) {
    setError(null);
    const category = STARTING_PATHS.find((p) => p.id === pathId);
    startTransition(async () => {
      const res = await createEventAction({
        clientId: clientId.current,
        firstMessage: withText ? text.trim() : undefined,
        category: category && "category" in category ? category.category : undefined,
        mode: aiAvailable ? "ai" : "guided",
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      const opening = aiAvailable && withText ? "?opening=1" : "";
      router.push(`/my-events/${res.data.eventId}${opening}`);
    });
  }

  const canSend = text.trim().length > 0 && text.length <= 2000;

  return (
    <section className="pe-start pe-start-redesign" aria-labelledby="pe-start-title">
      <div className="pe-start-nav">
        <Link href="/my-events" className="pe-conversation-back"><ArrowLeft size={17} aria-hidden="true" /> My Events</Link>
      </div>
      <div className="pe-start-content">
        <PeWelcome arabic={arabic} headingId="pe-start-title" page live={aiAvailable} />
        <form onSubmit={(e) => { e.preventDefault(); if (canSend) submit(true); }}>
          <div className="pe-composer">
            <label className="pw-sr-only" htmlFor="pe-start-text">Describe your event</label>
            <textarea id="pe-start-text" ref={textRef} dir="auto" value={text} maxLength={2000} rows={1}
              placeholder="Tell me about your event…"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (canSend && !pending) submit(true);
                }
              }} />
            <button type="submit" className="pe-send" disabled={!canSend || pending} aria-label="Start planning" title="Start planning">
              {pending ? <LoaderCircle className="pe-spin" size={18} aria-hidden="true" /> : <ArrowUp size={19} aria-hidden="true" />}
            </button>
          </div>
          {sensitive.length > 0 && <p className="pe-warning" role="status">
            Consider removing {sensitive.map((k) => SENSITIVE_LABELS[k]).join(" and ")} before you continue.
          </p>}
          {error && <p className="pe-form-error" role="alert">{error}</p>}
          <PeStarterOptions selected={pathId} onChoose={(path) => choose(path.id)} />
          <button type="button" className="pe-link-button pe-start-skip" onClick={() => submit(false)} disabled={pending}>Start without a description</button>
        </form>
        <p className="pe-composer-foot">Private to your account. Keep personal details out of your plan.</p>
      </div>
    </section>
  );
}
