# EP1 — Proposed Privacy Policy changes (FOR REVIEW — NOT PUBLISHED)

> **Status: draft for the owner and, if you use one, your legal adviser.** `/privacy` has **not** been changed. Per `CLAUDE.md` it is the owner's `Privacy_Policy.md` word for word, and `scripts/verify-public-copy.ts` compares the page with the delivered file. So any change must come from the owner's document, not from this draft. This draft only describes what the Event Planning Assistant actually does, so the owner can decide on wording.

## What the feature does with information (facts, for drafting)

- **Stored privately in Supabase**, readable only by the partner who owns them (enforced in the database): event details, the plan, tasks, the planning conversation, and an AI-consent record (version + timestamp). AI-usage ledger rows hold no content: ids, status and timestamps, deleted after 3 days.
- **Sent to Google (Gemini API), only when live AI is enabled, only after the partner consents, and only from eligible countries:** the partner's latest message, a compact summary of that event's saved plan, and up to 12 recent messages from that event. Emails, phone numbers, card numbers, IBANs and passwords are removed first. **Never sent:** the partner's name, email, account id, the event id, other events, or any protected guide, template, storage path or download link.
- **Google's unpaid service:** content may be used to improve Google's products and may be read by human reviewers (Gemini API Additional Terms). Live AI is not offered in the UK, EEA or Switzerland.
- **Deletion:** a partner can delete an event at any time, which removes its conversation, tasks and plan. Consent can be withdrawn (the AI is then not used for that account).
- **Not offered to under-18s.**

## Suggested additional paragraphs (to adapt into the owner's own words)

> **Event planning on the Community Platform.** If you use the event planning tools, the events, plans, tasks and conversations you create are saved to your account so you can return to them. Only you can see them. You can delete an event, with everything saved with it, at any time.
>
> **AI assistance.** Where the AI event assistant is available, it is provided using Google's Gemini API. Before you first use it, we ask for your agreement. When you use it, your message, a short summary of that event's plan and your recent messages in that event are sent to Google to generate a reply. We do not send your name, email address or account details, and we remove email addresses, phone numbers, payment details and passwords automatically. The assistant uses Google's free service: Google may use this content to improve its products, and it may be reviewed by people at Google, so please do not include personal, sensitive or confidential information. The assistant is for adults and is not offered in the United Kingdom, the European Economic Area or Switzerland.

## Points for the owner or legal adviser to decide

1. Whether the Privacy Policy should name Google as a provider (the current policy says "service providers who help operate the website").
2. Retention: events persist until the partner deletes them. Decide whether to state a retention period, or to add automatic deletion of long-inactive events (not implemented).
3. Whether consent should be per event rather than per account (currently per account, versioned as `2026-12`; changing `AI_CONSENT_VERSION` in `src/lib/planning/ai/config.ts` asks everyone again).
4. Whether account deletion requests (handled via `/contact` today) should explicitly include planning data. It is deleted automatically when the auth user is deleted (`on delete cascade`).
