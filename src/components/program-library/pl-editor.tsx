"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  FileText,
  Film,
  Globe2,
  Images,
  LoaderCircle,
  X,
} from "lucide-react";
import { COLLECTION_META, kindOf, type PlCollection } from "@/lib/program-library/collections";
import {
  extensionOf,
  fileProblem,
  formatBytes,
  ROLE_RULES,
  rolesFor,
  type PlFileRole,
} from "@/lib/program-library/files";
import {
  beginUploadAction,
  cancelUploadAction,
  finishUploadAction,
  remainingUploadsAction,
  renewUploadTokenAction,
  saveEntryAction,
} from "@/lib/program-library/admin-actions";
import { tusUpload, UploadAbortedError, UploadHttpError } from "@/lib/program-library/tus-upload";
import {
  EMPTY_VALUES,
  type PlAdminEntry,
  type PlCategory,
  type PlFieldKey,
  type PlFormValues,
} from "@/lib/program-library/types";
import { formatIssue, LIMITS, publishIssue, type PlIssue } from "@/lib/program-library/validation";
import { norm } from "@/lib/program-library/search";
import { COLLECTION_ICON, FacebookIcon, InstagramIcon, YoutubeIcon } from "./pl-icons";
import { PlConfirm, type PlConfirmSpec } from "./pl-confirm";
import type { PlSavedKind } from "@/lib/program-library/saved";

/* The full-page Program Library editor (PL1-K), the prototype's two-panel
   form: details on the left (with "More details" for the optional fields),
   access and files on the right, and a sticky action bar. Below 850px the two
   panels become tabs with a Next button.

   Form safety, as the brief asks:
     - inline validation with the approved messages (validation.ts), the
       server re-running the same rules and the database CHECKs under both;
     - an error moves to the panel that holds the field, opens More details
       if the field is there, marks it and focuses it;
     - every action is disabled while one runs, so nothing submits twice;
     - leaving with unsaved changes asks first (and the browser warns on
       reload or tab close);
     - saving a published entry as a draft asks first.

   Files go straight from this browser to private Storage (tus-upload.ts),
   never through a function body, so a film of any size the storage plan
   allows can be uploaded with progress, and an interrupted upload resumes.
   A replacement is registered only after it arrived and checked out; the old
   file is deleted only then (admin-actions.ts). */

const BASE = "/admin/content/program-library";
const GENERIC_ERROR = "Something went wrong. Please try again.";
const UPLOAD_FAILED = "The upload did not finish. Please choose the file again.";
const CHECK_FAILED = "We could not check that file. Your details are still here. Please try again.";
const NEW_CATEGORY = "__new__";

type Panel = "details" | "access";
/* What one file is doing. "verifying" is the server's check, after every byte
   has arrived: only its yes makes the upload count, so nothing reads 100%
   before it. */
type Upload =
  | { phase: "preparing" | "retrying" | "verifying" }
  | { phase: "uploading"; progress: number };

/* How long the editor waits for the two actions around an upload. Longer than
   the server may run them (maxDuration 60), so it only matters when the answer
   itself is lost. */
const ACTION_WAIT_MS = 75_000;

function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("no answer in time")), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

function uploadText(role: PlFileRole, upload: Upload): string {
  if (upload.phase === "preparing") return "Preparing upload…";
  if (upload.phase === "retrying") return "Connection interrupted. Trying again…";
  if (upload.phase === "verifying") return role === "cover" ? "Verifying image…" : "Verifying file…";
  return "Uploading…";
}

/* 99 at most: 100 would say done, and the server has not said so yet. */
function uploadPercent(upload: { progress: number }): number {
  return Math.min(99, Math.floor(upload.progress * 100));
}

/* The order files go up in: the small ones first and the film or exhibition
   (often gigabytes) last, so a problem with a small file shows before the
   long upload rather than after it. */
const UPLOAD_ORDER: PlFileRole[] = ["cover", "promo", "film", "exhibition"];

/* An upload checked and staged by an attempt that did not save, with the very
   File it came from. */
type StagedUpload = { file: File; uploadId: string };
type StagedStore = Partial<Record<PlFileRole, StagedUpload>>;

/* Cancel staged uploads (all of them, or the given roles) and forget them.
   Fire and forget: a reservation this misses (a closed tab) is released by
   the 24-hour claim. */
