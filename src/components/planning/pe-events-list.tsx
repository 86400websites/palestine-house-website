"use client";

import * as React from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Archive,
  ArchiveRestore,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  MapPin,
  Ellipsis,
  Pencil,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { StarMark } from "@/components/shared/ornament";
import { deleteEventAction, setEventStatusAction, updateEventAction } from "@/lib/planning/actions";
import { formatEventDate } from "@/lib/planning/format";
import { STATUS_LABELS, type EventStatus, type PlanningEvent } from "@/lib/planning/types";
import { usePwToast } from "@/components/workspace-v2/pw-toast";
import { PeDialog, PeProgressBar } from "./pe-primitives";

/* My Events (EP1): search, filter, and manage the partner's own events.
   Every action goes through a Server Action → hardened RPC; the list updates
   only after the database confirms. */

type Item = { event: PlanningEvent; percent: number; openTasks: number };

type Filter = "active" | "ready" | "completed" | "archived" | "all";

const FILTERS: { key: Filter; label: string }[] = [
  { key: "active", label: "In progress" },
  { key: "ready", label: "Ready" },
  { key: "completed", label: "Completed" },
  { key: "archived", label: "Archived" },
  { key: "all", label: "All" },
];

function matchesFilter(status: EventStatus, filter: Filter): boolean {
  switch (filter) {
    case "active":
      return status === "draft" || status === "planning";
    case "all":
      return status !== "archived";
    default:
      return status === filter;
  }
}

export function PeEventsList({ events }: { events: Item[] }) {
  const router = useRouter();
  const { showToast } = usePwToast();
  const [items, setItems] = React.useState(events);
  const [query, setQuery] = React.useState("");
  const [filter, setFilter] = React.useState<Filter>("all");
  const [sort, setSort] = React.useState<"updated" | "date">("updated");
  const [renaming, setRenaming] = React.useState<PlanningEvent | null>(null);
  const [deleting, setDeleting] = React.useState<PlanningEvent | null>(null);

  React.useEffect(() => setItems(events), [events]);

  // Land on a populated tab when the partner has no active events.
  React.useEffect(() => {
    if (events.length > 0 && !events.some((e) => matchesFilter(e.event.status, "active"))) {
      setFilter(events.some((e) => e.event.status !== "archived") ? "all" : "archived");
    }
  }, [events]);

  const visible = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return items
      .filter(({ event }) => matchesFilter(event.status, filter))
      .filter(({ event }) =>
        !q
          ? true
          : [event.title, event.category, event.venue, event.location, event.description]
              .filter(Boolean)
              .some((v) => String(v).toLowerCase().includes(q)),
      )
      .sort((a, b) => {
        if (sort === "date") {
          const ad = a.event.eventDate ?? "9999-12-31";
          const bd = b.event.eventDate ?? "9999-12-31";
          return ad.localeCompare(bd);
        }
        return b.event.lastActivityAt.localeCompare(a.event.lastActivityAt);
      });
  }, [items, query, filter, sort]);

  async function changeStatus(event: PlanningEvent, status: Parameters<typeof setEventStatusAction>[1]) {
    const res = await setEventStatusAction(event.id, status);
    if (!res.ok) return showToast(res.error);
    setItems((prev) =>
      prev.map((it) =>
        it.event.id === event.id
          ? { ...it, event: { ...it.event, status: res.data.status as EventStatus, version: res.data.version } }
          : it,
      ),
    );
    showToast(
      status === "archived"
        ? "Event archived."
        : status === "restore"
          ? "Event restored."
          : `Marked as ${STATUS_LABELS[res.data.status as EventStatus].toLowerCase()}.`,
    );
    router.refresh();
  }

  if (items.length === 0) return <EmptyState />;

  return (
    <section className="pe-page pe-library" aria-labelledby="pe-events-title">
      <div className="pw-container">
        <header className="pe-page-head">
          <div>
            <h1 id="pe-events-title" className="pe-page-title">
              My Events
            </h1>
            <p className="pe-page-lead">Your ideas, plans and gatherings, all in one place.</p>
          </div>
          <Link href="/my-events/new" className="pe-btn pe-btn--primary">
            <Plus size={17} aria-hidden="true" />
            Plan an Event
          </Link>
        </header>

        <div className="pe-toolbar">
          <label className="pe-search">
            <Search size={17} aria-hidden="true" />
            <span className="pw-sr-only">Search your events</span>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by title, venue or place"
            />
          </label>
          <label className="pe-sort">
            <span className="pw-sr-only">Filter events</span>
            <select value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
              {FILTERS.map((option) => <option value={option.key} key={option.key}>{option.label}</option>)}
            </select>
          </label>
          <label className="pe-sort">
            <span className="pw-sr-only">Sort events</span>
            <select value={sort} onChange={(e) => setSort(e.target.value as "updated" | "date")}>
              <option value="updated">Recently updated</option>
              <option value="date">Event date</option>
            </select>
          </label>
        </div>

        <p className="pw-sr-only" role="status" aria-live="polite">
          {visible.length} {visible.length === 1 ? "event" : "events"} shown
        </p>

        {visible.length === 0 ? (
          <div className="pe-no-results">
            <p>No events match {query ? <>“{query}”</> : "this filter"}.</p>
            <button type="button" className="pe-link-button" onClick={() => { setQuery(""); setFilter("all"); }}>
              Show all events
            </button>
          </div>
        ) : (
          <ul className="pe-event-grid">
            {visible.map((item) => (
              <li key={item.event.id}>
                <EventCard
                  item={item}
                  onRename={() => setRenaming(item.event)}
                  onDelete={() => setDeleting(item.event)}
                  onStatus={(s) => changeStatus(item.event, s)}
                />
              </li>
            ))}
          </ul>
        )}
      </div>

      <RenameDialog
        event={renaming}
        onClose={() => setRenaming(null)}
        onSaved={(id, title, version) => {
          setItems((prev) =>
            prev.map((it) =>
              it.event.id === id ? { ...it, event: { ...it.event, title, titleIsProvisional: false, version } } : it,
            ),
          );
          showToast("Event renamed.");
          router.refresh();
        }}
      />
      <DeleteDialog
        event={deleting}
        onClose={() => setDeleting(null)}
        onDeleted={(id) => {
          setItems((prev) => prev.filter((it) => it.event.id !== id));
          showToast("Event deleted.");
          router.refresh();
        }}
      />
    </section>
  );
}

