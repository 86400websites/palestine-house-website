/* The seven-stage planning journey (EP1).

   The stages are guidance, never a gate: a partner can open any stage at any
   time, and the assistant uses whatever arrives, in any order. This module is
   pure data + pure functions so the client, the server, the guided fallback
   and the unit tests all share one definition.

   RESOURCE LINKS. Each stage points at existing Palestine House guides. Every
   href below is a real, verified route in this repo: the Simple Guide reader at
   /{section}/{topic}/guide (src/app/(platform)/{section}/[topic]/guide), with
   the topic SLUGS taken from migration 0030's manifest — CR1 changed titles,
   never slugs (CLAUDE.md), so the TITLES here are the CR1 ones from
   src/app/focus-areas/page.tsx. The reader runs its own approval gate, so a
   link never bypasses access control. Only the route and title are ever used:
   no guide body, template, storage path or signed URL is read here, and none
   of it is ever sent to the AI provider. */

export const STAGE_KEYS = [
  "idea",
  "audience",
  "logistics",
  "people",
  "promotion",
  "event_day",
  "follow_up",
] as const;

export type StageKey = (typeof STAGE_KEYS)[number];

export type FactKey =
  | "title"
  | "category"
  | "description"
  | "purpose"
  | "audience"
  | "expected_attendance"
  | "budget_amount"
  | "currency"
  | "event_date"
  | "start_time"
  | "end_time"
  | "timezone"
  | "venue"
  | "location"
  | "languages"
  | "accessibility";

export const FACT_KEYS: readonly FactKey[] = [
  "title",
  "category",
  "description",
  "purpose",
  "audience",
  "expected_attendance",
  "budget_amount",
  "currency",
  "event_date",
  "start_time",
  "end_time",
  "timezone",
  "venue",
  "location",
  "languages",
  "accessibility",
];

export type PlanSectionKey =
  | "budget_breakdown"
  | "logistics"
  | "team"
  | "programme"
  | "promotion"
  | "event_day"
  | "evaluation"
  | "notes";

export const PLAN_SECTION_KEYS: readonly PlanSectionKey[] = [
  "budget_breakdown",
  "logistics",
  "team",
  "programme",
  "promotion",
  "event_day",
  "evaluation",
  "notes",
];

export const PLAN_SECTION_LABELS: Record<PlanSectionKey, string> = {
  budget_breakdown: "Budget breakdown",
  logistics: "Venue and logistics",
  team: "Team responsibilities",
  programme: "Programme",
  promotion: "Promotion plan",
  event_day: "Event-day schedule",
  evaluation: "Post-event evaluation",
  notes: "Other notes",
};

export const FACT_LABELS: Record<FactKey, string> = {
  title: "Event title",
  category: "Type of event",
  description: "Description",
  purpose: "Purpose",
  audience: "Audience",
  expected_attendance: "Expected attendance",
  budget_amount: "Budget",
  currency: "Currency",
  event_date: "Date",
  start_time: "Start time",
  end_time: "Finish time",
  timezone: "Time zone",
  venue: "Venue",
  location: "Location",
  languages: "Languages",
  accessibility: "Accessibility",
};

export type ResourceLink = { title: string; href: string; why: string };

