import { Download, ExternalLink, FileText, Globe2, Mail } from "lucide-react";
import type { PlEntry } from "@/lib/program-library/types";
import { FacebookIcon, InstagramIcon, YoutubeIcon } from "./pl-icons";

/* The pieces of one entry that the directory row and the details dialog both
   show (PL1), with the prototype's labels and accessible names. Every link
   here is either a gated same-origin route (/api/program-library/…), a
   mailto:/tel: link, or an HTTPS link the data layer has already re-checked.
   Nothing renders for a channel the entry does not have. */

const NEW_TAB = " (opens in a new tab)";

/* tel: wants digits and a leading +, nothing else. */
export function telHref(mobile: string): string {
  const trimmed = mobile.trim();
  return `tel:${trimmed.startsWith("+") ? "+" : ""}${trimmed.replace(/\D/g, "")}`;
}

/* An address kept readable in mailto: — encoded, with the @ left as is. */
export function mailHref(email: string): string {
  return `mailto:${encodeURIComponent(email.trim()).replace(/%40/g, "@")}`;
}

type Network = {
  key: "instagramUrl" | "facebookUrl" | "youtubeUrl" | "websiteUrl";
  name: string;
  Icon: (p: { className?: string }) => React.ReactElement;
};

const NETWORKS: Network[] = [
  { key: "instagramUrl", name: "Instagram", Icon: InstagramIcon },
  { key: "facebookUrl", name: "Facebook", Icon: FacebookIcon },
  { key: "youtubeUrl", name: "YouTube", Icon: YoutubeIcon },
  {
    key: "websiteUrl",
    name: "Website",
    Icon: ({ className }) => <Globe2 className={className} aria-hidden="true" />,
  },
];

/* How a contact is shown in the "Contact details" column when there is no
   city or phone: the email, or else a short handle for the first link. */
export function contactHandle(entry: PlEntry): string | null {
  for (const n of NETWORKS) {
    const url = entry[n.key];
    if (!url) continue;
    try {
      const u = new URL(url);
      if (n.key === "websiteUrl") return u.hostname.replace(/^www\./, "");
      if (n.key === "instagramUrl") {
        const slug = u.pathname.split("/").filter(Boolean)[0];
        return slug ? `@${slug}` : n.name;
      }
      return n.name;
    } catch {
      return n.name;
    }
  }
  return null;
}

export function PlNetworks({ entry }: { entry: PlEntry }) {
  const links = NETWORKS.filter((n) => entry[n.key]);
  if (!entry.email && links.length === 0) return null;
  return (
    <div className="pl-networks">
      {entry.email ? (
        <a
          href={mailHref(entry.email)}
          className="is-mail"
          aria-label={`Email ${entry.title}`}
          title={entry.email}
        >
          <Mail className="pl-icon" aria-hidden="true" />
        </a>
      ) : null}
      {links.map((n) => (
        <a
          key={n.key}
          href={entry[n.key] as string}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`${n.name} · ${entry.title}`}
          title={`${n.name} · ${entry.title}`}
        >
          <n.Icon className="pl-icon" />
        </a>
      ))}
    </div>
  );
}

export function PlPhone({ mobile }: { mobile: string }) {
  return (
    <a href={telHref(mobile)} className="pl-phone" dir="ltr">
      {mobile}
    </a>
  );
}

/* The primary action for a film or an exhibition, or null when there is
   nothing to offer. */
export function PlPrimaryAction({ entry }: { entry: PlEntry }) {
  if (entry.collection === "films") {
    if (entry.source === "link" && entry.externalUrl) {
      return (
        <a
          className="pl-btn"
          href={entry.externalUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Open film · ${entry.title}${NEW_TAB}`}
        >
          <ExternalLink className="pl-icon" aria-hidden="true" />
          Open film
        </a>
      );
    }
    if (entry.fileUrl) {
      return (
        <a className="pl-btn" href={entry.fileUrl} aria-label={`Download film · ${entry.title}`}>
          <Download className="pl-icon" aria-hidden="true" />
          Download film
        </a>
      );
    }
    return null;
  }
  if (entry.collection === "exhibitions") {
    if (entry.source === "link" && entry.externalUrl) {
      return (
        <a
          className="pl-btn"
          href={entry.externalUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Open exhibition · ${entry.title}${NEW_TAB}`}
        >
          <ExternalLink className="pl-icon" aria-hidden="true" />
          Open exhibition
        </a>
      );
    }
    if (entry.fileUrl) {
      const zip = entry.fileExt === "zip";
      const label = zip ? "Download ZIP" : "Download PDF";
      return (
        <a className="pl-btn" href={entry.fileUrl} aria-label={`${label} · ${entry.title}`}>
          <Download className="pl-icon" aria-hidden="true" />
          {label}
        </a>
      );
    }
  }
  return null;
}

export function PlPromoLink({ entry }: { entry: PlEntry }) {
  if (!entry.promoUrl) return null;
  return (
    <a
      className="pl-outline"
      href={entry.promoUrl}
      aria-label={`Download promo guide · ${entry.title}`}
    >
      <FileText className="pl-icon" aria-hidden="true" />
      Promo guide
    </a>
  );
}

/* The info column / facts line. */
export function infoFacts(entry: PlEntry): string[] {
  if (entry.collection === "films") {
    return entry.durationMinutes ? [`${entry.durationMinutes} min`] : [];
  }
  if (entry.collection === "exhibitions") {
    if (entry.source === "link") return ["On provider site"];
    const parts: string[] = [];
    if (entry.panels) parts.push(`${entry.panels} panels`);
    if (entry.spaceNeeded) parts.push(entry.spaceNeeded);
    return parts.length ? [parts.join(" · ")] : [];
  }
  return entry.city ? [entry.city] : [];
}

export function subtitleOf(entry: PlEntry): string | null {
  if (entry.collection === "films" || entry.collection === "exhibitions") {
    const parts = [entry.category, entry.creator].filter(Boolean);
    return parts.length ? parts.join(" · ") : null;
  }
  return entry.category;
}