function EventCard({
  item,
  onRename,
  onDelete,
  onStatus,
}: {
  item: Item;
  onRename: () => void;
  onDelete: () => void;
  onStatus: (s: Parameters<typeof setEventStatusAction>[1]) => void;
}) {
  const { event, percent } = item;
  const date = formatEventDate(event.eventDate);
  const archived = event.status === "archived";
  const titleId = `pe-card-${event.id}`;

  return (
    <article className={`pe-event-card${archived ? " is-archived" : ""}`} aria-labelledby={titleId}>
      <div className="pe-event-art"><EventArtwork event={event} /></div>
      <div className="pe-event-card-body">
        <div className="pe-event-card-top">
          <span className={`pe-status pe-status--${event.status}`}>{STATUS_LABELS[event.status]}</span>
          <CardMenu title={event.title} status={event.status} eventId={event.id}
            onRename={onRename} onDelete={onDelete} onStatus={onStatus} />
        </div>
        <h2 id={titleId} className="pe-event-title" dir="auto"><Link href={`/my-events/${event.id}`}>{event.title}</Link></h2>
        <ul className="pe-meta">
          {date && <li><CalendarDays size={14} aria-hidden="true" />{date}</li>}
          {(event.venue || event.location) && <li><MapPin size={14} aria-hidden="true" /><span dir="auto">{[event.venue, event.location].filter(Boolean).join(", ")}</span></li>}
        </ul>
        <div className="pe-event-foot">
          <PeProgressBar percent={percent} label={`${event.title} plan progress`} compact />
        {archived ? (
          <button type="button" className="pe-btn pe-btn--secondary pe-btn--small" onClick={() => onStatus("restore")}>
            <ArchiveRestore size={15} aria-hidden="true" />
            Restore
          </button>
        ) : (
          <Link href={`/my-events/${event.id}`} className="pe-link-button">
            {event.status === "completed" ? "Open" : "Continue Planning"}
            <ArrowRight size={15} aria-hidden="true" />
          </Link>
        )}
      </div>
      </div>
    </article>
  );
}

