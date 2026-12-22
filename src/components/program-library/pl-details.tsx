"use client";

import { useEffect, useRef } from "react";
import { Eye, X } from "lucide-react";
import { COLLECTION_META, kindOf } from "@/lib/program-library/collections";
import type { PlEntry } from "@/lib/program-library/types";
import { contactTypeOf } from "@/lib/program-library/search";
import { COLLECTION_ICON } from "./pl-icons";
import { PlNetworks, PlPhone, PlPrimaryAction, PlPromoLink } from "./pl-entry-parts";
import { PlThumb } from "./pl-thumb";

/* "View details" (PL1-E), the prototype's side sheet: a native modal
   <dialog>, so Escape closes it, focus stays inside while it is open, and the
   page behind is inert. A click on the backdrop closes it too, and focus goes
   back to the row that opened it. Only fields the entry actually has are
   shown. */

type Fact = [string, string | null | undefined];

function factsOf(entry: PlEntry): Fact[] {
  const kind = kindOf(entry.collection);
  if (kind === "contact") {
    return [
      ["Type", contactTypeOf(entry)],
      ["Category", entry.category],
      ["City or region", entry.city],
      ["Languages", entry.languages],
      ["Contact email", entry.email],
      ["Mobile number", entry.mobile],
    ];
  }
  if (kind === "exhibition") {
    return [
      ["Curator or source", entry.creator],
      ["Theme", entry.category],
      ["Number of panels", entry.source === "upload" && entry.panels ? String(entry.panels) : null],
      ["Space needed", entry.source === "upload" ? entry.spaceNeeded : null],
      ["Languages", entry.languages],
    ];
  }
  return [
    ["Director", entry.creator],
    ["Genre", entry.category],
    ["Duration", entry.durationMinutes ? `${entry.durationMinutes} min` : null],
    ["Languages & subtitles", entry.languages],
  ];
}

export function PlDetails({
  entry,
  onClose,
}: {
  entry: PlEntry | null;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (entry && !dialog.open) dialog.showModal();
    if (!entry && dialog.open) dialog.close();
  }, [entry]);

  const meta = entry ? COLLECTION_META[entry.collection] : null;
  const Icon = entry ? COLLECTION_ICON[entry.collection] : null;
  const kind = entry ? kindOf(entry.collection) : null;
  const facts = entry ? factsOf(entry).filter(([, v]) => Boolean(v)) : [];
  const notesHeading =
    kind === "exhibition" ? "Display notes" : kind === "film" ? "Screening notes" : null;

  return (
    <dialog
      ref={ref}
      className="pl-dialog is-sheet"
      aria-labelledby="pl-details-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) e.currentTarget.close();
      }}
    >
      {entry && meta && Icon ? (
        <>
          <div className="pl-dhead">
            <h2>{meta.name}</h2>
            <button
              type="button"
              className="pl-round"
              aria-label="Close"
              title="Close"
              onClick={() => ref.current?.close()}
            >
              <X className="pl-icon" aria-hidden="true" />
            </button>
          </div>
          <div className="pl-dbody">
            <PlThumb
              collection={entry.collection}
              title={entry.title}
              coverUrl={entry.coverUrl}
              className="pl-dphoto"
              eager
            />
            <p className="pl-label">
              <Icon className="pl-icon" aria-hidden="true" />
              {meta.name}
            </p>
            <h2 id="pl-details-title">{entry.title}</h2>
            {entry.description ? <p className="pl-lead">{entry.description}</p> : null}
            {facts.length > 0 ? (
              <dl className="pl-info">
                {facts.map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            {notesHeading && entry.notes ? (
              <div className="pl-box">
                <h4>{notesHeading}</h4>
                <p>{entry.notes}</p>
              </div>
            ) : null}
            {entry.promoUrl ? (
              <div className="pl-attachment">
                <p>Adapt the announcement for your event.</p>
                <PlPromoLink entry={entry} />
              </div>
            ) : null}
            {kind === "exhibition" && entry.fileExt === "zip" && entry.source === "upload" ? (
              <div className="pl-block">
                <h3>Inside the package</h3>
                <p>Print files, display instructions and credits.</p>
              </div>
            ) : null}
          </div>
          <div className="pl-dfoot">
            {kind === "contact" ? (
              <>
                {entry.mobile ? <PlPhone mobile={entry.mobile} /> : null}
                <PlNetworks entry={entry} />
              </>
            ) : (
              <>
                {entry.previewUrl ? (
                  <a
                    className="pl-outline"
                    href={entry.previewUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Preview PDF in a new tab"
                  >
                    <Eye className="pl-icon" aria-hidden="true" />
                    Preview PDF
                  </a>
                ) : null}
                <PlPrimaryAction entry={entry} />
              </>
            )}
          </div>
        </>
      ) : null}
    </dialog>
  );
}
