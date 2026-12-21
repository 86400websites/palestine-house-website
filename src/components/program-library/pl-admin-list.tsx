"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Library, Plus, Search } from "lucide-react";
import {
  COLLECTION_META,
  COLLECTIONS,
  kindOf,
  type PlCollection,
} from "@/lib/program-library/collections";
import { norm } from "@/lib/program-library/search";
import { setPublishedAction } from "@/lib/program-library/admin-actions";
import type { PlAdminRow } from "@/lib/program-library/types";
import { COLLECTION_ICON } from "./pl-icons";
import { PlConfirm, type PlConfirmSpec } from "./pl-confirm";
import { SAVED_MESSAGES, type PlSavedKind } from "@/lib/program-library/saved";
import { PlFlash } from "./pl-flash";
import { PlNoMatches } from "./pl-states";
import { PlThumb } from "./pl-thumb";

/* /admin/content/program-library — the management table (PL1-J). Drafts and
   published entries of one collection at a time, with search and a status
   filter, and Edit / Publish / Unpublish on every row. Publishing an entry
   that is not ready opens its editor on the missing field instead of asking
   to confirm. Every change goes through a server action that re-checks
   is_admin(); this screen is only the controls. */

const BASE = "/admin/content/program-library";

const HEADS: Record<"film" | "exhibition" | "contact", [string, string]> = {
  film: ["Film", "Duration"],
  exhibition: ["Exhibition", "Panels"],
  contact: ["Contact", "Location"],
};

function publishBox(row: PlAdminRow): string {
  const kind = kindOf(row.collection);
  if (kind === "contact") return "Members will see the contact details.";
  if (kind === "exhibition") {
    return row.source === "link"
      ? "Members will open the exhibition on the provider site."
      : "Members can download the exhibition file.";
  }
  return row.source === "link"
    ? "Members can open the film link."
    : "Members can download the film.";
}

function infoOf(row: PlAdminRow): string {
  const kind = kindOf(row.collection);
  if (kind === "film") return row.durationMinutes ? `${row.durationMinutes} min` : "—";
  if (kind === "exhibition") {
    if (row.source === "link") return "Website";
    return row.panels ? String(row.panels) : "—";
  }
  return row.city ?? "—";
}