const artwork = [
  [/tatreez|embroid|textile|تطريز|نسيج/iu, "tatreez-workshop"],
  [/cuisine|culinary|food|dinner|supper|cooking|طبخ|طعام|مطبخ/iu, "supper-club"],
  [/story|book|reading|poetry|حكايات|حكاية|كتاب|أدب/iu, "book-talk"],
  [/music|\boud\b|concert|performance|موسيقى|عود/iu, "oud-night"],
  [/film|cinema|screening|سينما|فيلم/iu, "film-screening"],
  [/architect|heritage space|عمارة/iu, "arch-cafe"],
  [/cultural evening|cultural event|gathering|community|ثقافي|لقاء/iu, "embassy-community-2"],
] as const;

function EventArtwork({ event }: { event: PlanningEvent }) {
  const patternId = React.useId();
  const topic = `${event.category ?? ""} ${event.title} ${event.description ?? ""}`;
  const image = artwork.find(([category]) => category.test(topic))?.[1];
  if (image) {
    return <Image src={`/assets/photos/ph-photo-${image}.jpg`} alt="" fill sizes="(max-width: 580px) 92vw, (max-width: 940px) 45vw, 30vw" />;
  }
  const palette = Number.parseInt(event.id.slice(-1), 16) % 3;
  return (
    <svg className={`pe-event-pattern pe-event-pattern--${palette}`} aria-hidden="true" width="100%" height="100%">
      <defs>
        <pattern id={patternId} width="72" height="72" patternUnits="userSpaceOnUse">
          <path d="M36 3v66M3 36h66M36 9l27 27-27 27L9 36zM36 21l15 15-15 15-15-15zM36 29l7 7-7 7-7-7z" fill="none" stroke="currentColor" strokeWidth="1" />
          <path d="M4 4l6 6-6 6M68 4l-6 6 6 6M4 68l6-6-6-6M68 68l-6-6 6-6" fill="none" stroke="currentColor" opacity=".53" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${patternId})`} />
    </svg>
  );
}

function CardMenu({
  title,
  status,
  eventId,
  onRename,
  onDelete,
  onStatus,
}: {
  title: string;
  status: EventStatus;
  eventId: string;
  onRename: () => void;
  onDelete: () => void;
  onStatus: (s: Parameters<typeof setEventStatusAction>[1]) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const buttonRef = React.useRef<HTMLButtonElement>(null);
  const menuId = React.useId();

  React.useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    wrapRef.current?.querySelector<HTMLElement>("[data-menu-item]")?.focus();
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const run = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };

  return (
    <div className="pe-menu-wrap" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className="pe-icon-button"
        aria-label={`More actions for ${title}`}
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((o) => !o)}
      >
        <Ellipsis size={18} aria-hidden="true" />
      </button>
      {open && (
        <div className="pe-menu" id={menuId}>
          <button type="button" data-menu-item onClick={run(onRename)}>
            <Pencil size={15} aria-hidden="true" /> Rename
          </button>
          <Link data-menu-item href={`/my-events/${eventId}?view=plan`} onClick={() => setOpen(false)}>
            <Pencil size={15} aria-hidden="true" /> Edit details
          </Link>
          {status !== "archived" && status !== "completed" && (
            <button type="button" data-menu-item onClick={run(() => onStatus("completed"))}>
              <CheckCircle2 size={15} aria-hidden="true" /> Mark as completed
            </button>
          )}
          {status === "completed" && (
            <button type="button" data-menu-item onClick={run(() => onStatus("planning"))}>
              <ArrowRight size={15} aria-hidden="true" /> Back to planning
            </button>
          )}
          {status === "archived" ? (
            <button type="button" data-menu-item onClick={run(() => onStatus("restore"))}>
              <ArchiveRestore size={15} aria-hidden="true" /> Restore
            </button>
          ) : (
            <button type="button" data-menu-item onClick={run(() => onStatus("archived"))}>
              <Archive size={15} aria-hidden="true" /> Archive
            </button>
          )}
          <button type="button" data-menu-item className="is-danger" onClick={run(onDelete)}>
            <Trash2 size={15} aria-hidden="true" /> Delete…
          </button>
        </div>
      )}
    </div>
  );
}

/* The form is mounted afresh for each opening and starts from the title as it
   was then. It does not follow the event while someone types: a save
   elsewhere used to reset the text and move the cursor (F17). */
export function RenameDialog({ event, onClose, onSaved }: {
  event: PlanningEvent | null;
  onClose: () => void;
  onSaved: (id: string, title: string, version: number) => void;
}) {
  return event ? <RenameForm key={event.id} event={event} onClose={onClose} onSaved={onSaved} /> : null;
}

function RenameForm({ event, onClose, onSaved }: { event: PlanningEvent; onClose: () => void; onSaved: (id: string, title: string, version: number) => void }) {
  const [title, setTitle] = React.useState(event.title);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pending) return;
    const next = title.trim();
    if (!next) return setError("Give your event a title.");
    if (next === event.title && !event.titleIsProvisional) return onClose();
    setPending(true);
    setError(null);
    const res = await updateEventAction(event.id, null, { title: next }).catch(() => null);
    setPending(false);
    if (!res) return setError("We couldn't reach the server. Your title is still here: try again.");
    if (!res.ok) return setError(res.error);
    onSaved(event.id, next, res.data.version);
    onClose();
  }

  return (
    <PeDialog open onClose={() => { if (!pending) onClose(); }} title="Rename event">
      <form onSubmit={(e) => void submit(e)}>
        <div className="pw-field">
          <label htmlFor="pe-rename">Event title</label>
          <input id="pe-rename" dir="auto" value={title} maxLength={120} data-autofocus onChange={(e) => setTitle(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby={error ? "pe-rename-error" : undefined} />
        </div>
        {error && <p id="pe-rename-error" className="pe-form-error" role="alert">{error}</p>}
        <div className="pe-dialog-actions">
          <button type="button" className="pe-btn pe-btn--secondary" disabled={pending} onClick={onClose}>Cancel</button>
          <button type="submit" className="pe-btn pe-btn--primary" disabled={pending}>{pending ? "Saving…" : "Save title"}</button>
        </div>
      </form>
    </PeDialog>
  );
}

export function DeleteDialog({
  event,
  onClose,
  onDeleted,
}: {
  event: PlanningEvent | null;
  onClose: () => void;
  onDeleted: (id: string) => void;
}) {
  const [confirmed, setConfirmed] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  // Only another event, or a new opening, clears the tick.
  const eventId = event?.id ?? null;
  React.useEffect(() => {
    setConfirmed(false);
    setError(null);
  }, [eventId]);

  return (
    <PeDialog
      open={Boolean(event)}
      onClose={onClose}
      title="Delete this event?"
      description={event ? `“${event.title}” will be permanently deleted, with its conversation, tasks and plan. This can't be undone.` : undefined}
    >
      <label className="pe-check">
        <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
        <span>I understand this permanently deletes the event and everything saved with it.</span>
      </label>
      <p className="pe-muted pe-small">If you might need it later, archive it instead.</p>
      {error && <p className="pe-form-error" role="alert">{error}</p>}
      <div className="pe-dialog-actions">
        <button type="button" className="pe-btn pe-btn--secondary" onClick={onClose}>
          Keep event
        </button>
        <button
          type="button"
          className="pe-btn pe-btn--danger"
          disabled={!confirmed || pending}
          onClick={() => {
            if (!event) return;
            startTransition(async () => {
              const res = await deleteEventAction(event.id, "delete");
              if (!res.ok) return setError(res.error);
              onDeleted(event.id);
              onClose();
            });
          }}
        >
          <Trash2 size={15} aria-hidden="true" />
          {pending ? "Deleting…" : "Delete permanently"}
        </button>
      </div>
    </PeDialog>
  );
}

function EmptyState() {
  return (
    <section className="pe-page pe-library" aria-labelledby="pe-empty-title">
      <div className="pw-container">
        <div className="pe-empty">
          <StarMark className="pe-empty-star" />
          <h1 id="pe-empty-title" className="pe-empty-title">
            Every meaningful event starts with an idea.
          </h1>
          <Link href="/my-events/new" className="pe-btn pe-btn--primary">
            <Plus size={17} aria-hidden="true" />
            Plan your first event
          </Link>
        </div>
      </div>
    </section>
  );
}
