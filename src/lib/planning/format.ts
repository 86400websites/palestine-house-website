/* Display formatting for event planning (EP1). Pure, locale en-GB to match
   the rest of the site. Every formatter returns null for a missing value so
   the UI can say "Not decided yet" instead of inventing one. */

const EVENT_TYPES: Record<string, [string, string]> = {
  supper_club: ["Supper club", "نادي العشاء"],
  cultural_evening: ["Cultural evening", "أمسية ثقافية"],
  community_dinner: ["Community dinner", "عشاء مجتمعي"],
  film_screening: ["Film screening", "عرض فيلم"],
  music_night: ["Music night", "أمسية موسيقية"],
  workshop: ["Workshop", "ورشة عمل"],
  exhibition: ["Exhibition", "معرض"],
  talk: ["Talk", "محاضرة"],
};

export function formatEventType(value: string | null, arabic = false): string | null {
  if (!value) return null;
  const known = EVENT_TYPES[value];
  if (known) return known[arabic ? 1 : 0];
  return /^[a-z]+(?:_[a-z]+)+$/.test(value) ? value.replaceAll("_", " ").replace(/^\p{L}/u, (letter) => letter.toUpperCase()) : value;
}

export function formatEventDate(date: string | null, arabic = false): string | null {
  if (!date) return null;
  const d = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat(arabic ? "ar-u-nu-latn" : "en-GB", {
    weekday: "short",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(d);
}

export function formatTimeRange(start: string | null, end: string | null): string | null {
  if (!start && !end) return null;
  if (start && end) return `${start}–${end}`;
  return start ? `From ${start}` : `Until ${end}`;
}

export function formatMoney(amount: number | null, currency: string | null): string | null {
  if (amount === null || amount === undefined) return null;
  if (!currency) return amount.toLocaleString("en-GB");
  try {
    return new Intl.NumberFormat("en-GB", {
      style: "currency",
      currency,
      maximumFractionDigits: amount % 1 === 0 ? 0 : 2,
    }).format(amount);
  } catch {
    return `${amount.toLocaleString("en-GB")} ${currency}`;
  }
}

export function formatUpdated(iso: string, now: Date = new Date()): string {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return "";
  const minutes = Math.round((now.getTime() - then.getTime()) / 60000);
  if (minutes < 1) return "Updated just now";
  if (minutes < 60) return `Updated ${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `Updated ${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return "Updated yesterday";
  if (days < 7) return `Updated ${days} days ago`;
  return `Updated ${new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(then)}`;
}

/* True when the text is mostly Arabic-script, for message direction. The UI
   also sets dir="auto"; this decides alignment of the bubble itself. */
export function isRtlText(text: string): boolean {
  const letters = text.replace(/[\s\d\p{P}\p{S}]/gu, "");
  if (!letters) return false;
  const rtl = (letters.match(/[֐-ࣿיִ-﷿ﹰ-﻿]/g) ?? []).length;
  return rtl / letters.length > 0.4;
}
