import Image from "next/image";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { PROGRAM_LANDING } from "@/lib/program-library/collections";
import { PlHashForward } from "./pl-hash-forward";

/* The /program landing's two entry cards (PL1-B), from the approved
   prototype's journey cards: a photo beside the title, summary and an Explore
   link. Guides & Templates opens the Program toolkit exactly as it was
   (/program/guides); Program Library opens the new library. */

const CARDS = [PROGRAM_LANDING.guides, PROGRAM_LANDING.library];

export function PlLanding() {
  return (
    <section className="pl pl-landing">
      <PlHashForward />
      <ul className="pl-program-grid" role="list">
        {CARDS.map((card) => (
          <li key={card.href} className="pl-journey">
            <span className="pl-journey-media" aria-hidden="true">
              <Image src={card.image} alt="" fill sizes="(max-width: 760px) 40vw, 220px" />
            </span>
            <div className="pl-journey-copy">
              <h2>{card.title}</h2>
              <p>{card.summary}</p>
              <div className="pl-journey-actions">
                <Link
                  href={card.href}
                  className="pl-journey-link"
                  aria-label={`${PROGRAM_LANDING.explore} · ${card.title}`}
                >
                  {PROGRAM_LANDING.explore}
                  <ArrowRight className="pl-icon" aria-hidden="true" />
                </Link>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
