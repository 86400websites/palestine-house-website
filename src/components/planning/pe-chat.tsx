"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, BookOpen, Check, Copy, Lightbulb, RotateCcw, Square, X } from "lucide-react";
import { dismissReplyExtrasAction, setAiConsentAction } from "@/lib/planning/actions";
import { streamAgentReply } from "@/lib/planning/agent-client";
import { AI_CONSENT_POINTS, DARB_NAME } from "@/lib/planning/copy";
import { StarMark } from "@/components/shared/ornament";
import { PeStarterOptions, PeWelcome } from "./pe-welcome";
import { detectSensitive, SENSITIVE_LABELS } from "@/lib/planning/redact";
import { contextualIdeas } from "@/lib/planning/open-items";
import { stageOf } from "@/lib/planning/stages";
import { usePwToast } from "@/components/workspace-v2/pw-toast";
import { useWorkspace, type UiMessage } from "./pe-workspace-context";
import { PeLibraryMatches } from "./pe-library-matches";
import { eventIsArabic, PeReviewCard, usePendingReview } from "./pe-review";
import { PeSaveIssues } from "./pe-save-guard";
import { PeDialog, PeRichText, newClientId, textDir } from "./pe-primitives";

/* The AI conversation (EP1). Rendered only when the server said live AI is
   available for this request (configuration only, no location check). The
   browser sends ids and the message text only; the server loads every piece
   of context itself. */

const MAX_INPUT = 2000;

