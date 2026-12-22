import Image from "next/image";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { StarMark } from "@/components/shared/ornament";
import { getLatestActiveEvent } from "@/lib/planning/queries";

export async function PeDashboardSection() {
  const latest = await getLatestActiveEvent();
  return (
    <section className="pe-dash" aria-labelledby="pe-dash-title">
      <div className="pw-container">
        <div className="pe-editorial-banner">
          <div className="pe-editorial-copy">
            <p className="pe-editorial-label"><StarMark /> Event Planner</p>
            <h2 id="pe-dash-title">Bring your event to life.</h2>
            <p>From a simple idea to a meaningful gathering, we’ll help you think through every detail.</p>
            <div className="pe-editorial-actions">
              <Link href="/my-events/new" className="pe-btn pe-btn--primary">Plan an Event <ArrowRight size={16} aria-hidden="true" /></Link>
              <Link href="/my-events" className="pe-link-button">My Events</Link>
            </div>
            {latest && (
              <Link href={`/my-events/${latest.event.id}`} className="pe-continuation">
                <span>Continue planning</span><strong dir="auto">{latest.event.title}</strong><ArrowRight size={15} aria-hidden="true" />
              </Link>
            )}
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