/* Verified internal routes only (see the header comment). */
export const RESOURCES = {
  planCalendar: {
    title: "Plan the Programming Calendar",
    href: "/program/plan-the-calendar/guide",
    why: "Place this event inside a calendar your team can deliver.",
  },
  planEvent: {
    title: "Plan an Event",
    href: "/program/plan-an-event/guide",
    why: "Preparation, event-day delivery and follow-up, kept separate.",
  },
  artists: {
    title: "Work with Artists and Speakers",
    href: "/program/work-with-artists-and-speakers/guide",
    why: "Clear arrangements and care for contributors.",
  },
  promote: {
    title: "Promote the Event",
    href: "/program/promote-the-event/guide",
    why: "An accurate invitation, with the copy template and social layouts.",
  },
  learn: {
    title: "Learn from the Event",
    href: "/program/learn-the-event/guide",
    why: "A short review that makes the next event better.",
  },
  network: {
    title: "Connect with the Wider Palestine House Network",
    href: "/program/connect-to-the-wider-palestine-house-network/guide",
    why: "Find artists, optional providers and House-to-House collaborations.",
  },
  finances: {
    title: "Plan the Finances",
    href: "/setup/plan-the-money/guide",
    why: "Work through costs and income with a worked example.",
  },
  space: {
    title: "Find and Prepare the Space",
    href: "/setup/find-and-prepare-the-space/guide",
    why: "Compare spaces against your community, programme and budget.",
  },
  fundraising: {
    title: "Manage Sponsorship and Fundraising",
    href: "/support/sponsorship-fundraising/guide",
    why: "Explore relevant funding and keep commitments clear.",
  },
  marketing: {
    title: "Manage Marketing",
    href: "/support/marketing/guide",
    why: "Help people discover the event and come back.",
  },
  partnerships: {
    title: "Build Partnerships",
    href: "/support/partnerships/guide",
    why: "A few practical relationships that help both sides.",
  },
  members: {
    title: "Manage Members and Visitors",
    href: "/operate/members-and-visitors/guide",
    why: "Welcome people well and make it easy to stay connected.",
  },
} as const satisfies Record<string, ResourceLink>;

export type GuidedInput = "text" | "longtext" | "number" | "money" | "date" | "time";

/* One guided question. `field` saves into a structured fact, `plan` into a
   plan section, `task` into the checklist. Exactly one of them is set. */
export type GuidedQuestion = {
  id: string;
  prompt: string;
  hint?: string;
  input: GuidedInput;
  field?: FactKey;
  plan?: PlanSectionKey;
};

export type StageDefinition = {
  key: StageKey;
  number: number;
  label: string;
  short: string;
  /* What the assistant explores here (also shown in guided mode). */
  explores: readonly string[];
  /* Facts and plan sections whose presence counts toward this stage's
     progress. Progress is computed from these — never invented. */
  facts: readonly FactKey[];
  planSections: readonly PlanSectionKey[];
  questions: readonly GuidedQuestion[];
  /* Checklist starters offered (not auto-added) in guided mode. */
  checklist: readonly string[];
  resources: readonly ResourceLink[];
  suggestions: readonly string[];
};

