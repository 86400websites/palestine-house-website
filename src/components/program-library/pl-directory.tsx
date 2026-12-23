"use client";

import { ChevronRight } from "lucide-react";
import { COLLECTION_META, kindOf, type PlCollection } from "@/lib/program-library/collections";
import type { PlEntry } from "@/lib/program-library/types";
import {
  contactHandle,
  infoFacts,
  PlNetworks,
  PlPhone,
  PlPrimaryAction,
  PlPromoLink,
  subtitleOf,
} from "./pl-entry-parts";
import { PlThumb } from "./pl-thumb";

/* One collection's table (PL1-F/G/H/I), the prototype's directory: the entry
   with its picture and a "View details" pill, an information column, and the
   actions. Below 840px the stylesheet turns each row into a card. */

const HEADS: Record<"film" | "exhibition" | "contact", [string, string, string | null]> = {
  film: ["Film", "Screening", "Actions"],
  exhibition: ["Exhibition", "Display", "Actions"],
  /* Owner, PL1: no "Actions" heading over the contact links. The column keeps
     an accessible name. */
  contact: ["Contact", "Contact details", null],
};

export function PlDirectory({
  collection,
  entries,
  onOpen,
}: {
  collection: PlCollection;
  entries: PlEntry[];
  onOpen: (entry: PlEntry, origin: HTMLElement) => void;
}) {
  const kind = kindOf(collection);
  const [h1, h2, h3] = HEADS[kind];
  const meta = COLLECTION_META[collection];

  return (
    <div className={`pl-directory${kind === "contact" ? " is-contact" : ""}`}>
      <table aria-label={meta.name}>
        <thead>
          <tr>
            <th scope="col">{h1}</th>
            <th scope="col">{h2}</th>
            {h3 ? (
              <th scope="col">{h3}</th>
            ) : (
              <th scope="col" aria-label="Contact links" />
            )}
          </tr>
        </thead>
        <tbody>
          {entries.map((entry, index) => {
            const subtitle = subtitleOf(entry);
            const facts = infoFacts(entry);
            const handle =
              kind === "contact" && !entry.city && !entry.mobile
                ? entry.email ?? contactHandle(entry)
                : null;
            return (
              <tr key={entry.id}>
                <th scope="row">
                  <button
                    type="button"
                    className="pl-item-title"
                    aria-label={`View details for ${entry.title}`}
                    title={`View details for ${entry.title}`}
                    onClick={(e) => onOpen(entry, e.currentTarget)}
                  >
                    <PlThumb
                      collection={entry.collection}
                      title={entry.title}
                      coverUrl={entry.coverUrl}
                      index={index}
                    />
                    <span className="pl-row-title">
                      <strong>{entry.title}</strong>
                      {subtitle ? <small>{subtitle}</small> : null}
                      <span className="pl-detail-link" aria-hidden="true">
                        View details
                        <ChevronRight className="pl-icon" />
                      </span>
                    </span>
                  </button>
                </th>
                <td className="pl-row-info">
                  <div className="pl-row-facts">
                    {facts.map((f) => (
                      <small key={f}>{f}</small>
                    ))}
                    {kind !== "contact" && entry.languages ? (
                      <small>{entry.languages}</small>
                    ) : null}
                    {kind === "contact" && entry.mobile ? <PlPhone mobile={entry.mobile} /> : null}
                    {handle ? (
                      <small>
                        <bdi>{handle}</bdi>
                      </small>
                    ) : null}
                  </div>
                </td>
                <td className="pl-row-actions">
                  <div className="pl-actions">
                    {kind === "contact" ? (
                      <PlNetworks entry={entry} />
                    ) : (
                      <>
                        <PlPromoLink entry={entry} />
                        <PlPrimaryAction entry={entry} />
                      </>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
