/* Fixed, user-facing copy for event planning (EP1). Kept apart from
   ai/system-instruction.ts so client components can import it without the
   system instruction ever being bundled for the browser. */

export const DARB_NAME = "Darb | درب";

export const ASSISTANT_GREETING =
  "I’m Darb, your event planning companion. Let’s turn your idea into a meaningful gathering.";

export const AI_CONSENT_POINTS = {
  what:
    "When you use Darb, your message, a short summary of this event's saved plan and your most recent messages in this event are sent to Google's Gemini API to generate a reply.",
  notSent:
    "Your name, email address and account details are not sent. Email addresses, phone numbers, card numbers, bank details and passwords are removed automatically before anything is sent.",
  unpaid:
    "This assistant uses Google's free (unpaid) Gemini service. Under Google's terms, content sent to unpaid services may be used to improve Google's products and may be read by human reviewers, so please don't share anything sensitive, confidential or personal.",
  avoid: [
    "personal contact details",
    "private attendee lists",
    "confidential information",
    "sensitive personal information",
    "payment information",
    "passwords or credentials",
  ],
  saved:
    "Your events and conversations are saved privately to your Palestine House account. You can delete an event, with its conversation, tasks and plan, at any time.",
  eligibility:
    "The assistant is for adults (18+).",
} as const;
