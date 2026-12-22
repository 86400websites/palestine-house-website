"use client";

import { useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, Search } from "lucide-react";
import {
  COLLECTION_META,
  COLLECTIONS,
  collectionHref,
  LIBRARY_COPY,
} from "@/lib/program-library/collections";
import { matches } from "@/lib/program-library/search";
import type { PlEntry } from "@/lib/program-library/types";
import { PlDetails } from "./pl-details";
import { PlDirectory } from "./pl-directory";
import { PlNoMatches, PlReadFailed, resultCount, useDetails } from "./pl-states";

/* The Program Library home (PL1-D): the hero with one search across every
   collection, then the five collection cards in the owner's order. Typing a
   search swaps the cards for the matching entries, grouped by collection
   (empty groups left out). Search runs over the published entries this page
   was given — a draft is never in the payload to be found. */

export function PlLibraryHome({ entries }: { entries: PlEntry[] | null }) {
  const [query, setQuery] = useState("");
  const details = useDetails();
  const searching = query.trim().length > 0;

  const groups = useMemo(() => {
    if (!entries || !searching) return [];
    return COLLECTIONS.map((c) => ({
      collection: c,
      items: entries.filter((e) => e.collection === c && matches(e, query)),
    })).filter((g) => g.items.length > 0);
  }, [entries, query, searching]);
  const total = groups.reduce((n, g) => n + g.items.length, 0);

  return (
    <>
      <section className="pl-hero">
        {/* eslint-disable-next-line @next/next/no-img-element -- decorative art layered by CSS */}
        <img
          className="pl-hero-photo"
          src={LIBRARY_COPY.heroImage}
          alt=""
          style={{ objectPosition: LIBRARY_COPY.heroPosition }}
        />
        {/* eslint-disable-next-line @next/next/no-img-element -- decorative art layered by CSS */}
        <img className="pl-hero-art" src="/assets/workspace/misc/branch.png" alt="" />
        <div className="pl-hero-copy">
          <h1>{LIBRARY_COPY.heading}</h1>
          <p>{LIBRARY_COPY.lead}</p>
          <form className="pl-search" role="search" onSubmit={(e) => e.preventDefault()}>
            <Search className="pl-icon" aria-hidden="true" />
            <input
              type="search"
              value={query}
              maxLength={120}
              placeholder={LIBRARY_COPY.searchLabel}
              aria-label={LIBRARY_COPY.searchLabel}
              onChange={(e) => setQuery(e.target.value)}
              disabled={!entries}
            />
          </form>
        </div>
      </section>

      <div className="pl-below">
        {!entries ? (
          <PlReadFailed />
        ) : searching ? (
          <>
            <p className="pl-summary" role="status">
              {resultCount(total)}
              <button type="button" className="pl-txt" onClick={() => setQuery("")}>
                Clear search &amp; filters
              </button>
            </p>
            {groups.length === 0 ? (
              <PlNoMatches onClear={() => setQuery("")} />
            ) : (
              groups.map((g) => (
                <section key={g.collection} className="pl-result-set">
                  <h2>{COLLECTION_META[g.collection].name}</h2>
                  <PlDirectory collection={g.collection} entries={g.items} onOpen={details.show} />
                </section>
              ))
            )}
          </>
        ) : (
          <ul className="pl-cards" role="list">
            {COLLECTIONS.map((c) => {
              const meta = COLLECTION_META[c];
              return (
                <li key={c}>
                  <article className="pl-card">
                    <div className="pl-card-image">
                      <Image
                        src={meta.image}
                        alt=""
                        fill
                        sizes="(max-width: 650px) 30vw, (max-width: 900px) 15vw, 20vw"
                        style={{ objectPosition: meta.imagePosition }}
                      />
                    </div>
                    <div className="pl-card-body">
                      <h2>{meta.name}</h2>
                      <p>{meta.brief}</p>
                      <Link
                        className="pl-btn"
                        href={collectionHref(c)}
                        aria-label={`${LIBRARY_COPY.explore} ${meta.name}`}
                      >
                        {LIBRARY_COPY.explore}
                        <ArrowRight className="pl-icon" aria-hidden="true" />
                      </Link>
                    </div>
                  </article>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <PlDetails entry={details.open} onClose={details.close} />
    </>
  );
}
