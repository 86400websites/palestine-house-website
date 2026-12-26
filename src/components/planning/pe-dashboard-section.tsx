import Image from "next/image";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { StarMark } from "@/components/shared/ornament";
import { betaEntryUrl } from "@/lib/planning/beta";
import { PeBetaBadge } from "./pe-beta";

export async function PeDashboardSection() {
  const betaUrl = betaEntryUrl();
  if (!betaUrl) return null;
  return (
    <section className="pe-dash" aria-labelledby="pe-dash-title">
      <div className="pw-container">
        <div className="pe-editorial-banner">
          <div className="pe-editorial-copy">
            <p className="pe-editorial-label"><StarMark /> Event Planner <PeBetaBadge /></p>
            <h2 id="pe-dash-title">Bring your event to life.</h2>
            <p>From a simple idea to a meaningful gathering, we’ll help you think through every detail.</p>
            <div className="pe-editorial-actions">
              <Link href={betaUrl} className="pe-btn pe-btn--primary">Open Darb Beta <ArrowRight size={16} aria-hidden="true" /></Link>
            </div>
          </div>
          <div className="pe-editorial-photo">
            <Image src="/assets/photos/ph-photo-embassy-community-4.jpg" fill sizes="(max-width: 680px) 90vw, 46vw"
              alt="Guests gathered over food and conversation at Palestine House" />
          </div>
        </div>
      </div>
    </section>
  );
}