export const STAGES: readonly StageDefinition[] = [
  {
    key: "idea",
    number: 1,
    label: "Idea & purpose",
    short: "What the event is and why it matters.",
    explores: [
      "The concept and type of event",
      "Its main objective and cultural significance",
      "What guests should experience",
      "What success would look like",
    ],
    facts: ["title", "category", "description", "purpose"],
    planSections: [],
    questions: [
      { id: "idea-description", prompt: "In a sentence or two, what are you imagining?", input: "longtext", field: "description", hint: "A rough idea is enough." },
      { id: "idea-category", prompt: "What kind of event is it?", input: "text", field: "category", hint: "For example: a cultural evening, a film screening, a workshop, a supper club." },
      { id: "idea-purpose", prompt: "Why does this event matter to you and your community?", input: "longtext", field: "purpose" },
      { id: "idea-title", prompt: "Do you have a working title?", input: "text", field: "title", hint: "You can change it any time." },
    ],
    checklist: ["Write the event idea in one sentence", "Agree what success would look like"],
    resources: [RESOURCES.planEvent, RESOURCES.planCalendar],
    suggestions: [
      "Help me shape my idea",
      "Suggest a few event ideas",
      "What would make this meaningful?",
    ],
  },
  {
    key: "audience",
    number: 2,
    label: "Audience",
    short: "Who it is for and how they will feel welcome.",
    explores: [
      "Who the event is for",
      "Expected attendance",
      "Languages and accessibility",
      "First-time visitors and the guest experience",
    ],
    facts: ["audience", "expected_attendance", "languages", "accessibility"],
    planSections: [],
    questions: [
      { id: "aud-who", prompt: "Who would you most like to welcome?", input: "longtext", field: "audience", hint: "Families, students, neighbours, first-time visitors…" },
      { id: "aud-count", prompt: "Roughly how many guests do you expect?", input: "number", field: "expected_attendance" },
      { id: "aud-lang", prompt: "Which languages will the event use?", input: "text", field: "languages", hint: "For example: English and Arabic." },
      { id: "aud-access", prompt: "What would help everyone take part comfortably?", input: "longtext", field: "accessibility", hint: "Step-free access, seating, quiet space, translation…" },
    ],
    checklist: ["Check the venue is accessible", "Decide which languages to use on the day"],
    resources: [RESOURCES.members, RESOURCES.marketing],
    suggestions: [
      "Who should I invite?",
      "How do I welcome first-time visitors?",
      "Make it accessible on a small budget",
    ],
  },
  {
    key: "logistics",
    number: 3,
    label: "Budget & logistics",
    short: "Money, date, venue and the practical details.",
    explores: [
      "Budget, currency and expected costs",
      "Funding opportunities",
      "Date, times and time zone",
      "Venue, capacity, seating and equipment",
      "Food, refreshments and backup plans",
    ],
    facts: ["budget_amount", "currency", "event_date", "start_time", "end_time", "venue", "location"],
    planSections: ["budget_breakdown", "logistics"],
    questions: [
      { id: "log-budget", prompt: "What budget do you have to work with?", input: "money", field: "budget_amount", hint: "An estimate is fine." },
      { id: "log-date", prompt: "Do you have a date in mind?", input: "date", field: "event_date" },
      { id: "log-start", prompt: "What time would it start?", input: "time", field: "start_time" },
      { id: "log-end", prompt: "And roughly when would it finish?", input: "time", field: "end_time" },
      { id: "log-venue", prompt: "Where could it take place?", input: "text", field: "venue", hint: "A venue name, or the kind of space you need." },
      { id: "log-location", prompt: "Which town or city?", input: "text", field: "location" },
      { id: "log-costs", prompt: "List the main costs you expect.", input: "longtext", plan: "budget_breakdown", hint: "One per line, with an estimate where you have one." },
      { id: "log-practical", prompt: "What will you need on the day — seating, equipment, food, a backup plan?", input: "longtext", plan: "logistics" },
    ],
    checklist: ["Confirm the venue and its capacity", "Write a simple budget", "Plan food and refreshments", "Agree a backup plan"],
    resources: [RESOURCES.finances, RESOURCES.space, RESOURCES.fundraising],
    suggestions: [
      "Help me draft a simple budget",
      "Low-cost venue ideas",
      "What equipment might I need?",
    ],
  },
  {
    key: "people",
    number: 4,
    label: "People & programme",
    short: "Contributors, volunteers and the running order.",
    explores: [
      "Artists, speakers and contributors",
      "Volunteers and team responsibilities",
      "Programme structure",
      "Permissions, equipment and contributor fees",
    ],
    facts: [],
    planSections: ["team", "programme"],
    questions: [
      { id: "ppl-programme", prompt: "What would happen during the event, in order?", input: "longtext", plan: "programme", hint: "Welcome, food, music, a talk, closing…" },
      { id: "ppl-team", prompt: "Who will help, and with what?", input: "longtext", plan: "team", hint: "Names or roles — no contact details needed." },
    ],
    checklist: ["Confirm contributors and what they need", "Agree contributor fees or thank-yous", "Give each volunteer one clear role"],
    resources: [RESOURCES.artists, RESOURCES.network, RESOURCES.partnerships],
    suggestions: [
      "Help me structure the programme",
      "How do I approach an artist?",
      "Volunteer roles for an evening event",
    ],
  },
  {
    key: "promotion",
    number: 5,
    label: "Promotion & invitations",
    short: "How people hear about it and say yes.",
    explores: [
      "Title and description",
      "Invitation drafts and social captions",
      "Registration approach",
      "Communication timeline and reminders",
    ],
    facts: [],
    planSections: ["promotion"],
    questions: [
      { id: "pro-plan", prompt: "How will people hear about the event, and how will they register?", input: "longtext", plan: "promotion" },
    ],
    checklist: ["Write the invitation", "Decide how people register", "Schedule a reminder"],
    resources: [RESOURCES.promote, RESOURCES.marketing],
    suggestions: [
      "Draft an invitation",
      "Write a social media caption",
      "Plan a simple communication timeline",
    ],
  },
  {
    key: "event_day",
    number: 6,
    label: "Event day",
    short: "The schedule, the welcome and the what-ifs.",
    explores: [
      "Setup timeline and guest arrival",
      "Welcome arrangements and transitions",
      "Technical preparation",
      "Contingencies, closing and cleanup",
    ],
    facts: [],
    planSections: ["event_day"],
    questions: [
      { id: "day-schedule", prompt: "Sketch the day from setup to cleanup.", input: "longtext", plan: "event_day", hint: "Times are helpful but not required." },
    ],
    checklist: ["Write the run sheet", "Test sound and equipment", "Brief the team", "Plan cleanup"],
    resources: [RESOURCES.planEvent],
    suggestions: [
      "Build an event-day schedule",
      "What could go wrong, and what then?",
      "How should guests be welcomed?",
    ],
  },
  {
    key: "follow_up",
    number: 7,
    label: "Follow-up & reflection",
    short: "Thank people and learn for next time.",
    explores: [
      "Thank-you messages",
      "Feedback questions",
      "Attendance and budget review",
      "Lessons learned and future events",
    ],
    facts: [],
    planSections: ["evaluation"],
    questions: [
      { id: "fol-review", prompt: "After the event: what went well, and what would you change?", input: "longtext", plan: "evaluation" },
    ],
    checklist: ["Send thank-you messages", "Collect feedback", "Review attendance and budget"],
    resources: [RESOURCES.learn],
    suggestions: [
      "Draft a thank-you message",
      "Suggest feedback questions",
      "Help me reflect on the event",
    ],
  },
];

