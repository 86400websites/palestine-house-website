"use client";

import { useEffect, useRef } from "react";
import { X } from "lucide-react";

/* The prototype's confirm popup (PL1-J/K): Publish, Unpublish, Move to draft
   and Discard. A native modal <dialog>: Escape and the backdrop cancel, focus
   starts on the safe choice (Cancel), and the confirm button cannot be pressed
   twice while the action runs. */

export type PlConfirmSpec = {
  title: string;
  heading?: string;
  body: string;
  box?: string;
  confirm: string;
  onConfirm: () => void | Promise<void>;
};

export function PlConfirm({
  spec,
  busy = false,
  onCancel,
}: {
  spec: PlConfirmSpec | null;
  busy?: boolean;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (spec && !d.open) {
      d.showModal();
      cancelRef.current?.focus();
    }
    if (!spec && d.open) d.close();
  }, [spec]);

  return (
    <dialog
      ref={ref}
      className="pl-dialog is-popup"
      aria-labelledby="pl-confirm-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onCancel();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      {spec ? (
        <>
          <div className="pl-dhead">
            <h2 id="pl-confirm-title">{spec.title}</h2>
            <button
              type="button"
              className="pl-round"
              aria-label="Close"
              title="Close"
              onClick={onCancel}
              disabled={busy}
            >
              <X className="pl-icon" aria-hidden="true" />
            </button>
          </div>
          <div className="pl-dbody">
            {spec.heading ? <h3>{spec.heading}</h3> : null}
            <p>{spec.body}</p>
            {spec.box ? (
              <div className="pl-box">
                <p>{spec.box}</p>
              </div>
            ) : null}
          </div>
          <div className="pl-dfoot">
            <button
              ref={cancelRef}
              type="button"
              className="pl-outline"
              onClick={onCancel}
              disabled={busy}
            >
              Cancel
            </button>
            <button
              type="button"
              className="pl-btn"
              onClick={() => void spec.onConfirm()}
              disabled={busy}
              aria-busy={busy || undefined}
            >
              {spec.confirm}
            </button>
          </div>
        </>
      ) : null}
    </dialog>
  );
}
