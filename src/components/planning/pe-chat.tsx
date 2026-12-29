"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, BookOpen, Check, Copy, Lightbulb, RotateCcw, Square } from "lucide-react";
import { acceptCatalogueAction, resolvePendingDraftAction, setAiConsentAction, updateEventAction } from "@/lib/planning/actions";
import { temporaryDraftIsCurrent } from "@/lib/planning/draft-safety";
import { replacesLegacyCatalogueNotes } from "@/lib/planning/catalogue-legacy";
import { streamAgentReply } from "@/lib/planning/agent-client";
import { AI_CONSENT_POINTS, DARB_NAME } from "@/lib/planning/copy";
import { StarMark } from "@/components/shared/ornament";
import { PeStarterOptions, PeWelcome } from "./pe-welcome";
import { detectSensitive, SENSITIVE_LABELS } from "@/lib/planning/redact";
import { analyseBudget, analyseSchedule, scheduleWarning } from "@/lib/planning/calculations";
import { formatMoney } from "@/lib/planning/format";
import { PLAN_SECTION_KEYS, PLAN_SECTION_LABELS, stageOf } from "@/lib/planning/stages";
import type { PendingPlanDraft, PlanningEvent } from "@/lib/planning/types";
import { usePwToast } from "@/components/workspace-v2/pw-toast";
import { useWorkspace, type UiMessage } from "./pe-workspace-context";
import { PeDialog, PeRichText, newClientId, textDir } from "./pe-primitives";

/* The AI conversation (EP1). Rendered only when the server said live AI is
   available for this request (configuration only, no location check). The
   browser sends ids and the message text only; the server loads every piece
   of context itself. */

const MAX_INPUT = 2000;

