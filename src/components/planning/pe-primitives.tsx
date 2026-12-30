"use client";

import * as React from "react";
import { Check, CircleAlert, LoaderCircle, PencilLine, X } from "lucide-react";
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

export type SaveState = { status: "idle" | "unsaved" | "saving" | "saved" | "attention" | "error"; retry?: () => void };

const SAVE_LABELS: Record<Exclude<SaveState["status"], "idle">, string> = {
  unsaved: "Unsaved changes", saving: "Saving…", saved: "Saved", attention: "Needs your attention", error: "Not saved",
};

export function PeSaveStatus({ state, compact = false }: { state: SaveState; compact?: boolean }) {
  // Trouble is always spelled out; only good news may shrink to an icon.
  const quiet = compact && state.status !== "error" && state.status !== "attention";
  const Icon = state.status === "saving" ? LoaderCircle : state.status === "saved" ? Check : state.status === "unsaved" ? PencilLine : CircleAlert;
  return (
    <span className={`pe-save pe-save--${state.status}`}>
      <span role="status" className="pe-save-words">
        {state.status !== "idle" && <>
          <Icon className={state.status === "saving" ? "pe-spin" : undefined} size={14} aria-hidden="true" />
          <span className={quiet ? "pw-sr-only" : undefined}>{SAVE_LABELS[state.status]}</span>
        </>}
      </span>
      {state.status === "error" && state.retry && (
        <button type="button" className="pe-link-button" onClick={state.retry}>Retry</button>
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
  rtl = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  wide?: boolean;
  rtl?: boolean;
}) {
  const ref = React.useRef<HTMLDialogElement>(null);
  const titleId = React.useId();
  const descId = React.useId();

  React.useEffect(() => {
    const el = ref.current;
    if (!open || !el) return;
    const trigger = document.activeElement;
    if (!el.open) el.showModal();
    const field = el.querySelector<HTMLInputElement>("[data-autofocus]");
    if (field) { field.focus(); field.select(); }
    return () => {
      if (el.open) el.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={`pe-dialog${wide ? " pe-dialog--wide" : ""}`}
      dir={rtl ? "rtl" : undefined}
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
          <button type="button" className="pe-icon-button" onClick={onClose} aria-label={rtl ? "إغلاق" : "Close"}>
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

/* ---- Rich text: a small, safe Markdown subset ---------------------------- */
/* Assistant replies use **bold**, *italic*, lists, short headings, rules and
   tables. Rendered as React elements from plain text, never as HTML, so
   nothing the model writes can inject markup.

   Direction is decided block by block (F10): an English paragraph inside an
   Arabic reply keeps its full stop on the right side, and the reverse. Runs
   in the other script are isolated so their punctuation cannot wander. */

function inline(text: string, keyBase: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /(\*\*\*[^*\n]+\*\*\*|\*\*[^*\n]+\*\*|(?<![\w*])\*[^*\s][^*\n]*\*(?![\w*])|`[^`\n]+`)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  // Marks the pattern could not pair are formatting debris, not words.
  const plain = (s: string) => s.replace(/\*{2,}/g, "");
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push(plain(text.slice(last, m.index)));
    const token = m[0];
    const key = `${keyBase}-${i}`;
    if (token.startsWith("***")) out.push(<strong key={key}><em>{token.slice(3, -3)}</em></strong>);
    else if (token.startsWith("**")) out.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    else if (token.startsWith("`")) out.push(<bdi key={key}><code>{token.slice(1, -1)}</code></bdi>);
    else out.push(<em key={key}>{token.slice(1, -1)}</em>);
    last = m.index + token.length;
    i += 1;
  }
  if (last < text.length) out.push(plain(text.slice(last)));
  return out;
}

const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const LIST = /^(\s*)([-*•–]|\d+[.)]|[٠-٩]+[.)])\s+/;
const cellsOf = (line: string) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim().replace(/^[-•]\s+/, ""));

type Block =
  | { kind: "p" | "h"; lines: string[] }
  | { kind: "ul" | "ol"; items: { text: string; nested: string[] }[]; start: number }
  | { kind: "table"; head: string[] | null; rows: string[][] }
  | { kind: "hr" };

function readBlocks(text: string): Block[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i += 1; continue; }
    if (RULE.test(line)) { blocks.push({ kind: "hr" }); i += 1; continue; }
    const heading = /^\s*#{1,6}\s+(.*)$/.exec(line);
    if (heading) { blocks.push({ kind: "h", lines: [heading[1].replace(/\s+#+\s*$/, "")] }); i += 1; continue; }
    if (line.includes("|") && lines[i + 1]?.includes("|")) {
      const group: string[] = [];
      while (i < lines.length && lines[i].includes("|")) group.push(lines[i++]);
      const ruled = group.length > 1 && TABLE_RULE.test(group[1]);
      const rows = group.filter((l) => !TABLE_RULE.test(l)).map(cellsOf);
      blocks.push({ kind: "table", head: ruled ? rows[0] : null, rows: ruled ? rows.slice(1) : rows });
      continue;
    }
    const item = LIST.exec(line);
    if (item) {
      const ordered = /\d|[٠-٩]/.test(item[2]);
      const indent = item[1].length;
      const items: { text: string; nested: string[] }[] = [];
      while (i < lines.length) {
        const next = LIST.exec(lines[i]);
        if (next && next[1].length <= indent && /\d|[٠-٩]/.test(next[2]) !== ordered) break;
        if (next && next[1].length <= indent) items.push({ text: lines[i].slice(next[0].length), nested: [] });
        else if (next && items.length) items[items.length - 1].nested.push(lines[i].slice(next[0].length));
        else if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) items[items.length - 1].text += ` ${lines[i].trim()}`;
        else if (!lines[i].trim() && LIST.test(lines[i + 1] ?? "")) { /* a loose list */ }
        else break;
        i += 1;
      }
      blocks.push({ kind: ordered ? "ol" : "ul", items, start: ordered ? Number.parseInt(item[2], 10) || 1 : 1 });
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !RULE.test(lines[i]) && !/^\s*#{1,6}\s/.test(lines[i]) && !(para.length && LIST.test(lines[i])) && !(lines[i].includes("|") && lines[i + 1]?.includes("|"))) para.push(lines[i++]);
    blocks.push({ kind: "p", lines: para });
  }
  return blocks;
}

export function PeRichText({ text }: { text: string }) {
  return (
    <>
      {readBlocks(text).map((b, bi) => {
        if (b.kind === "hr") return <hr key={bi} />;
        if (b.kind === "table") {
          const dir = blockDir(b.rows.flat().join(" "));
          return (
            <div key={bi} className="pe-table-wrap" dir={dir}>
              <table className="pe-table">
                {b.head && <thead><tr>{b.head.map((c, ci) => <th key={ci} scope="col" dir="auto">{inline(c, `${bi}-h-${ci}`)}</th>)}</tr></thead>}
                <tbody>{b.rows.map((r, ri) => <tr key={ri}>{r.map((c, ci) => <td key={ci} dir="auto" data-label={b.head?.[ci]?.replace(/\*/g, "") || undefined}>{inline(c, `${bi}-${ri}-${ci}`)}</td>)}</tr>)}</tbody>
              </table>
            </div>
          );
        }
        if ("items" in b) {
          const dir = blockDir(b.items.map((x) => x.text).join(" "));
          const items = b.items.map((x, li) => (
            <li key={li} dir={blockDir(x.text)}>
              {inline(x.text, `${bi}-${li}`)}
              {x.nested.length > 0 && <ul>{x.nested.map((n, ni) => <li key={ni} dir={blockDir(n)}>{inline(n, `${bi}-${li}-${ni}`)}</li>)}</ul>}
            </li>
          ));
          return b.kind === "ol" ? <ol key={bi} dir={dir} start={b.start}>{items}</ol> : <ul key={bi} dir={dir}>{items}</ul>;
        }
        return (
          <p key={bi} dir={blockDir(b.lines.join(" "))} className={b.kind === "h" ? "pe-rich-heading" : undefined}>
            {b.lines.map((l, li) => (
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

/* One block's direction: its main script, not merely its first letter. */
function blockDir(text: string): "rtl" | "ltr" {
  return isRtlText(text) ? "rtl" : "ltr";
}

/* Direction for a whole message or a mixed value. */
export function textDir(text: string): "rtl" | "auto" {
  return isRtlText(text) ? "rtl" : "auto";
}

/* ---- ids ---------------------------------------------------------------- */

export function newClientId(): string {
  return crypto.randomUUID();
}