function releaseStaged(store: StagedStore, roles?: PlFileRole[]) {
  for (const role of roles ?? (Object.keys(store) as PlFileRole[])) {
    const staged = store[role];
    if (!staged) continue;
    delete store[role];
    void cancelUploadAction({ uploadId: staged.uploadId }).catch(() => undefined);
  }
}

const LABELS: Record<"contact" | "exhibition" | "film", Partial<Record<PlFieldKey, string>>> = {
  contact: {
    title: "Contact name",
    category: "Category",
    city: "City or region",
    languages: "Languages",
    email: "Contact email",
    mobile: "Mobile number",
  },
  exhibition: {
    title: "Exhibition title",
    creator: "Curator or source",
    externalUrl: "Exhibition link",
    category: "Theme",
    panels: "Number of panels",
    spaceNeeded: "Space needed",
    languages: "Languages",
    notes: "Display notes",
  },
  film: {
    title: "Film title",
    category: "Genre",
    creator: "Director",
    durationMinutes: "Length in minutes",
    languages: "Languages & subtitles",
    externalUrl: "Film link",
    notes: "Screening notes",
  },
};

/* Where each field lives, so an error can bring it into view. */
const EXTRA_FIELDS: PlFieldKey[] = ["description", "notes", "panels", "spaceNeeded"];
const ACCESS_FIELDS = new Set<string>([
  "email",
  "mobile",
  "instagramUrl",
  "facebookUrl",
  "youtubeUrl",
  "websiteUrl",
  "externalUrl",
  "film",
  "exhibition",
  "promo",
]);

const NETWORK_FIELDS = [
  { key: "instagramUrl", name: "Instagram", Icon: InstagramIcon },
  { key: "facebookUrl", name: "Facebook", Icon: FacebookIcon },
  { key: "youtubeUrl", name: "YouTube", Icon: YoutubeIcon },
  {
    key: "websiteUrl",
    name: "Website",
    Icon: ({ className }: { className?: string }) => <Globe2 className={className} aria-hidden="true" />,
  },
] as const;

function fieldId(key: string) {
  return `pl-f-${key}`;
}