export function PeChat() {
  const ws = useWorkspace();
  const { event, messages, pendingDrafts, hasOlderMessages, setMessages, ai, setAi, setEvent, setTasks, reload } = ws;
  const { showToast } = usePwToast();
  const [input, setInput] = React.useState("");
  const [streaming, setStreaming] = React.useState(false);
  const [consentOpen, setConsentOpen] = React.useState(false);
  const pendingSend = React.useRef<null | (() => void)>(null);
  const abortRef = React.useRef<AbortController | null>(null);
  const listRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLTextAreaElement>(null);
  const autoStarted = React.useRef(false);
  const pinned = React.useRef(true);
  const [away, setAway] = React.useState(false);

  const consented = ai.available && ai.consented;
  const archived = event.status === "archived";
  const stage = stageOf(event.currentStage);

  function followConversation() {
    pinned.current = true;
    setAway(false);
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }

  React.useEffect(() => {
    const el = listRef.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [messages, streaming]);

  const patchMessage = React.useCallback(
    (clientId: string, fn: (m: UiMessage) => UiMessage) =>
      setMessages((prev) => prev.map((m) => (m.clientId === clientId ? fn(m) : m))),
    [setMessages],
  );

  const runReply = React.useCallback(
    async (userClientId: string, replyClientId: string, text: string) => {
      if (abortRef.current) return;
      setStreaming(true);
      const ac = new AbortController();
      abortRef.current = ac;

      setMessages((prev) => {
        const without = prev.filter((m) => m.clientId !== replyClientId);
        return [
          ...without.map((m) =>
            m.clientId === userClientId ? { ...m, ui: "sending" as const, error: undefined, replyClientId } : m,
          ),
          {
            id: `pending-${replyClientId}`,
            clientId: replyClientId,
            role: "assistant",
            content: "",
            status: "complete",
            createdAt: new Date().toISOString(),
            ui: "streaming",
          },
        ];
      });

      // "start" arrives only after the server has stored the message, so
      // until then the user's bubble is not shown as sent.
      let started = false;
      const result = await streamAgentReply({
        eventId: event.id,
        clientMessageId: userClientId,
        assistantClientId: replyClientId,
        message: text,
        signal: ac.signal,
        onStart: () => {
          started = true;
          patchMessage(userClientId, (m) => ({ ...m, ui: undefined }));
        },
        onDelta: (delta) => patchMessage(replyClientId, (m) => ({ ...m, content: m.content + delta })),
      });

      abortRef.current = null;
      setStreaming(false);

      if (result.type === "done") {
        patchMessage(userClientId, (m) => ({ ...m, ui: undefined }));
        patchMessage(replyClientId, (m) => ({
          ...m,
          id: result.messageId ?? m.id,
          content: result.duplicate && result.reply ? result.reply : m.content,
          ui: undefined,
          status: "complete",
          choices: result.choices,
          planDraft: result.planDraft,
          planDraftBaseVersion: result.planDraftBaseVersion,
          catalogueMatches: result.catalogueMatches,
        }));
        if (result.event) setEvent(result.event);
        if (result.tasks) setTasks(result.tasks);
        if (result.draftStored && !(await reload(true))) showToast("The suggested update is saved, but could not be loaded. Refresh this event to review it.");
        else if (result.planDraft) showToast("This suggested update is available only until you leave this page. Review and save it now.");
        if (!result.memorySaved) {
          showToast("The reply is saved, but the plan couldn't be updated. Check the details in Event Plan.");
        }
        return;
      }

      const dropEmptyReply = (list: UiMessage[]) =>
        list.filter((m) => !(m.clientId === replyClientId && m.content.trim() === ""));

      if (result.code === "consent_required") {
        setMessages((prev) => dropEmptyReply(prev));
        patchMessage(userClientId, (m) => ({ ...m, ui: "failed", error: "Not sent yet.", retryable: true }));
        setAi((a) => (a.available ? { ...a, consented: false } : a));
        pendingSend.current = () => void runReply(userClientId, replyClientId, text);
        setConsentOpen(true);
        return;
      }

      if (!started && result.code !== "cancelled") {
        // Nothing confirmed on the server: the user's message shows the error
        // and its own Retry (which reuses the same ids — no duplicates).
        setMessages((prev) =>
          dropEmptyReply(prev).map((m) =>
            m.clientId === userClientId
              ? { ...m, ui: "failed" as const, error: result.message, retryable: result.retryable || result.code === "ai_unavailable" }
              : m,
          ),
        );
        return;
      }

      // The message was stored; the reply was stopped or failed part-way.
      const stopped = result.code === "cancelled";
      setMessages((prev) => {
        const next = prev.map((m) => {
          if (m.clientId === userClientId) return { ...m, ui: undefined };
          if (m.clientId !== replyClientId) return m;
          return {
            ...m,
            ui: stopped ? undefined : ("failed" as const),
            status: m.content.trim() ? ("interrupted" as const) : m.status,
            error: stopped ? "Stopped." : result.message,
            retryable: stopped || result.code === "ai_unavailable" || result.retryable,
          };
        });
        // A stop before any text leaves the user's message unanswered; the
        // "Get a reply" button below handles that case.
        return stopped ? dropEmptyReply(next) : next;
      });
    },
    [event.id, patchMessage, reload, setAi, setEvent, setMessages, setTasks, showToast],
  );

  const send = React.useCallback(
    (raw: string, clearDraft = true) => {
      const text = raw.trim().slice(0, MAX_INPUT);
      if (!text || streaming || abortRef.current || pendingSend.current || archived) return;
      pinned.current = true;
      setAway(false);
      const userClientId = newClientId();
      const replyClientId = newClientId();
      const go = () => {
        setMessages((prev) => [
          ...prev,
          {
            id: `local-${userClientId}`,
            clientId: userClientId,
            role: "user",
            content: text,
            status: "complete",
            createdAt: new Date().toISOString(),
            ui: "sending",
            replyClientId,
          },
        ]);
        if (clearDraft) setInput("");
        void runReply(userClientId, replyClientId, text);
      };
      if (!consented) {
        pendingSend.current = go;
        setConsentOpen(true);
        return;
      }
      go();
    },
    [archived, consented, runReply, setMessages, streaming],
  );

  // The creation form requests one opening reply. Visiting the workspace
  // again leaves any unanswered message for the partner to retry explicitly.
  React.useEffect(() => {
    if (autoStarted.current || archived || hasOlderMessages || messages.length !== 1) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("opening") !== "1") return;
    const opening = messages[0];
    if (opening.role !== "user" || opening.ui) return;
    autoStarted.current = true;
    url.searchParams.delete("opening");
    window.history.replaceState(null, "", url.toString());
    const replyClientId = newClientId();
    const go = () => void runReply(opening.clientId, replyClientId, opening.content);
    if (!consented) {
      pendingSend.current = go;
      setConsentOpen(true);
      return;
    }
    go();
  }, [archived, consented, hasOlderMessages, messages, runReply]);

  function retry(m: UiMessage) {
    if (streaming || abortRef.current || pendingSend.current) return;
    if (m.role === "user") {
      void runReply(m.clientId, m.replyClientId ?? newClientId(), m.content);
      return;
    }
    // Assistant reply: regenerate it for the user message before it, reusing
    // its client id so the interrupted copy is replaced.
    const idx = messages.findIndex((x) => x.clientId === m.clientId);
    const userMsg = [...messages.slice(0, idx)].reverse().find((x) => x.role === "user");
    if (userMsg) void runReply(userMsg.clientId, m.clientId, userMsg.content);
  }

  async function acceptConsent() {
    const res = await setAiConsentAction(true);
    if (!res.ok) return showToast(res.error);
    setAi((a) => (a.available ? { ...a, consented: true } : a));
    setConsentOpen(false);
    const next = pendingSend.current;
    pendingSend.current = null;
    next?.();
  }

  const sensitive = detectSensitive(input);
  const lastMessage = messages[messages.length - 1];
  const pendingDraft = [...messages].reverse().find((m) => m.planDraft);
  const trailingUnanswered =
    !archived && !streaming && lastMessage?.role === "user" && !lastMessage.ui;
  const latestChoices =
    !archived && !streaming && lastMessage?.role === "assistant" &&
    lastMessage.status === "complete" && !lastMessage.ui ? lastMessage.choices : undefined;

  const empty = messages.length === 0 && !archived;
  return (
    <div className={`pe-chat${empty ? " is-empty" : ""}`}>
      <div className="pe-chat-scroll" ref={listRef} aria-live="off" onScroll={(e) => {
        const el = e.currentTarget;
        pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 96;
        setAway(!pinned.current);
      }}>
        <ol className="pe-messages" aria-label="Conversation">
          {messages.map((m) => (
            <MessageItem
              key={m.clientId}
              m={m}
              onRetry={() => retry(m)}
              disabled={streaming || archived}
              choices={m === lastMessage ? latestChoices : undefined}
              onChoose={(choice, keyboard) => {
                send(choice, false);
                if (keyboard) inputRef.current?.focus();
              }}
              onWriteOwn={() => inputRef.current?.focus()}
            />
          ))}
          {!archived && !streaming && lastMessage?.role === "assistant" && lastMessage.status === "complete" && !lastMessage.ui && !latestChoices?.length && /[?؟]["'”’*\s]*$/u.test(lastMessage.content.trim()) && (
            <li className="pe-msg pe-msg--note pe-reply-hint" dir={textDir(lastMessage.content)}>
              {textDir(lastMessage.content) === "rtl" ? "يمكنك الإجابة بطريقتك أو طلب إعادة عرض الخيارات." : "Reply in your own words, or ask Darb to repeat any options."}
            </li>
          )}
          {!archived && !streaming && pendingDraft?.planDraft && (
            <li className="pe-msg pe-msg--note">
              <PlanDraftReview key={pendingDraft.clientId} draft={pendingDraft.planDraft} baseVersion={pendingDraft.planDraftBaseVersion} onSaved={() =>
                patchMessage(pendingDraft.clientId, (m) => ({ ...m, planDraft: undefined }))
              } />
            </li>
          )}
          {!archived && !streaming && pendingDrafts.map((draft) => <li key={draft.id} className="pe-msg pe-msg--note"><PersistentPlanDraft draft={draft} /></li>)}
          {!archived && !streaming && !!lastMessage?.catalogueMatches?.length && (
            <li className="pe-msg pe-msg--note">
              <CatalogueReview matches={lastMessage.catalogueMatches} onSaved={() => patchMessage(lastMessage.clientId, (m) => ({ ...m, catalogueMatches: undefined }))} />
            </li>
          )}
          {trailingUnanswered && (
            <li className="pe-msg pe-msg--note">
              <p>This message has not received a reply yet. You can try again.</p>
              <button type="button" className="pe-btn pe-btn--secondary pe-btn--small" onClick={() => retry(lastMessage)}>
                <RotateCcw size={14} aria-hidden="true" /> Get a reply
              </button>
            </li>
          )}
        </ol>
        <p className="pw-sr-only" aria-live="polite">
          {streaming ? "The assistant is replying." : ""}
        </p>
      </div>

      {archived ? (
        <div className="pe-chat-archived">This event is archived. Restore it from My Events to keep planning.</div>
      ) : (
        <div className="pe-composer-wrap">
          {empty && <PeWelcome live />}
          {away && !empty && <button type="button" className="pe-scroll-latest" onClick={followConversation}><ArrowDown size={15} aria-hidden="true" /> Latest messages</button>}
          {!empty && !streaming && !latestChoices?.length && (
            <details className="pe-context-options">
              <summary className="pe-ideas-toggle">
                <Lightbulb size={15} aria-hidden="true" /> Ideas for {stage.label.toLowerCase()}
              </summary>
              <div className="pe-context-options-body">
                {stage.suggestions.map((suggestion) => (
                  <button key={suggestion} type="button" className="pe-chip pe-chip--small" onClick={(e) => {
                    setInput(suggestion);
                    e.currentTarget.closest("details")?.removeAttribute("open");
                    inputRef.current?.focus();
                  }}>{suggestion}</button>
                ))}
                {stage.resources[0] && <Link className="pe-chip pe-chip--small" href={stage.resources[0].href}>
                  <BookOpen size={13} aria-hidden="true" /> {stage.resources[0].title}
                </Link>}
              </div>
            </details>
          )}
          {sensitive.length > 0 && (
            <p className="pe-warning" role="status">
              This includes {sensitive.map((k) => SENSITIVE_LABELS[k]).join(" and ")}. It isn&apos;t needed for planning and
              will be removed before anything is sent to the AI service.
            </p>
          )}
          <form
            className="pe-composer"
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
          >
            <label htmlFor="pe-chat-input" className="pw-sr-only">
              Message Darb
            </label>
            <textarea
              id="pe-chat-input"
              ref={inputRef}
              dir="auto"
              rows={1}
              value={input}
              maxLength={MAX_INPUT}
              placeholder="Message Darb…"
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send(input);
                }
              }}
            />
            {streaming ? (
              <button type="button" className="pe-send pe-send--stop" onClick={() => abortRef.current?.abort()} aria-label="Stop generating">
                <Square size={14} aria-hidden="true" />
              </button>
            ) : (
              <button type="submit" className="pe-send" disabled={!input.trim()} aria-label="Send message">
                <ArrowUp size={18} aria-hidden="true" />
              </button>
            )}
          </form>
          {empty && <PeStarterOptions onChoose={(path) => { setInput(path.starter); inputRef.current?.focus(); }} />}
          <p className="pe-composer-foot">
            Private to your account. Check important details in AI replies.
            {input.length > MAX_INPUT - 200 && (
              <span className="pe-muted"> · {input.length}/{MAX_INPUT}</span>
            )}
          </p>
        </div>
      )}

      <PeDialog
        open={consentOpen}
        onClose={() => {
          setConsentOpen(false);
          pendingSend.current = null;
        }}
        title="Before you use Darb"
        wide
      >
        <div className="pe-consent">
          <p>{AI_CONSENT_POINTS.what}</p>
          <p>{AI_CONSENT_POINTS.notSent}</p>
          <p className="pe-consent-strong">{AI_CONSENT_POINTS.unpaid}</p>
          <p>Please don&apos;t include:</p>
          <ul>
            {AI_CONSENT_POINTS.avoid.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
          <p>{AI_CONSENT_POINTS.saved}</p>
          <p className="pe-muted pe-small">{AI_CONSENT_POINTS.eligibility}</p>
          <div className="pe-dialog-actions">
            <button
              type="button"
              className="pe-btn pe-btn--secondary"
              onClick={() => {
                setConsentOpen(false);
                pendingSend.current = null;
                setAi({ available: false, reason: "disabled" });
              }}
            >
              Use guided planning instead
            </button>
            <button type="button" className="pe-btn pe-btn--primary" onClick={() => void acceptConsent()}>
              I understand — use the assistant
            </button>
          </div>
        </div>
      </PeDialog>
    </div>
  );
}

