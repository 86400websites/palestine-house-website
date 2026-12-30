"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, Archive, ArchiveRestore, Check, Ellipsis, FileText, ListChecks, Pencil, Settings2, Share, Trash2 } from "lucide-react";
import { setEventStatusAction } from "@/lib/planning/actions";
import { STAGES, type StageKey } from "@/lib/planning/stages";
import type { AiAvailability, EventBundle } from "@/lib/planning/types";
import { usePwToast } from "@/components/workspace-v2/pw-toast";
import { useRouter } from "next/navigation";
import { PeBetaBadge, PeBetaNotice } from "./pe-beta";
import { isRtlText } from "@/lib/planning/format";
import { PeChat } from "./pe-chat";
import { PeGuided } from "./pe-guided";
import { PeDialog, PeProgressBar, PeSaveStatus } from "./pe-primitives";
import { PeTasksView } from "./pe-tasks-view";
import { PePlanPrintActions } from "./pe-plan-print-actions";
import { DeleteDialog, RenameDialog } from "./pe-events-list";
import { PeEventDetails } from "./pe-event-details";
import { PeNextStep } from "./pe-glance";
import { PeReviewCard } from "./pe-review";
import { PeLeaveGuard } from "./pe-save-guard";
import { WorkspaceProvider, useWorkspace } from "./pe-workspace-context";

export type WorkspaceView = "chat" | "plan" | "tasks";
type Panel = "details" | "journey" | "tasks" | "export" | "rename" | "delete";

export function PeWorkspace({ initial, ai, initialView, arabic = false }: {
  initial: EventBundle;
  ai: AiAvailability;
  initialView: WorkspaceView;
  arabic?: boolean;
}) {
  return (
    <WorkspaceProvider key={initial.event.id} initial={initial} ai={ai}>
      <WorkspaceLayout initialView={initialView} arabic={arabic} />
    </WorkspaceProvider>
  );
}

