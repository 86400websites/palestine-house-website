/* Data minimisation before text leaves for the AI provider (EP1).

   The partner's own words are stored privately in Supabase exactly as typed.
   Only a redacted copy is ever sent to the model: e-mail addresses, phone
   numbers, payment-card numbers, IBANs and anything labelled as a password or
   code are replaced with a neutral marker. The UI also warns before sending
   (detectSensitive), so the partner can edit first; this is the server-side
   backstop, never the only line.

   Deliberately conservative: it must not eat budgets ("£500"), dates
   ("2026-12-12"), times or attendance numbers. */

export type SensitiveKind = "email" | "phone" | "card" | "iban" | "secret";

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// International (+44 7700 900123, 0044 …) or national with a leading 0 and
// 10–11 digits overall (07700 900123, 020 7946 0958).
const PHONE_INTL = /(?:\+|\b00)\d(?:[\s().-]?\d){7,14}\b/g;
const PHONE_NATIONAL = /\b0\d(?:[\s.-]?\d){8,10}\b/g;
const CARD = /\b\d(?:[ -]?\d){12,18}\b/g;
const IBAN = /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){2,7}(?:\s?[A-Z0-9]{1,4})?\b/g;
const SECRET =
  /\b(password|passcode|passwd|pin|otp|api[ _-]?key|secret|token|كلمة السر|كلمة المرور)\b\s*(?:is|=|:)?\s*\S+/gi;

const MARKER: Record<SensitiveKind, string> = {
  email: "[email removed]",
  phone: "[phone number removed]",
  card: "[card number removed]",
  iban: "[bank details removed]",
  secret: "[private credential removed]",
};

function luhn(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

export function redactSensitive(input: string): { text: string; removed: SensitiveKind[] } {
  const removed = new Set<SensitiveKind>();
  let text = input;

  text = text.replace(SECRET, (m, label: string) => {
    removed.add("secret");
    return `${label} ${MARKER.secret}`;
  });
  text = text.replace(EMAIL, () => {
    removed.add("email");
    return MARKER.email;
  });
  text = text.replace(IBAN, () => {
    removed.add("iban");
    return MARKER.iban;
  });
  text = text.replace(CARD, (m) => {
    const digits = m.replace(/\D/g, "");
    if (digits.length >= 13 && digits.length <= 19 && luhn(digits)) {
      removed.add("card");
      return MARKER.card;
    }
    return m;
  });
  text = text.replace(PHONE_INTL, () => {
    removed.add("phone");
    return MARKER.phone;
  });
  text = text.replace(PHONE_NATIONAL, () => {
    removed.add("phone");
    return MARKER.phone;
  });

  return { text, removed: [...removed] };
}

/* Client-side pre-send check: which kinds would be removed. */
export function detectSensitive(input: string): SensitiveKind[] {
  return redactSensitive(input).removed;
}

export const SENSITIVE_LABELS: Record<SensitiveKind, string> = {
  email: "an email address",
  phone: "a phone number",
  card: "a card number",
  iban: "bank details",
  secret: "a password or code",
};
