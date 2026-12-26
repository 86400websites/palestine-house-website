"use client";

import * as React from "react";
import { CircleAlert, Check, LoaderCircle, X } from "lucide-react";
import { isRtlText } from "@/lib/planning/format";

/* Small shared UI pieces for event planning (EP1), in the .pw- register. */

/* ---- Progress ----------------------------------------------------------- */

export function PeProgressBar({
  percent,
  label,
  compact = false,
}: {
  percent: number;
  label: string;
  compact?: boolean;
}) {
  const value = Math.max(0, Math.min(100, Math.round(percent)));
  return (
    <div className={`pe-progress${compact ? " pe-progress--compact" : ""}`}>
      <div
        className="pe-progress-track"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        aria-valuetext={`${value}% of the plan filled in`}
      >
        <span className="pe-progress-fill" style={{ width: `${value}%` }} />
      </div>
      <span className="pe-progress-value" aria-hidden="true">
        {value}%
      </span>
    </div>
  );
}

/* ---- Save status -------------------------------------------------------- */

export type SaveState = { status: "idle" | "saving" | "saved" | "error"; retry?: () => void };

export function PeSaveStatus({ state, compact = false }: { state: SaveState; compact?: boolean }) {
  const labelClass = compact ? "pw-sr-only" : undefined;
  return (
    <span className={`pe-save pe-save--${state.status}`} role="status" aria-live="polite">
      {state.status === "saving" && (
        <>
          <LoaderCircle className="pe-spin" size={14} aria-hidden="true" /><span className={labelClass}>Saving…</span>
        </>
      )}
      {state.status === "saved" && (
        <>
          <Check size={14} aria-hidden="true" /><span className={labelClass}>Saved</span>
        </>
      )}
      {state.status === "error" && (
        <>
          <CircleAlert size={14} aria-hidden="true" /><span className={labelClass}>Unable to save</span>
          {state.retry && (
            <button type="button" className="pe-link-button" onClick={state.retry}>
              Retry
            </button>
          )}
        </>
      )}
    </span>
  );
}

/* ---- Dialog (native <dialog>: focus trap, Escape and inert background) -- */

export function PeDialog({
  open,
  onClose,
  title,
  description,
  children,
  wide = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  wide?: boolean;
}) {
  const ref = React.useRef<HTMLDialogElement>(null);
  const titleId = React.useId();
  const descId = React.useId();

  React.useEffect(() => {
    const el = ref.current;
    if (!open || !el) return;
    const trigger = document.activeElement;
    if (!el.open) el.showModal();
    return () => {
      if (el.open) el.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={`pe-dialog${wide ? " pe-dialog--wide" : ""}`}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="pe-dialog-body">
        <div className="pe-dialog-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="pe-icon-button" onClick={onClose} aria-label="Close">
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        {description && (
          <p id={descId} className="pe-dialog-desc">
            {description}
          </p>
        )}
        {children}
      </div>
    </dialog>
  );
}

/* ---- Rich text: a tiny, safe Markdown subset ---------------------------- */
/* Assistant replies use **bold**, *italic*, short "-" / "1." lists and
   paragraphs. Rendered as React elements from plain text — never as HTML, so
   nothing the model writes can inject markup. */

function inline(text: string, keyBase: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /(\*\*[^*\n]+\*\*|\*[^*\n]+\*|`[^`\n]+`)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const token = m[0];
    if (token.startsWith("**")) out.push(<strong key={`${keyBase}-${i}`}>{token.slice(2, -2)}</strong>);
    else if (token.startsWith("`")) out.push(<code key={`${keyBase}-${i}`}>{token.slice(1, -1)}</code>);
    else out.push(<em key={`${keyBase}-${i}`}>{token.slice(1, -1)}</em>);
    last = m.index + token.length;
    i += 1;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function PeRichText({ text }: { text: string }) {
  const blocks = text.replace(/\r\n/g, "\n").split(/\n{2,}/);
  return (
    <>
      {blocks.map((block, bi) => {
        const lines = block.split("\n").filter((l) => l.trim().length > 0);
        if (lines.length === 0) return null;
        const bullet = lines.every((l) => /^\s*[-*•]\s+/.test(l));
        const numbered = lines.every((l) => /^\s*\d+[.)]\s+/.test(l));
        if (bullet || numbered) {
          const items = lines.map((l, li) => (
            <li key={li}>{inline(l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, ""), `${bi}-${li}`)}</li>
          ));
          return numbered ? <ol key={bi}>{items}</ol> : <ul key={bi}>{items}</ul>;
        }
        if (/^#{1,4}\s/.test(lines[0]) && lines.length === 1) {
          return (
            <p key={bi} className="pe-rich-heading">
              {inline(lines[0].replace(/^#{1,4}\s/, ""), `${bi}`)}
            </p>
          );
        }
        return (
          <p key={bi}>
            {lines.map((l, li) => (
              <React.Fragment key={li}>
                {li > 0 && <br />}
                {inline(l, `${bi}-${li}`)}
              </React.Fragment>
            ))}
          </p>
        );
      })}
    </>
  );
}

/* Direction for user/assistant text: Arabic renders RTL, mixed text keeps
   dir="auto" so the browser's bidi algorithm handles embedded words. */
export function textDir(text: string): "rtl" | "auto" {
  return isRtlText(text) ? "rtl" : "auto";
}

/* ---- ids ---------------------------------------------------------------- */

export function newClientId(): string {
  return crypto.randomUUID();
}