function WorkspaceLayout({ initialView, arabic }: { initialView: WorkspaceView; arabic: boolean }) {
  const { event, tasks, progress, ai, saveState, save, reload } = useWorkspace();
  const { showToast } = usePwToast();
  const router = useRouter();
  const [panel, setPanel] = React.useState<Panel | null>(initialView === "plan" ? "details" : initialView === "tasks" ? "tasks" : null);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const workspace = React.useRef<HTMLElement>(null);
  const menu = React.useRef<HTMLDivElement>(null);
  const more = React.useRef<HTMLButtonElement>(null);
  const archived = event.status === "archived";
  const planHref = `/my-events/${event.id}/plan`;

  React.useEffect(() => {
    const element = workspace.current;
    const viewport = window.visualViewport;
    if (!element || !viewport) return;
    const resize = () => {
      if (viewport.scale === 1) element.style.setProperty("--pe-visual-height", `${viewport.height}px`);
      else element.style.removeProperty("--pe-visual-height");
    };
    resize();
    viewport.addEventListener("resize", resize);
    return () => viewport.removeEventListener("resize", resize);
  }, []);

  React.useEffect(() => {
    if (!menuOpen) return;
    menu.current?.querySelector<HTMLElement>("[data-command]")?.focus();
    const outside = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [menuOpen]);

  function closePanel() {
    setPanel(null);
    const url = new URL(window.location.href);
    if (url.searchParams.has("view")) {
      url.searchParams.delete("view");
      window.history.replaceState(null, "", url);
    }
  }

  function chooseStage(stage: StageKey) {
    if (stage !== event.currentStage) void save({ current_stage: stage });
    closePanel();
  }

  function command(next: Panel) {
    more.current?.focus();
    setMenuOpen(false);
    setPanel(next);
  }

  async function changeArchive() {
    more.current?.focus();
    setMenuOpen(false);
    const result = await setEventStatusAction(event.id, archived ? "restore" : "archived");
    if (!result.ok) return showToast(result.error);
    await reload();
    showToast(archived ? "Event restored." : "Event archived.");
  }

  return (
    <section ref={workspace} className="pe-conversation" aria-label="Event workspace">
      <header className="pe-conversation-bar">
        <div className="pe-conversation-bar-inner">
          <Link href="/my-events" className="pe-conversation-back" aria-label="Back to My Events" title="My Events">
            <ArrowLeft size={17} aria-hidden="true" /><span>My Events</span>
          </Link>
          <h1 className="pe-conversation-title">
            <button type="button" onClick={() => setPanel("rename")} title={event.title} aria-label={`Rename event: ${event.title}`}>
              <span dir="auto">{event.title}</span>
            </button>
            <PeBetaBadge />
          </h1>
          <div className="pe-conversation-actions">
            <PeSaveStatus state={saveState} compact />
            <button type="button" className="pe-toolbar-action pe-toolbar-progress" aria-haspopup="dialog"
              aria-label={`View Progress, ${progress.percent}% complete`} title="View Progress" onClick={() => setPanel("journey")}>
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
                <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeOpacity=".2" strokeWidth="2" />
                <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
                  pathLength="100" strokeDasharray={`${progress.percent} 100`} transform="rotate(-90 12 12)" />
              </svg>
              <span>View Progress</span>
            </button>
            <button type="button" className="pe-toolbar-action" aria-haspopup="dialog" aria-label="Event Details" title="Event Details" onClick={() => setPanel("details")}>
              <Settings2 size={18} aria-hidden="true" />
            </button>
            <div className="pe-menu-wrap" ref={menu} onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) setMenuOpen(false);
            }} onKeyDown={(e) => {
              if (e.key === "Escape" && menuOpen) {
                e.stopPropagation();
                setMenuOpen(false);
                more.current?.focus();
              }
            }}>
              <button type="button" ref={more} className="pe-toolbar-action" aria-label="More options" title="More options"
                aria-expanded={menuOpen} aria-controls={menuOpen ? "pe-workspace-menu" : undefined} onClick={() => setMenuOpen(!menuOpen)}>
                <Ellipsis size={21} aria-hidden="true" />
              </button>
              {menuOpen && <div className="pe-menu" id="pe-workspace-menu">
                <Link data-command href={planHref} onClick={() => setMenuOpen(false)}><FileText size={16} aria-hidden="true" /> View Event Plan</Link>
                <button type="button" onClick={() => command("tasks")}><ListChecks size={16} aria-hidden="true" /> Manage Tasks</button>
                <button type="button" onClick={() => command("export")}><Share size={16} aria-hidden="true" /> Export Event Plan</button>
                <button type="button" onClick={() => command("rename")}><Pencil size={16} aria-hidden="true" /> Rename Event</button>
                <button type="button" onClick={() => void changeArchive()}>
                  {archived ? <ArchiveRestore size={16} aria-hidden="true" /> : <Archive size={16} aria-hidden="true" />}
                  {archived ? "Restore Event" : "Archive Event"}
                </button>
                <button type="button" className="is-danger" onClick={() => command("delete")}><Trash2 size={16} aria-hidden="true" /> Delete Event…</button>
              </div>}
            </div>
          </div>
        </div>
      </header>
      <PeBetaNotice arabic={arabic || isRtlText([event.title, event.description].filter(Boolean).join(" "))} />

      {ai.available ? <PeChat /> : <PeGuided reason={ai.reason} />}

      <PeEventDetails open={panel === "details"} onClose={closePanel} onTasks={() => setPanel("tasks")} />
      {panel === "journey" && <PeDialog open onClose={closePanel} title="Your Planning Journey">
        <div className="pe-journey-overview">
          <p><strong>{progress.percent}%</strong><span>{progress.completedStages} of {STAGES.length} stages complete</span></p>
          <PeProgressBar percent={progress.percent} label="Overall progress" compact />
        </div>
        <ol className="pe-timeline" aria-label="Planning stages">
          {STAGES.map((stage, i) => {
            const state = progress.stages[i];
            const current = stage.key === event.currentStage;
            return (
              <li key={stage.key} className={current ? "is-current" : undefined}>
                <button type="button" aria-current={current ? "step" : undefined} onClick={() => chooseStage(stage.key)}>
                  <span className="pe-timeline-marker" aria-hidden="true">{state.state === "complete" ? <Check size={14} /> : stage.number}</span>
                  <span>{stage.label}<small>{current ? "Current stage · " : ""}{state.state === "complete" ? "Complete" : `${state.satisfied}/${state.total} complete`}</small></span>
                </button>
              </li>
            );
          })}
        </ol>
        <PeReviewCard />
        <PeNextStep />
      </PeDialog>}
      {panel === "tasks" && <PeDialog open onClose={closePanel} title="Manage Tasks"><PeTasksView /></PeDialog>}
      {panel === "export" && <PeDialog open onClose={closePanel} title="Export Event Plan">
        <p className="pe-dialog-desc" dir="auto">{event.title}</p>
        <PeReviewCard tone="warning" />
        <PePlanPrintActions event={event} tasks={tasks} printHref={planHref} />
      </PeDialog>}
      <RenameDialog event={panel === "rename" ? event : null} onClose={closePanel} onSaved={() => {
        void reload();
        showToast("Event renamed.");
      }} />
      <PeLeaveGuard />
      <DeleteDialog event={panel === "delete" ? event : null} onClose={closePanel} onDeleted={() => router.push("/my-events")} />
    </section>
  );
}
