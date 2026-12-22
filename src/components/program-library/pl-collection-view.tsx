"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Search } from "lucide-react";
import {
  COLLECTION_META,
  COLLECTIONS,
  collectionHref,
  LIBRARY_COPY,
  type PlCollection,
} from "@/lib/program-library/collections";
import { categoriesOf, matches, norm } from "@/lib/program-library/search";
import type { PlEntry } from "@/lib/program-library/types";
import { COLLECTION_ICON } from "./pl-icons";
import { PlDetails } from "./pl-details";
import { PlDirectory } from "./pl-directory";
import { PlNoMatches, PlNothingYet, PlReadFailed, resultCount, useDetails } from "./pl-states";

/* One collection (PL1-E…I): its heading and brief, the five collection tabs,
   a search and a category filter, the result count, and the table. The tabs
   are links, so each collection has its own address and the browser's Back
   button works; moving to another collection starts with a clean search, as
   in the prototype. Filtering runs over the published entries this page was
   given. */

export function PlCollectionView({
  collection,
  entries,
}: {
  collection: PlCollection;
  entries: PlEntry[] | null;
}) {
  const meta = COLLECTION_META[collection];
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const details = useDetails();

  const own = useMemo(
    () => (entries ?? []).filter((e) => e.collection === collection),
    [entries, collection],
  );
  const categories = useMemo(() => categoriesOf(own), [own]);
  const shown = useMemo(
    () =>
      own.filter(
        (e) =>
          matches(e, query) && (!category || (e.category && norm(e.category) === norm(category))),
      ),
    [own, query, category],
  );
  const filtering = query.trim().length > 0 || category !== "";
  const clear = () => {
    setQuery("");
    setCategory("");
  };

  return (
    <>
      <div className="pl-coverbar">
        <div>
          <h1>{meta.name}</h1>
          <p>{meta.brief}</p>
        </div>
      </div>

      <div className="pl-toolbar">
        <nav aria-label={LIBRARY_COPY.name}>
          <ul className="pl-tabs" role="list">
            {COLLECTIONS.map((c) => {
              const Icon = COLLECTION_ICON[c];
              const current = c === collection;
              return (
                <li key={c}>
                  <Link
                    href={collectionHref(c)}
                    className={`pl-tab${current ? " is-chosen" : ""}`}
                    aria-current={current ? "page" : undefined}
                  >
                    <Icon className="pl-icon" aria-hidden="true" />
                    {COLLECTION_META[c].name}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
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
              disabled={!entries}
            />
          </form>
          <select
            className="pl-choice"
            value={category}
            aria-label={meta.filterAll}
            onChange={(e) => setCategory(e.target.value)}
            disabled={!entries}
          >
            <option value="">{meta.filterAll}</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
      </div>

      {!entries ? (
        <PlReadFailed />
      ) : own.length === 0 ? (
        <PlNothingYet />
      ) : (
        <>
          <p className="pl-summary" role="status">
            {resultCount(shown.length)}
            {filtering ? (
              <button type="button" className="pl-txt" onClick={clear}>
                Clear search &amp; filters
              </button>
            ) : null}
          </p>
          {shown.length === 0 ? (
            <PlNoMatches onClear={clear} />
          ) : (
            <PlDirectory collection={collection} entries={shown} onOpen={details.show} />
          )}
        </>
      )}

      <PlDetails entry={details.open} onClose={details.close} />
    </>
  );
}
