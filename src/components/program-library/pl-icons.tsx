import { Clapperboard, Images, Mic, Palette, UsersRound, type LucideIcon } from "lucide-react";
import type { PlCollection } from "@/lib/program-library/collections";

/* Program Library icons (PL1). The collection icons are the prototype's own
   Lucide set. The three social marks are drawn here from the prototype's
   symbols because lucide-react no longer ships brand icons, and a new icon
   dependency for three glyphs would not earn its place. Decorative only: the
   link around each icon carries its accessible name. */

export const COLLECTION_ICON: Record<PlCollection, LucideIcon> = {
  films: Clapperboard,
  exhibitions: Images,
  artists: Palette,
  speakers: Mic,
  others: UsersRound,
};

type IconProps = { className?: string };

export function InstagramIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="18" height="18" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function FacebookIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M22 12a10 10 0 1 0-11.6 9.87v-7H8v-2.9h2.4V9.8c0-2.5 1.47-3.9 3.74-3.9 1.08 0 2.23.2 2.23.2v2.47h-1.25c-1.23 0-1.62.77-1.62 1.56V12h2.76l-.44 2.87H13.5v7A10 10 0 0 0 22 12Z"
      />
    </svg>
  );
}

export function YoutubeIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M1 12C1 4.6 2 4.5 12 4.5S23 4.6 23 12s-1 7.5-11 7.5S1 19.4 1 12Zm9-3.5v7l6-3.5Z"
      />
    </svg>
  );
}