export function PlAdminList({
  rows,
  initialCollection,
  saved,
}: {
  rows: PlAdminRow[] | null;
  initialCollection: PlCollection;
  saved: PlSavedKind | null;
}) {
  const router = useRouter();
  const [collection, setCollection] = useState<PlCollection>(initialCollection);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"" | "published" | "draft">("");
  const [confirm, setConfirm] = useState<PlConfirmSpec | null>(null);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<string | null>(saved ? SAVED_MESSAGES[saved] : null);
  const [error, setError] = useState<string | null>(null);
  const closeFlash = useCallback(() => setFlash(null), []);

  /* The toast came in on the URL from the editor; take it back off so a
     reload does not repeat it. */
  useEffect(() => {
    if (saved) window.history.replaceState(null, "", `${BASE}?collection=${initialCollection}`);
  }, [saved, initialCollection]);

  const meta = COLLECTION_META[collection];
  const kind = kindOf(collection);
  const [headName, headInfo] = HEADS[kind];

  const own = useMemo(() => (rows ?? []).filter((r) => r.collection === collection), [rows, collection]);
  const shown = useMemo(() => {
    const words = norm(query).split(/\s+/).filter(Boolean);
    return own.filter((r) => {
      if (status === "published" && !r.isPublished) return false;
      if (status === "draft" && r.isPublished) return false;
      if (words.length === 0) return true;
      const text = norm([r.title, r.category, r.creator, r.city].filter(Boolean).join(" "));
      return words.every((w) => text.includes(w));
    });
  }, [own, query, status]);

  const choose = (c: PlCollection) => {
    setCollection(c);
    setQuery("");
    setStatus("");
    setError(null);
    window.history.replaceState(null, "", `${BASE}?collection=${c}`);
  };

  const runPublish = async (row: PlAdminRow, published: boolean) => {
    setBusy(true);
    setError(null);
    const res = await setPublishedAction({ id: row.id, collection: row.collection, published });
    setBusy(false);
    setConfirm(null);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setFlash(published ? SAVED_MESSAGES.published : SAVED_MESSAGES.unpublished);
    router.refresh();
  };

  const askPublish = (row: PlAdminRow) => {
    if (row.publishIssue) {
      router.push(`${BASE}/${row.id}?publish=1`);
      return;
    }
    setConfirm({
      title: "Publish",
      heading: row.title,
      body: "All approved members will be able to see this entry immediately.",
      box: publishBox(row),
      confirm: "Publish",
      onConfirm: () => runPublish(row, true),
    });
  };

  const askUnpublish = (row: PlAdminRow) =>
    setConfirm({
      title: "Unpublish?",
      body: `Members will no longer see ${row.title}. It will stay in your drafts.`,
      confirm: "Unpublish",
      onConfirm: () => runPublish(row, false),
    });

  const addLabel = `Add ${meta.singular}`;

  return (
    <div className="pl pl-admin">
      <div className="pl-coverbar">
        <div>
          <h1>Program Library</h1>
          <p>Only published entries are visible to approved members.</p>
        </div>
        <Link className="pl-btn" href={`${BASE}/new?collection=${collection}`}>
          <Plus className="pl-icon" aria-hidden="true" />
          {addLabel}
        </Link>
      </div>

      <div className="pl-toolbar">
        <div className="pl-tabs" role="group" aria-label="Program Library">
          {COLLECTIONS.map((c) => {
            const Icon = COLLECTION_ICON[c];
            const current = c === collection;
            return (
              <button
                key={c}
                type="button"
                className={`pl-tab${current ? " is-chosen" : ""}`}
                aria-pressed={current}
                onClick={() => choose(c)}
              >
                <Icon className="pl-icon" aria-hidden="true" />
                {COLLECTION_META[c].name}
              </button>
            );
          })}
        </div>
        <div className="pl-filterrow">
          <form className="pl-search" role="search" onSubmit={(e) => e.preventDefault()}>
            <Search className="pl-icon" aria-hidden="true" />
            <input
              type="search"
              value={query}
              maxLength={120}
              placeholder={`Search ${meta.name.toLowerCase()}`}
              aria-label={`Search ${meta.name.toLowerCase()}`}
              onChange={(e) => setQuery(e.target.value)}
            />
          </form>
          <select
            className="pl-choice"
            value={status}
            aria-label="All statuses"
            onChange={(e) => setStatus(e.target.value as typeof status)}
          >
            <option value="">All statuses</option>
            <option value="published">Published</option>
            <option value="draft">Draft</option>
          </select>
        </div>
      </div>

      {error ? (
        <p className="pl-admin-error" role="alert">
          {error}
        </p>
      ) : null}

      {!rows ? (
        <p className="pl-admin-error" role="alert">
          The library could not load. Please refresh the page.
        </p>
      ) : own.length === 0 ? (
        <div className="pl-empty">
          <Library className="pl-icon" aria-hidden="true" />
          <h3>Nothing here yet</h3>
          <p>{`Add the first one with “${addLabel}”.`}</p>
        </div>
      ) : shown.length === 0 ? (
        <PlNoMatches
          onClear={() => {
            setQuery("");
            setStatus("");
          }}
        />
      ) : (
        <div className="pl-manage" role="table" aria-label={meta.name}>
          <div className="pl-gridrow is-head" role="row">
            <span role="columnheader">{headName}</span>
            <span role="columnheader">{headInfo}</span>
            <span role="columnheader">Status</span>
            <span role="columnheader">Actions</span>
          </div>
          {shown.map((row, index) => {
            const subtitle =
              kind === "contact" ? row.category : [row.category, row.creator].filter(Boolean).join(" · ");
            return (
              <div className="pl-gridrow" role="row" key={row.id}>
                <span role="cell" style={{ minWidth: 0 }}>
                  <Link className="pl-rec" href={`${BASE}/${row.id}`}>
                    <PlThumb
                      collection={row.collection}
                      title={row.title}
                      coverUrl={row.coverUrl}
                      index={index}
                    />
                    <span className="pl-rec-text">
                      <b>{row.title}</b>
                      {subtitle ? <small>{subtitle}</small> : null}
                    </span>
                  </Link>
                </span>
                <span role="cell" className="pl-rowdata">
                  {infoOf(row)}
                </span>
                <span role="cell">
                  <span className={`pl-state${row.isPublished ? "" : " is-draft"}`}>
                    {row.isPublished ? "Published" : "Draft"}
                  </span>
                </span>
                <span role="cell" className="pl-rowactions">
                  <Link
                    className="pl-txt pl-micro"
                    href={`${BASE}/${row.id}`}
                    aria-label={`Edit ${row.title}`}
                  >
                    Edit
                  </Link>
                  {row.isPublished ? (
                    <button
                      type="button"
                      className="pl-txt pl-micro pl-mild"
                      aria-label={`Unpublish · ${row.title}`}
                      onClick={() => askUnpublish(row)}
                      disabled={busy}
                    >
                      Unpublish
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="pl-btn pl-micro"
                      aria-label={`Publish · ${row.title}`}
                      onClick={() => askPublish(row)}
                      disabled={busy}
                    >
                      Publish
                    </button>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      )}

      <PlConfirm spec={confirm} busy={busy} onCancel={() => setConfirm(null)} />
      <PlFlash message={flash} onClose={closeFlash} />
    </div>
  );
}