export function isStageKey(value: unknown): value is StageKey {
  return typeof value === "string" && (STAGE_KEYS as readonly string[]).includes(value);
}

export function isFactKey(value: unknown): value is FactKey {
  return typeof value === "string" && (FACT_KEYS as readonly string[]).includes(value);
}

export function isPlanSectionKey(value: unknown): value is PlanSectionKey {
  return typeof value === "string" && (PLAN_SECTION_KEYS as readonly string[]).includes(value);
}

export function stageOf(key: StageKey): StageDefinition {
  return STAGES.find((s) => s.key === key) ?? STAGES[0];
}

/* The optional starting paths on the "new event" screen. Each one only
   pre-fills the first message and a category hint; the partner can always type
   their own words instead. */
export const STARTING_PATHS = [
  { id: "have-idea", label: "I already have an event idea", starter: "I already have an idea for an event: " },
  { id: "find-idea", label: "Help me find an event idea", starter: "I'd like help finding an idea for an event." },
  { id: "first-event", label: "I'm organising my first event", starter: "This is the first event I've organised. " },
  { id: "low-budget", label: "I have a limited budget", starter: "I'd like to plan an event on a limited budget. " },
  { id: "cultural-evening", label: "Help me plan a cultural evening", starter: "I'd like to plan a Palestinian cultural evening. ", category: "Cultural evening" },
  { id: "have-event", label: "I already have an event and need help with the details", starter: "I already have an event planned and need help with the details: " },
] as const;