export function PlEditor({
  collection,
  entry,
  categories,
  checkPublish = false,
}: {
  collection: PlCollection;
  entry: PlAdminEntry | null;
  categories: PlCategory[];
  checkPublish?: boolean;
}) {
  const router = useRouter();
  const meta = COLLECTION_META[collection];
  const kind = kindOf(collection);
  const labels = LABELS[kind];
  const Icon = COLLECTION_ICON[collection];
  const live = Boolean(entry?.isPublished);

  /* The id the editor writes to. Set as soon as a new entry is first saved,
     so a retry after a failed upload updates it instead of creating another. */
  const [entryId, setEntryId] = useState<string | null>(entry?.id ?? null);
  const [values, setValues] = useState<PlFormValues>(() => {
    const v = entry?.values ?? EMPTY_VALUES;
    return { ...EMPTY_VALUES, ...v };
  });
  const [categoryChoice, setCategoryChoice] = useState<string>(entry?.values.category ?? "");
  const [customCategory, setCustomCategory] = useState("");
  const [pending, setPending] = useState<Partial<Record<PlFileRole, File>>>({});
  const [removed, setRemoved] = useState<Set<PlFileRole>>(new Set());
  const [uploads, setUploads] = useState<Partial<Record<PlFileRole, Upload | null>>>({});
  const [panel, setPanel] = useState<Panel>("details");
  const [extra, setExtra] = useState(false);
  const [error, setError] = useState<{ field: string | null; message: string } | null>(null);
  const [focusTarget, setFocusTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [confirm, setConfirm] = useState<PlConfirmSpec | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  /* Uploads checked and staged by an attempt that did not save (a refused
     publish, a dropped connection), per role: a retry with the same file
     reuses them instead of sending the bytes again. Cancelled when that file
     is changed or removed, or the editor closes without saving. */
  const stagedRef = useRef<StagedStore>({});
  /* False once the editor has gone: nothing new is started after that. */
  const aliveRef = useRef(true);
  const detailsTitleRef = useRef<HTMLHeadingElement>(null);
  const accessTitleRef = useRef<HTMLHeadingElement>(null);

  const existingFiles = useMemo(() => {
    const map: Partial<Record<PlFileRole, { name: string; size: number }>> = {};
    for (const f of entry?.files ?? []) map[f.role] = { name: f.name, size: f.size };
    return map;
  }, [entry]);

  /* The category list: every category this collection already has (the
     presets and any added since), de-duplicated case-insensitively. */
  const categoryList = useMemo(() => {
    const seen = new Map<string, string>();
    for (const c of categories) {
      if (c.collection === collection && !seen.has(norm(c.name))) seen.set(norm(c.name), c.name);
    }
    if (entry?.values.category && !seen.has(norm(entry.values.category))) {
      seen.set(norm(entry.values.category), entry.values.category);
    }
    return [...seen.values()];
  }, [categories, collection, entry]);

  /* Unsaved changes: warn on reload or tab close. */
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  /* If the editor goes away: stop any upload in flight, start nothing new,
     and cancel what was staged but never saved. */
  useEffect(() => {
    const staged = stagedRef.current;
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      abortRef.current?.abort();
      releaseStaged(staged);
    };
  }, []);

  /* Lock the page behind the full-page editor. */
  useEffect(() => {
    const html = document.documentElement;
    const prev = html.style.overflow;
    html.style.overflow = "hidden";
    return () => {
      html.style.overflow = prev;
    };
  }, []);

  /* After an error has moved the right panel into view, focus the field. */
  useEffect(() => {
    if (!focusTarget) return;
    const el = document.getElementById(fieldId(focusTarget));
    if (el) {
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: "nearest" });
    }
    setFocusTarget(null);
  }, [focusTarget, panel, extra]);

  const effectiveCategory = (): string => {
    if (categoryChoice !== NEW_CATEGORY) return categoryChoice;
    const typed = customCategory.trim().replace(/\s+/g, " ");
    return categoryList.find((c) => norm(c) === norm(typed)) ?? typed;
  };

  const currentValues = (): PlFormValues => ({ ...values, category: effectiveCategory() });

  const primaryRole: PlFileRole | null =
    kind === "film" ? "film" : kind === "exhibition" ? "exhibition" : null;

  const hasFile = (role: PlFileRole) =>
    Boolean(pending[role]) || (Boolean(existingFiles[role]) && !removed.has(role));

  const showError = useCallback((issue: { field?: string | null; message: string }) => {
    let field = issue.field ?? null;
    if (field === "category" && categoryChoice === NEW_CATEGORY) field = "customCategory";
    setError({ field, message: issue.message });
    if (field) {
      const inAccess = ACCESS_FIELDS.has(field);
      setPanel(inAccess ? "access" : "details");
      if (!inAccess) {
        const isExtra =
          EXTRA_FIELDS.includes(field as PlFieldKey) || (kind === "contact" && field === "languages");
        setExtra(isExtra);
      }
      setFocusTarget(field);
    }
  }, [categoryChoice, kind]);

  /* Arriving from "Publish" on the list for an entry that is not ready:
     show what is missing straight away, as the prototype does. */
  const checkedOnce = useRef(false);
  useEffect(() => {
    if (!checkPublish || checkedOnce.current) return;
    checkedOnce.current = true;
    const issue = publishIssue(
      collection,
      { ...values },
      primaryRole && values.source === "upload" ? hasFile(primaryRole) : undefined,
    );
    if (issue) showError(issue);
    // Run once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const change = (patch: Partial<PlFormValues>) => {
    setValues((v) => ({ ...v, ...patch }));
    setDirty(true);
    setError(null);
  };

  const invalid = (key: string) => (error?.field === key ? "is-invalid" : undefined);

  const leave = (kindSaved?: PlSavedKind) => {
    setDirty(false);
    const q = kindSaved ? `&saved=${kindSaved}` : "";
    router.push(`${BASE}?collection=${collection}${q}`);
  };

  const close = () => {
    if (busy) return;
    if (!dirty) {
      leave();
      return;
    }
    setConfirm({
      title: "Discard unsaved changes?",
      body: "Your last saved version will stay as it was.",
      confirm: "Discard",
      onConfirm: () => {
        setConfirm(null);
        leave();
      },
    });
  };

  /* One file, browser → Storage → checked and STAGED. Returns its upload id,
     or null once it has shown why and released its own reservation. Nothing
     is registered here: persist() saves every staged upload, the removals,
     the fields and draft/published in ONE transaction (PL1 review round 2,
     finding 2), so a failure part-way leaves the entry exactly as it was. */
  const uploadOne = async (id: string, role: PlFileRole, file: File): Promise<string | null> => {
    const show = (upload: Upload | null) => setUploads((u) => ({ ...u, [role]: upload }));
    show({ phase: "preparing" });
    const begun = beginUploadAction({
      entryId: id,
      role,
      fileName: file.name,
      ext: extensionOf(file.name),
      size: file.size,
    });
    let ticket: Awaited<typeof begun>;
    try {
      ticket = await within(begun, ACTION_WAIT_MS);
    } catch (err) {
      show(null);
      /* If the reservation is made after all, release it. */
      void begun
        .then((t) => (t.ok ? cancelUploadAction({ uploadId: t.uploadId }) : undefined))
        .catch(() => undefined);
      throw err;
    }
    if (!ticket.ok) {
      show(null);
      showError({ field: role, message: ticket.message });
      return null;
    }
    if (!aliveRef.current) {
      void cancelUploadAction({ uploadId: ticket.uploadId }).catch(() => undefined);
      return null;
    }
    const { uploadId, objectName } = ticket;
    /* Not awaited: server actions run one at a time, so behind one that never
       answers this would hold the editor. Releasing twice is harmless. */
    const release = () => void cancelUploadAction({ uploadId }).catch(() => undefined);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      await tusUpload({
        file,
        ticket,
        signal: controller.signal,
        renewToken: async () =>
          (await renewUploadTokenAction({ uploadId }))?.token ?? null,
        onProgress: (sent, total) =>
          show({ phase: "uploading", progress: total ? sent / total : 0 }),
        onRetry: () => show({ phase: "retrying" }),
      });
      if (!aliveRef.current) throw new UploadAbortedError();
      show({ phase: "verifying" });
      const done = await within(finishUploadAction({ uploadId, objectName }), ACTION_WAIT_MS).catch(
        () => ({ ok: false as const, message: CHECK_FAILED }),
      );
      if (!done.ok) {
        release();
        showError({ field: role, message: done.message ?? UPLOAD_FAILED });
        return null;
      }
      return uploadId;
    } catch (err) {
      release();
      if (err instanceof UploadAbortedError) return null;
      const tooLarge = err instanceof UploadHttpError && err.status === 413;
      showError({
        field: role,
        message: tooLarge
          ? "This file is larger than the storage limit allows. Raise the limit in Supabase Storage settings, or choose a smaller file."
          : UPLOAD_FAILED,
      });
      return null;
    } finally {
      abortRef.current = null;
      show(null);
    }
  };

  const persist = async (status: "draft" | "published") => {
    if (busy) return;
    const v = currentValues();
    const issue: PlIssue | null =
      status === "published"
        ? publishIssue(
            collection,
            v,
            primaryRole && v.source === "upload" ? hasFile(primaryRole) : undefined,
          )
        : formatIssue(collection, v);
    if (issue) {
      showError(issue);
      return;
    }

    setBusy(true);
    setError(null);
    const savedKind: PlSavedKind =
      status === "published" ? (live ? "changes" : "published") : "draft";
    /* The uploads this attempt's save carries, for the lost-answer check. */
    let carried: { role: PlFileRole; uploadId: string }[] = [];
    /* The save registered them: they are files now, no longer staged. */
    const registered = () => {
      for (const c of carried) {
        if (stagedRef.current[c.role]?.uploadId === c.uploadId) delete stagedRef.current[c.role];
      }
    };
    try {
      let id = entryId;
      const allowed = rolesFor(collection);
      const roles = UPLOAD_ORDER.filter((r) => {
        if (!allowed.includes(r) || !pending[r]) return false;
        /* A film/exhibition file only matters when the source is an upload. */
        return r === "cover" || r === "promo" || v.source === "upload";
      });

      if (!id) {
        const created = await saveEntryAction({
          id: null,
          collection,
          values: v,
          status: "draft",
          remove: [],
          uploads: [],
        });
        if (!created.ok || !created.id) {
          showError({ field: created.field ?? null, message: created.message ?? GENERIC_ERROR });
          return;
        }
        id = created.id;
        /* The id lives in state, so a retry after a failed upload updates
           this same draft instead of adding another. The address is NOT
           moved to /{id} here: the save's revalidation refetches the current
           route, and a changed address turned that refetch into a navigation
           to the [id] page in the middle of the save, which then never
           reached the upload (seen on the Preview by journey J11). */
        setEntryId(id);
        if (status === "draft" && roles.length === 0) {
          leave("draft");
          return;
        }
      }

      /* Staged uploads this save will not carry (the source moved to a link,
         say) are cancelled, so nothing is left behind. */
      releaseStaged(
        stagedRef.current,
        (Object.keys(stagedRef.current) as PlFileRole[]).filter((r) => !roles.includes(r)),
      );

      /* Every new file first, checked and staged, the large one last. One
         staged by an earlier attempt from this very file is used again. A
         failure leaves the entry exactly as it was, and what is staged stays
         staged for the retry. */
      for (const role of roles) {
        const file = pending[role] as File;
        if (stagedRef.current[role]?.file === file) continue;
        releaseStaged(stagedRef.current, [role]);
        if (!aliveRef.current) return;
        const uploadId = await uploadOne(id, role, file);
        if (!uploadId) return;
        stagedRef.current[role] = { file, uploadId };
      }
      if (!aliveRef.current) return;

      /* ONE transaction registers the staged uploads, the removals, the
         fields and draft/published. A live entry stays exactly as members
         see it until this commits, even when it is being moved to draft. */
      carried = roles.map((role) => ({
        role,
        uploadId: (stagedRef.current[role] as StagedUpload).uploadId,
      }));
      const removeRoles = [...removed].filter((r) => !roles.includes(r));
      const saved = await saveEntryAction({
        id,
        collection,
        values: v,
        status,
        remove: removeRoles,
        uploads: carried.map((c) => c.uploadId),
      });
      if (!saved.ok) {
        /* An upload the save refused is no good for a retry either: those
           files start again. Any other refusal keeps them for the retry. */
        if (saved.reason === "upload") releaseStaged(stagedRef.current);
        showError({ field: saved.field ?? null, message: saved.message ?? GENERIC_ERROR });
        return;
      }
      registered();
      leave(savedKind);
    } catch {
      /* A dropped connection, or a server action that threw. If the save
         carried uploads, ask whether they are still staged: the save
         registers all of them or none, so none left means it went through. */
      if (carried.length > 0) {
        const check = await remainingUploadsAction({
          uploadIds: carried.map((c) => c.uploadId),
        }).catch(() => null);
        if (check?.ok && check.remaining.length === 0) {
          registered();
          leave(savedKind);
          return;
        }
        if (check?.ok) {
          /* Forget any that are gone; keep the rest for the retry. */
          const left = new Set(check.remaining);
          for (const c of carried) {
            if (!left.has(c.uploadId) && stagedRef.current[c.role]?.uploadId === c.uploadId) {
              delete stagedRef.current[c.role];
            }
          }
        }
      }
      showError({ field: null, message: GENERIC_ERROR });
    } finally {
      setBusy(false);
    }
  };

  /* Moving a live entry to draft is ONE save, like any other: members keep
     seeing the published version until it commits (new files included), and
     never a half-changed one. To take an entry down at once, Unpublish on the
     list does only that. */
  const saveDraft = () => {
    if (live) {
      setConfirm({
        title: "Unpublish?",
        body: "Saving this as a draft will remove it from the member library. You can publish it again.",
        confirm: "Move to draft",
        onConfirm: () => {
          setConfirm(null);
          void persist("draft");
        },
      });
      return;
    }
    void persist("draft");
  };

  const pickFile = (role: PlFileRole, file: File | undefined) => {
    if (!file) return;
    const problem = fileProblem(role, file);
    if (problem) {
      showError({ field: role, message: problem });
      return;
    }
    /* A different file: whatever was staged for this role is not it. */
    releaseStaged(stagedRef.current, [role]);
    setPending((p) => ({ ...p, [role]: file }));
    setRemoved((r) => {
      const next = new Set(r);
      next.delete(role);
      return next;
    });
    setDirty(true);
    setError(null);
  };

  const dropFile = (role: PlFileRole) => {
    releaseStaged(stagedRef.current, [role]);
    setPending((p) => {
      const next = { ...p };
      delete next[role];
      return next;
    });
    if (existingFiles[role]) setRemoved((r) => new Set(r).add(role));
    setDirty(true);
    setError(null);
  };

  const switchPanel = (next: Panel, focus = false) => {
    setPanel(next);
    if (focus) {
      requestAnimationFrame(() =>
        (next === "details" ? detailsTitleRef : accessTitleRef).current?.focus({ preventScroll: true }),
      );
    }
  };

  /* ------------------------------------------------------------ pieces */

  const text = (
    key: PlFieldKey,
    opts: { wide?: boolean; optional?: boolean; placeholder?: string; type?: string; max?: number } = {},
  ) => {
    const label = key === "description" ? "Short description" : (labels[key] ?? key);
    const isArea = key === "description" || key === "notes";
    const type = opts.type ?? "text";
    const common = {
      id: fieldId(key),
      name: key,
      value: values[key] as string,
      placeholder: opts.placeholder,
      "aria-required": opts.optional ? undefined : true,
      "aria-invalid": error?.field === key ? true : undefined,
      "aria-describedby": error?.field === key ? "pl-editor-err" : undefined,
      className: invalid(key),
      disabled: busy,
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
        change({ [key]: e.target.value } as Partial<PlFormValues>),
    };
    return (
      <label className={`pl-field${opts.wide ? " is-full" : ""}`} key={key}>
        <span>
          {label}
          {opts.optional ? <small> (optional)</small> : null}
        </span>
        {isArea ? (
          <textarea {...common} rows={3} maxLength={LIMITS.textarea} />
        ) : (
          <input
            {...common}
            type={type}
            maxLength={opts.max ?? (type === "url" ? LIMITS.url : LIMITS.text)}
            inputMode={type === "number" ? "numeric" : undefined}
            min={type === "number" ? 1 : undefined}
            max={type === "number" ? 9999 : undefined}
            step={type === "number" ? 1 : undefined}
            dir={type === "url" || type === "email" || type === "tel" ? "ltr" : undefined}
          />
        )}
      </label>
    );
  };

  const categoryControl = (
    <>
      <label className="pl-field">
        <span>{meta.categoryLabel}</span>
        <select
          id={fieldId("category")}
          value={categoryChoice}
          aria-required="true"
          aria-invalid={error?.field === "category" ? true : undefined}
          className={invalid("category")}
          disabled={busy}
          onChange={(e) => {
            setCategoryChoice(e.target.value);
            setDirty(true);
            setError(null);
            if (e.target.value === NEW_CATEGORY) setFocusTarget("customCategory");
          }}
        >
          <option value="">Choose…</option>
          {categoryList.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
          <option value={NEW_CATEGORY}>+ Add a category</option>
        </select>
      </label>
      {categoryChoice === NEW_CATEGORY ? (
        <label className="pl-field is-full">
          <span>New category</span>
          <input
            id={fieldId("customCategory")}
            value={customCategory}
            maxLength={LIMITS.category}
            placeholder="Enter a category name"
            aria-required="true"
            aria-invalid={error?.field === "customCategory" ? true : undefined}
            className={invalid("customCategory")}
            disabled={busy}
            onChange={(e) => {
              setCustomCategory(e.target.value);
              setDirty(true);
              setError(null);
            }}
          />
        </label>
      ) : null}
    </>
  );

  const fileRow = (role: PlFileRole, help?: string) => {
    const rule = ROLE_RULES[role];
    const chosen = pending[role];
    const current = !removed.has(role) ? existingFiles[role] : undefined;
    const upload = uploads[role];
    const RowIcon = role === "cover" ? Images : role === "film" ? Film : FileText;
    let state: string = rule.hint;
    if (chosen) state = `${chosen.name} · ${formatBytes(chosen.size)}`;
    else if (current) state = role === "cover" ? "Current photo" : role === "promo" ? "Current guide" : current.name;
    const has = Boolean(chosen || current);
    return (
      <div
        className={`pl-file${role === "film" ? " is-primary" : ""}${error?.field === role ? " is-invalid" : ""}`}
        key={role}
      >
        <RowIcon className="pl-icon" aria-hidden="true" />
        <span>
          {rule.label}
          <small>{state}</small>
          {upload && upload.phase !== "uploading" ? (
            <small>
              <LoaderCircle className="pl-spin" aria-hidden="true" />
              {uploadText(role, upload)}
            </small>
          ) : null}
          {upload?.phase === "uploading" ? (
            <>
              <small>{`Uploading… ${uploadPercent(upload)}%`}</small>
              <span
                className="pl-progress"
                role="progressbar"
                aria-label={rule.label}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={uploadPercent(upload)}
              >
                <span style={{ width: `${uploadPercent(upload)}%` }} />
              </span>
            </>
          ) : null}
        </span>
        <label className="pl-pick">
          {has ? "Replace" : "Choose"}
          <input
            id={fieldId(role)}
            type="file"
            accept={rule.accept}
            aria-label={rule.label}
            aria-describedby={help}
            disabled={busy}
            onChange={(e) => {
              pickFile(role, e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
        {has ? (
          <button
            type="button"
            className="pl-round"
            aria-label={`Remove ${rule.label}`}
            title={`Remove ${rule.label}`}
            onClick={() => dropFile(role)}
            disabled={busy}
          >
            <X className="pl-icon" aria-hidden="true" />
          </button>
        ) : null}
      </div>
    );
  };

  const leftTitle = kind === "contact" ? "Profile" : kind === "exhibition" ? "Exhibition details" : "Film details";
  const rightTitle = kind === "contact" ? "Contact details" : "Access & files";
  const upload = values.source === "upload";

  /* One line by the buttons, seen and announced: which step the save is at.
     The file's own row has the percentage, but on a phone that row can be in
     the other panel. */
  const activeRole = UPLOAD_ORDER.find((r) => uploads[r]);
  const activeUpload = activeRole ? uploads[activeRole] : null;
  const progressText = !busy
    ? ""
    : activeRole && activeUpload
      ? uploadText(activeRole, activeUpload)
      : "Saving…";

  const sourceChoice = (legend: string, uploadLabel: string, linkLabel: string) => (
    <fieldset className="pl-source" disabled={busy}>
      <legend>{legend}</legend>
      <label>
        <input
          type="radio"
          name="source"
          value="upload"
          checked={upload}
          onChange={() => change({ source: "upload" })}
        />
        {uploadLabel}
      </label>
      <label>
        <input
          type="radio"
          name="source"
          value="link"
          checked={!upload}
          onChange={() => change({ source: "link" })}
        />
        {linkLabel}
      </label>
    </fieldset>
  );

  return (
    <div className="pl">
      <div className="pl-editor-page" role="region" aria-labelledby="pl-editor-title">
        <div className="pl-dhead">
          <h1 id="pl-editor-title">
            <span className="pl-editor-mark" aria-hidden="true">
              <Icon className="pl-icon" />
            </span>
            {`${entry ? "Edit" : "Add"} ${meta.singular}`}
          </h1>
          <button
            type="button"
            className="pl-round"
            aria-label="Close"
            title="Close"
            onClick={close}
            disabled={busy}
          >
            <X className="pl-icon" aria-hidden="true" />
          </button>
        </div>

        <div className="pl-dbody">
          <form
            id="pl-editor-form"
            className="pl-editor"
            data-panel={panel}
            noValidate
            autoComplete="off"
            onSubmit={(e) => {
              e.preventDefault();
              void persist("published");
            }}
          >
            <div className="pl-editor-switch" role="group" aria-label="Form sections">
              <button
                type="button"
                className={`pl-tab${panel === "details" ? " is-chosen" : ""}`}
                aria-pressed={panel === "details"}
                aria-controls="pl-panel-details"
                onClick={() => switchPanel("details")}
              >
                {leftTitle}
              </button>
              <button
                type="button"
                className={`pl-tab${panel === "access" ? " is-chosen" : ""}`}
                aria-pressed={panel === "access"}
                aria-controls="pl-panel-access"
                onClick={() => switchPanel("access")}
              >
                {rightTitle}
              </button>
            </div>

            <section className="pl-editor-panel pl-panel-details" id="pl-panel-details" aria-labelledby="pl-details-h">
              <div className="pl-panel-title">
                <h2 id="pl-details-h" tabIndex={-1} ref={detailsTitleRef}>
                  {extra ? "Optional details" : leftTitle}
                </h2>
                <button
                  type="button"
                  className="pl-txt"
                  aria-expanded={extra}
                  aria-controls="pl-extra"
                  onClick={() => setExtra((x) => !x)}
                >
                  {extra ? (
                    <>
                      <ChevronLeft className="pl-icon" aria-hidden="true" />
                      Back to details
                    </>
                  ) : (
                    <>
                      More details
                      <ChevronRight className="pl-icon" aria-hidden="true" />
                    </>
                  )}
                </button>
              </div>

              <div hidden={extra}>
                <div className="pl-fields">
                  {text("title", { wide: true, max: LIMITS.title })}
                  {categoryControl}
                  {kind === "contact" ? text("city", { optional: true }) : text("creator")}
                  {kind === "film" ? text("durationMinutes", { optional: true, type: "number", max: 4 }) : null}
                  {kind === "film" ? text("languages", { optional: true }) : null}
                </div>
                {kind === "exhibition" ? (
                  <div className="pl-fields">{text("languages", { wide: true, optional: true })}</div>
                ) : null}
                {fileRow("cover")}
              </div>

              <div id="pl-extra" hidden={!extra}>
                <div className="pl-fields">
                  {text("description", { wide: true, optional: true })}
                  {kind === "contact"
                    ? text("languages", { wide: true, optional: true })
                    : text("notes", { wide: true, optional: true })}
                </div>
                {kind === "exhibition" && upload ? (
                  <div className="pl-fields">
                    {text("panels", { optional: true, type: "number", max: 4 })}
                    {text("spaceNeeded", { optional: true, placeholder: "e.g. 8 m of wall" })}
                  </div>
                ) : null}
              </div>
            </section>

            <section className="pl-editor-panel pl-panel-access" id="pl-panel-access" aria-labelledby="pl-access-h">
              <div className="pl-panel-title">
                <h2 id="pl-access-h" tabIndex={-1} ref={accessTitleRef}>
                  {rightTitle}
                </h2>
              </div>

              {kind === "contact" ? (
                <>
                  <p className="pl-form-note">Add at least one way to get in touch.</p>
                  <div className="pl-fields pl-channels">
                    {text("email", { optional: true, type: "email" })}
                    {text("mobile", { optional: true, type: "tel", placeholder: "+44 7700 900123" })}
                    {NETWORK_FIELDS.map((n) => (
                      <label className="pl-field" key={n.key}>
                        <span>
                          <n.Icon className="pl-icon" />
                          {n.name}
                          <small> (optional)</small>
                        </span>
                        <input
                          id={fieldId(n.key)}
                          type="url"
                          dir="ltr"
                          placeholder="https://"
                          maxLength={LIMITS.url}
                          value={values[n.key]}
                          aria-invalid={error?.field === n.key ? true : undefined}
                          aria-describedby={error?.field === n.key ? "pl-editor-err" : undefined}
                          className={invalid(n.key)}
                          disabled={busy}
                          onChange={(e) => change({ [n.key]: e.target.value } as Partial<PlFormValues>)}
                        />
                      </label>
                    ))}
                  </div>
                </>
              ) : null}

              {kind === "film" ? (
                <>
                  {sourceChoice("How will members get the film?", "Upload film", "Provide link")}
                  {upload ? (
                    <div>
                      {fileRow("film")}
                      <p className="pl-form-note" style={{ marginTop: 9 }}>
                        Upload an MP4, WebM or MOV file for members to download.
                      </p>
                    </div>
                  ) : (
                    <div className="pl-fields">
                      {text("externalUrl", { wide: true, type: "url", placeholder: "https://" })}
                    </div>
                  )}
                </>
              ) : null}

              {kind === "exhibition" ? (
                <>
                  {sourceChoice("How would you like to add the exhibition?", "Upload file", "Website link")}
                  {upload ? (
                    <div>
                      {fileRow("exhibition", "pl-pack-help")}
                      <p className="pl-form-note" id="pl-pack-help" style={{ marginTop: 9 }}>
                        Upload one print-ready PDF, or a ZIP if you have several files.
                      </p>
                    </div>
                  ) : (
                    <>
                      <div className="pl-fields">
                        {text("externalUrl", { wide: true, type: "url", placeholder: "https://" })}
                      </div>
                      <p className="pl-form-note">Members will go directly to the provider’s exhibition page.</p>
                    </>
                  )}
                </>
              ) : null}

              {kind !== "contact" ? (
                <div style={{ marginTop: "var(--editor-gap)" }}>{fileRow("promo")}</div>
              ) : null}
            </section>
          </form>
        </div>

        <div className="pl-dfoot">
          <div className="pl-editor-feedback">
            <p className="pl-err" id="pl-editor-err" role="alert">
              {error?.message ?? ""}
            </p>
            <p role="status">
              {busy ? <LoaderCircle className="pl-spin" aria-hidden="true" /> : null}
              {progressText}
            </p>
            {!busy && !error && !entry ? <p className="pl-editor-hint">Only a name or title is needed to save a draft.</p> : null}
          </div>
          <div className="pl-editor-actions">
            <button type="button" className="pl-outline" onClick={saveDraft} disabled={busy}>
              {live ? "Move to draft" : "Save draft"}
            </button>
            <button
              type="button"
              className="pl-btn pl-next"
              onClick={() => switchPanel("access", true)}
              disabled={busy}
            >
              Next
              <ArrowRight className="pl-icon" aria-hidden="true" />
            </button>
            <button
              type="submit"
              form="pl-editor-form"
              className="pl-btn pl-submit"
              disabled={busy}
              aria-busy={busy || undefined}
            >
              <Check className="pl-icon" aria-hidden="true" />
              {live ? "Save changes" : "Publish"}
            </button>
          </div>
        </div>
      </div>

      <PlConfirm spec={confirm} onCancel={() => setConfirm(null)} />
    </div>
  );
}