function PersistentPlanDraft({ draft }: { draft: PendingPlanDraft }) {
  const { event, applyBundle } = useWorkspace();
  const { showToast } = usePwToast();
  const [open, setOpen] = React.useState(false);
  const [edited, setEdited] = React.useState(draft.draft);
  const [saving, setSaving] = React.useState(false);
  const [attendanceProposalId, setAttendanceProposalId] = React.useState("");
  const [priorDecisionId, setPriorDecisionId] = React.useState("");
  const descriptionId = React.useId();
  const attendanceProposals = event.proposals.filter((p) => p.field === "expected_attendance" && Number.isInteger(Number(p.value)) && Number(p.value) > 0);
  const keys = PLAN_SECTION_KEYS.filter((key) => edited[key] !== undefined);
  const arabic = textDir(Object.values(edited).join(" ")) === "rtl";
  const created = new Date(draft.createdAt);
  const createdLabel = Number.isNaN(created.getTime()) ? "" : new Intl.DateTimeFormat(arabic ? "ar" : "en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(created);
  const scheduleKey = edited.event_day ? "event_day" : !event.plan.event_day?.trim() && edited.programme ? "programme" : null;
  const warning = scheduleWarning(analyseSchedule(scheduleKey ? edited[scheduleKey] : undefined, event.startTime, event.endTime), arabic);
  async function resolve(accept: boolean) {
    setSaving(true);
    try {
      const attendance = accept && attendanceProposalId && priorDecisionId && event.expectedAttendance !== null ? { proposalId: attendanceProposalId, decisionId: priorDecisionId, current: event.expectedAttendance } : undefined;
      const result = await resolvePendingDraftAction(event.id, draft.id, accept, accept ? edited : null, attendance);
      if (result.ok) { applyBundle(result.data); setOpen(false); showToast(accept ? "Saved to event plan." : "Suggestion dismissed."); }
      else showToast(result.error);
    } finally { setSaving(false); }
  }
  return <section className="pe-draft-card">
    <p id={descriptionId} className="pe-draft-summary" dir="auto">{arabic ? "اقتراح غير محفوظ" : "Unsaved suggestion"}: {keys.map((key) => PLAN_SECTION_LABELS[key]).join(", ")}{createdLabel && <> · {createdLabel}</>}</p>
    <button type="button" className="pe-btn pe-btn--secondary pe-btn--small" aria-describedby={descriptionId} onClick={() => setOpen(true)}>{arabic ? "مراجعة تحديث الخطة" : "Review plan update"}</button>
    <PeDialog open={open} onClose={() => { if (!saving) setOpen(false); }} title={arabic ? "مراجعة تحديث الخطة" : "Review plan update"}>
      <p>{arabic ? "راجع الاقتراح وعدّله قبل الحفظ." : "Review and edit this suggestion before saving."}</p>
      {attendanceProposals.length > 0 && <section><h3>{arabic ? "تغيير الحضور" : "Attendance change"}</h3><p>{arabic ? "الحضور المؤكد حالياً:" : "Current confirmed attendance:"} {event.expectedAttendance ?? (arabic ? "غير مؤكد" : "not confirmed")}. {arabic ? "اختر القيمة المقترحة والقرار السابق للموافقة على التغييرين." : "Choose a proposed value and the previous confirmed decision to approve both changes."}</p>
        <label>{arabic ? "الحضور المقترح" : "Proposed attendance"} <select className="pe-input" value={attendanceProposalId} onChange={(e) => setAttendanceProposalId(e.target.value)}><option value="">{arabic ? "اختر التغيير" : "Select a change"}</option>{attendanceProposals.map((p) => <option key={p.id} value={p.id}>{String(p.value)} {arabic ? "ضيفاً" : "guests"}</option>)}</select></label>
        {attendanceProposalId && <label>{arabic ? "قرار الحضور المؤكد السابق" : "Previous confirmed attendance decision"} <select className="pe-input" value={priorDecisionId} onChange={(e) => setPriorDecisionId(e.target.value)}><option value="">{arabic ? "اختر القرار السابق" : "Select the decision to supersede"}</option>{event.decisions.filter((decision) => decision.status === "confirmed").map((decision) => <option key={decision.id} value={decision.id}>{decision.text}</option>)}</select></label>}
      </section>}
      {keys.map((key) => <section key={key}>
        <label htmlFor={`draft-${draft.id}-${key}`}>{PLAN_SECTION_LABELS[key]}</label>
        <textarea id={`draft-${draft.id}-${key}`} className="pe-input" dir="auto" rows={5} maxLength={6000} value={edited[key] ?? ""} onChange={(e) => setEdited((previous) => ({ ...previous, [key]: e.target.value }))} />
        {key === scheduleKey && warning && <p role="status">{warning}</p>}
      </section>)}
      <div className="pe-dialog-actions">
        <button type="button" className="pe-btn pe-btn--secondary" disabled={saving} onClick={() => void resolve(false)}>{arabic ? "تجاهل الاقتراح" : "Dismiss suggestion"}</button>
        <button type="button" className="pe-btn pe-btn--secondary" disabled={saving} onClick={() => setOpen(false)}>{arabic ? "إلغاء" : "Cancel"}</button>
        <button type="button" className="pe-btn pe-btn--primary" disabled={saving || !keys.length || Boolean(attendanceProposals.length && (!attendanceProposalId || !priorDecisionId || event.expectedAttendance === null))} onClick={() => void resolve(true)}>{arabic ? "حفظ في الخطة" : "Save to event plan"}</button>
      </div>
    </PeDialog>
  </section>;
}

function CatalogueReview({ matches, onSaved }: { matches: NonNullable<UiMessage["catalogueMatches"]>; onSaved: () => void }) {
  const { event, applyBundle } = useWorkspace();
  const { showToast } = usePwToast();
  const [selected, setSelected] = React.useState<string[]>([]);
  const [review, setReview] = React.useState(false);
  const [reviewVersion, setReviewVersion] = React.useState<number | null>(null);
  const [saving, setSaving] = React.useState(false);
  return <section>
    <h3>Verified Palestine House Program Library matches</h3>
    <p>Catalogue matches are separate from general suggestions. Availability and rights must be confirmed.</p>
    {matches.map((item) => <label key={item.id} className="block"><input type="checkbox" checked={selected.includes(item.id)} onChange={(e) => setSelected((previous) => e.target.checked ? [...previous, item.id] : previous.filter((id) => id !== item.id))} /> {item.title} — {item.category || item.collection}</label>)}
    <button type="button" className="pe-btn pe-btn--secondary pe-btn--small" disabled={!selected.length} onClick={() => { setReviewVersion(event.version); setReview(true); }}>Review selected resources</button>
    <PeDialog open={review} onClose={() => { if (!saving) setReview(false); }} title="Review selected resources">
      <p>The selected resources will be saved separately in your event plan. Availability, expertise and rights still need confirmation.</p>
      <ul>{matches.filter((item) => selected.includes(item.id)).map((item) => <li key={item.id}>{item.title}</li>)}</ul>
      <button type="button" className="pe-btn pe-btn--primary" disabled={saving} onClick={async () => {
        setSaving(true);
        try {
          const result = await acceptCatalogueAction(event.id, reviewVersion ?? 0, selected);
          if (result.ok) { applyBundle(result.data); setReview(false); onSaved(); }
          else showToast(result.error);
        } finally { setSaving(false); }
      }}>Save to event plan</button>
    </PeDialog>
  </section>;
}

function PlanDraftReview({ draft, baseVersion, onSaved }: { draft: PlanningEvent["plan"]; baseVersion?: number; onSaved: () => void }) {
  const { event, applyBundle } = useWorkspace();
  const { showToast } = usePwToast();
  const [base, setBase] = React.useState<PlanningEvent["plan"] | null>(null);
  const [saving, setSaving] = React.useState(false);
  const keys = PLAN_SECTION_KEYS.filter((key) => draft[key] !== undefined && draft[key] !== event.plan[key]);
  if (!keys.length && !saving) return null;
  const arabic = textDir(Object.values(draft).join(" ")) === "rtl";
  const review = arabic ? "مراجعة تحديث الخطة" : "Review plan update";
  const scheduleKey = draft.event_day ? "event_day" : !event.plan.event_day?.trim() && draft.programme ? "programme" : null;
  const warning = scheduleWarning(analyseSchedule(scheduleKey ? draft[scheduleKey] : undefined, event.startTime, event.endTime), arabic);
  const budget = analyseBudget(draft.budget_breakdown, event.currency, event.budgetAmount);
  return (
    <>
      <button type="button" className="pe-btn pe-btn--secondary pe-btn--small" onClick={() => setBase(event.plan)}>
        {review}
      </button>
      <PeDialog open={base !== null} onClose={() => { if (!saving) setBase(null); }} title={review}>
        {keys.map((key) => (
          <section key={key}>
            <h3>{PLAN_SECTION_LABELS[key]}</h3>
            {base?.[key] && <p>{arabic ? "سيحل هذا النص محل القسم الحالي." : "This will replace the current section."}</p>}
            <p dir="auto" className="whitespace-pre-wrap">{draft[key]}</p>
            {key === scheduleKey && warning && <p role="status">{warning}</p>}
            {key === "budget_breakdown" && budget && <p role="status">{arabic ? "إجمالي التكاليف المدرجة" : "Total listed costs"}: {formatMoney(budget.total, event.currency)}{budget.estimated ? (arabic ? " (يشمل تقديرات)" : " (includes estimates)") : ""}. {budget.remaining !== null && <>{arabic ? "الرصيد المتبقي" : "Remaining balance"}: {formatMoney(budget.remaining, event.currency)}. </>}{arabic ? "التكاليف المجهولة غير مدرجة." : "Unknown costs are not included."}</p>}
          </section>
        ))}
        <div className="pe-dialog-actions">
          <button type="button" className="pe-btn pe-btn--secondary" disabled={saving} onClick={() => setBase(null)}>
            {arabic ? "إلغاء" : "Cancel"}
          </button>
          <button type="button" className="pe-btn pe-btn--primary" disabled={saving || !keys.length} onClick={async () => {
            if (keys.includes("programme") && replacesLegacyCatalogueNotes(event.plan.programme, draft.programme)) {
              showToast("Older library notes are embedded in the programme. Review and reconcile them manually before replacing it.");
              return;
            }
            if (!temporaryDraftIsCurrent(baseVersion, event.version)) {
              setBase(null);
              showToast("The event changed since this suggestion was made. Please request an updated suggestion.");
              return;
            }
            if (keys.some((key) => base?.[key] !== event.plan[key])) {
              setBase(null);
              showToast(arabic ? "تغيّرت الخطة. راجع التحديث من جديد." : "The plan changed. Review the update again.");
              return;
            }
            const plan = Object.fromEntries(keys.map((key) => [key, draft[key]]));
            setSaving(true);
            try {
              const result = await updateEventAction(event.id, baseVersion!, { plan });
              if (result.ok) {
                if (result.data.bundle) applyBundle(result.data.bundle);
                onSaved();
                showToast("Saved to event plan.");
              } else {
                showToast(result.code === "conflict" ? "The event changed since this suggestion was made. Please request an updated suggestion." : result.error);
              }
            } finally {
              setSaving(false);
            }
          }}>{arabic ? "حفظ في الخطة" : "Save to event plan"}</button>
        </div>
      </PeDialog>
    </>
  );
}

function MessageItem({ m, onRetry, disabled, choices, onChoose, onWriteOwn }: {
  m: UiMessage;
  onRetry: () => void;
  disabled: boolean;
  choices?: readonly string[];
  onChoose: (text: string, keyboard: boolean) => void;
  onWriteOwn: () => void;
}) {
  const { showToast } = usePwToast();
  const [copied, setCopied] = React.useState(false);
  React.useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);
  async function copyResponse() {
    try {
      await navigator.clipboard.writeText(m.content);
      setCopied(true);
    } catch {
      showToast("Couldn’t copy the response. You can select the text to copy it.");
    }
  }
  const who = m.role === "user" ? "You" : m.role === "guide" ? "Guided planning" : DARB_NAME;
  const dir = textDir(m.content);
  const arabic = choices ? textDir(choices.join(" ")) === "rtl" : false;
  return (
    <li className={`pe-msg pe-msg--${m.role}${m.ui ? ` is-${m.ui}` : ""}`}>
      <span className="pw-sr-only">{who}</span>
      {m.role !== "user" && <StarMark className="pe-message-mark" />}
      <div className="pe-msg-bubble" dir={dir}>
        {m.ui === "streaming" && m.content === "" ? (
          <span className="pe-typing" aria-label="The assistant is writing">
            <span />
            <span />
            <span />
          </span>
        ) : m.role === "user" ? (
          <p className="pe-plain">{m.content}</p>
        ) : (
          <PeRichText text={m.content} />
        )}
      </div>
      {!!choices?.length && (
        <div className="pe-reply-choices" role="group" aria-label={arabic ? "خيارات الرد" : "Reply options"} dir={arabic ? "rtl" : "ltr"}>
          {choices.map((choice, index) => (
            <button key={choice} type="button" className="pe-reply-choice" disabled={disabled} onClick={(e) => onChoose(choice, e.detail === 0)}>
              <bdi className="pe-reply-letter" dir="ltr">{"ABCD"[index]}</bdi>
              <span dir="auto">{choice}</span>
            </button>
          ))}
          <button type="button" className="pe-reply-other" disabled={disabled} onClick={onWriteOwn}>
            {arabic ? "خيار آخر / أكتب إجابتي" : "Other / Write my own"}
          </button>
        </div>
      )}
      {m.role === "assistant" && m.ui !== "streaming" && m.content.trim() && (
        <button type="button" className="pe-copy-response" onClick={() => void copyResponse()} aria-label="Copy response" title="Copy response">
          {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
          <span role="status">{copied ? "Copied" : ""}</span>
        </button>
      )}
      {m.status === "interrupted" && m.ui !== "streaming" && (
        <span className="pe-msg-flag">Reply interrupted</span>
      )}
      {m.ui === "sending" && <span className="pe-msg-flag">Sending…</span>}
      {(m.error || (m.status === "interrupted" && m.ui !== "streaming")) && (
        <span className="pe-msg-error" role={m.ui === "failed" ? "alert" : undefined}>
          {m.error}
          {(m.retryable ?? m.status === "interrupted") && (
            <button type="button" className="pe-link-button" onClick={onRetry} disabled={disabled}>
              <RotateCcw size={13} aria-hidden="true" /> Retry
            </button>
          )}
        </span>
      )}
    </li>
  );
}
