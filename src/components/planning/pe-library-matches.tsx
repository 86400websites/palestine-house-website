"use client";

import * as React from "react";
import { BookOpen } from "lucide-react";
import { acceptCatalogueAction, reloadEventAction } from "@/lib/planning/actions";
import { COLLECTION_LABELS } from "@/lib/planning/catalogue";
import type { CatalogueMatch } from "@/lib/planning/types";
import { usePwToast } from "@/components/workspace-v2/pw-toast";
import { useWorkspace } from "./pe-workspace-context";

/* Program Library records that match the conversation (F14). One card per
   record, one action per card, and one way to put them aside. Titles and
   descriptions come from the Library; the server reads them again on save. */

export function PeLibraryMatches({ matches, arabic, onDone }: { matches: readonly CatalogueMatch[]; arabic: boolean; onDone: () => void }) {
  const { event, applyBundle, queue } = useWorkspace();
  const { showToast } = usePwToast();
  const [busy, setBusy] = React.useState<string | null>(null);
  const t = (en: string, ar: string) => (arabic ? ar : en);
  const saved = new Set((event.acceptedResources ?? []).map((r) => r.id));
  const left = matches.filter((m) => !saved.has(m.id));

  async function add(item: CatalogueMatch) {
    setBusy(item.id);
    try {
      if (!(await queue.flush())) return showToast(t("Finish saving your other changes first.", "احفظوا التغييرات الأخرى أولاً."));
      let result = await acceptCatalogueAction(event.id, event.version, [item.id]);
      if (!result.ok && result.code === "conflict") {
        // Adding a resource replaces nothing, so a newer plan is no obstacle.
        const fresh = await reloadEventAction(event.id);
        if (fresh.ok) {
          applyBundle(fresh.data);
          if (fresh.data.event.acceptedResources?.some((r) => r.id === item.id)) return;
          result = await acceptCatalogueAction(event.id, fresh.data.event.version, [item.id]);
        }
      }
      if (!result.ok) return showToast(result.error);
      applyBundle(result.data);
      showToast(t("Added to your plan’s resources.", "أُضيف إلى موارد خطتكم."));
      if (left.length <= 1) onDone();
    } catch {
      showToast(t("We couldn't reach the server. Try again.", "تعذر الاتصال بالخادم. حاولوا مرة أخرى."));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="pe-notice pe-matches" dir={arabic ? "rtl" : undefined} aria-label={t("Program Library matches", "نتائج من مكتبة البرامج")}>
      <h3><BookOpen size={16} aria-hidden="true" /> {t("From the Palestine House Program Library", "من مكتبة برامج بيت فلسطين")}</h3>
      <ul>
        {matches.map((m) => {
          const kind = COLLECTION_LABELS[m.collection];
          return (
            <li key={m.id} className="pe-match">
              <div className="pe-match-text">
                <p className="pe-match-tags">
                  <span className="pe-tag">{kind ? (arabic ? kind.ar : kind.en) : m.collection}</span>
                  <span className={`pe-tag ${m.sample ? "pe-tag--sample" : "pe-tag--verified"}`}>{m.sample ? t("Sample entry", "مثال تجريبي") : t("Library record", "سجل في المكتبة")}</span>
                </p>
                <h4 dir="auto">{m.title}</h4>
                {(m.description || m.category) && <p dir="auto" className="pe-muted">{m.description || m.category}</p>}
                <p className="pe-small">{m.sample ? t("For illustration only. It isn’t a real resource to book.", "للتوضيح فقط، وليس مورداً حقيقياً للحجز.") : t("Confirm availability and rights before you announce it.", "أكّدوا التوفر والحقوق قبل الإعلان عنه.")}</p>
              </div>
              {saved.has(m.id)
                ? <span className="pe-match-saved">{t("In your plan", "في خطتكم")}</span>
                : <button type="button" className="pe-btn pe-btn--secondary pe-btn--small" disabled={busy !== null} aria-label={t(`Add ${m.title} to plan`, `إضافة ${m.title} إلى الخطة`)} onClick={() => void add(m)}>{busy === m.id ? t("Adding…", "جارٍ الإضافة…") : t("Add to plan", "إضافة إلى الخطة")}</button>}
            </li>
          );
        })}
      </ul>
      <button type="button" className="pe-link-button" disabled={busy !== null} onClick={onDone}>{t("Dismiss these matches", "تجاهل هذه النتائج")}</button>
    </section>
  );
}