export function PeChat() {
  const ws = useWorkspace();
  const { event, tasks, messages, hasOlderMessages, setMessages, ai, setAi, setEvent, setTasks, reload, queue, addTemporaryDraft } = ws;
  const review = usePendingReview();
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
  const lastTop = React.useRef(0);
  const lastHeight = React.useRef(0);
  const [away, setAway] = React.useState(false);

  const consented = ai.available && ai.consented;
  const archived = event.status === "archived";
  const stage = stageOf(event.currentStage);
  const arabic = eventIsArabic(event) || textDir([...messages].reverse().find((m) => m.role === "user")?.content ?? "") === "rtl";
  const ideas = contextualIdeas(event, tasks, arabic);

  function followConversation() {
    pinned.current = true;
    setAway(false);
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }

  React.useEffect(() => {
    const el = listRef.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [messages, streaming, review.count]);

  // The composer grows and the keyboard opens without moving the reader.
  React.useEffect(() => {
    const el = listRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(() => { if (pinned.current) el.scrollTop = el.scrollHeight; });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  // Leaving the page ends the reply here; whatever arrived is kept.
  React.useEffect(() => () => abortRef.current?.abort(), []);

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
      // Darb reads the saved plan, so edits still waiting are saved first.
      if (queue.state().unsaved) await queue.flush();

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
          catalogueMatches: result.catalogueMatches,
          updateStatus: result.updateStatus,
        }));
        if (result.event) setEvent(result.event);
        if (result.tasks) setTasks(result.tasks);
        if (result.planDraft) {
          addTemporaryDraft(result.planDraft, result.planDraftBaseVersion);
          showToast("This suggested update is available only until you leave this page. Review and save it now.");
        }
        if (result.draftStored && !(await reload(true))) showToast("The suggested update is saved, but could not be loaded. Refresh this event to review it.");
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
    [addTemporaryDraft, event.id, patchMessage, queue, reload, setAi, setEvent, setMessages, setTasks, showToast],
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
        // Scrolling up, even a little, means reading: stop following.
        const up = el.scrollTop < lastTop.current - 1 && el.scrollHeight >= lastHeight.current;
        lastTop.current = el.scrollTop;
        lastHeight.current = el.scrollHeight;
        const left = el.scrollHeight - el.scrollTop - el.clientHeight;
        pinned.current = up ? left < 2 : pinned.current || left < 96;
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
          {!archived && !streaming && lastMessage?.role === "assistant" && (lastMessage.updateStatus === "unreadable" || lastMessage.updateStatus === "partial") && (
            <li className="pe-msg pe-msg--note">
              <UpdateNotice partial={lastMessage.updateStatus === "partial"} arabic={arabic} onAskAgain={() => {
                patchMessage(lastMessage.clientId, (m) => ({ ...m, updateStatus: undefined }));
                send(arabic ? "أعد إرسال تحديث الخطة الأخير كاملاً لأراجعه." : "Please send that plan update again in full so I can review it.", false);
              }} onDismiss={() => {
                patchMessage(lastMessage.clientId, (m) => ({ ...m, updateStatus: undefined }));
                void dismissReplyExtrasAction(lastMessage.id, "notice").catch(() => {});
              }} />
            </li>
          )}
          {!archived && !streaming && !!lastMessage?.catalogueMatches?.length && (
            <li className="pe-msg pe-msg--note">
              <PeLibraryMatches matches={lastMessage.catalogueMatches} arabic={arabic} onDone={() => {
                patchMessage(lastMessage.clientId, (m) => ({ ...m, catalogueMatches: undefined }));
                void dismissReplyExtrasAction(lastMessage.id, "matches").catch(() => {});
              }} />
            </li>
          )}
          {!archived && !streaming && review.count > 0 && <li className="pe-msg pe-msg--note"><PeReviewCard arabic={arabic || undefined} /></li>}
          <li className="pe-msg pe-msg--note" hidden={!ws.edits.conflicts.length}><PeSaveIssues /></li>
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
          {!empty && !streaming && !latestChoices?.length && review.count === 0 && ideas.length > 0 && (
            <details className="pe-context-options">
              <summary className="pe-ideas-toggle">
                <Lightbulb size={15} aria-hidden="true" /> {arabic ? "أفكار للخطوة التالية" : "Ideas for what’s next"}
              </summary>
              <div className="pe-context-options-body">
                {ideas.map((suggestion) => (
                  <button key={suggestion} type="button" dir="auto" className="pe-chip pe-chip--small" onClick={(e) => {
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
              {arabic ? "رسالة إلى درب" : "Message Darb"}
            </label>
            <textarea
              id="pe-chat-input"
              ref={inputRef}
              dir={input ? "auto" : arabic ? "rtl" : "ltr"}
              rows={1}
              value={input}
              maxLength={MAX_INPUT}
              placeholder={arabic ? "اكتبوا رسالتكم إلى درب…" : "Message Darb…"}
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
          <p className="pe-composer-foot" dir={arabic ? "rtl" : undefined}>
            {arabic ? "خاص بحسابكم. تحققوا من التفاصيل المهمة في ردود الذكاء الاصطناعي." : "Private to your account. Check important details in AI replies."}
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

/* A reply that brought an update Darb could not read in full (F1). The reply
   itself is untouched; the organiser is told, and can ask for it again. */
function UpdateNotice({ partial, arabic, onAskAgain, onDismiss }: { partial: boolean; arabic: boolean; onAskAgain: () => void; onDismiss: () => void }) {
  return (
    <section className="pe-notice" dir={arabic ? "rtl" : undefined}>
      <p>{partial
        ? arabic ? "وصل جزء من تحديث الخطة في هذا الرد. راجعوا ما وصل، أو اطلبوا التحديث كاملاً." : "Part of the plan update in this reply didn’t arrive. Review what did, or ask for it again in full."
        : arabic ? "لم يصل تحديث الخطة مع هذا الرد، ولم يتغير شيء في خطتكم." : "The plan update for this reply didn’t arrive, so nothing in your plan has changed."}</p>
      <div className="pe-notice-actions">
        <button type="button" className="pe-btn pe-btn--secondary pe-btn--small" onClick={onAskAgain}><RotateCcw size={14} aria-hidden="true" /> {arabic ? "طلب التحديث مجدداً" : "Ask for the update again"}</button>
        <button type="button" className="pe-link-button" onClick={onDismiss}><X size={14} aria-hidden="true" /> {arabic ? "تجاهل" : "Dismiss"}</button>
      </div>
    </section>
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
      <div className="pe-msg-bubble" dir={dir} aria-busy={m.ui === "streaming" || undefined}>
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
