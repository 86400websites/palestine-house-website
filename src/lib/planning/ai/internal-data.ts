/* Recognises Darb's internal plan-update data inside model text.

   The model is asked to end a reply with UPDATE_MARKER and one JSON object.
   Real replies vary: the marker has arrived as ***PH_PLAN_UPDATE***, with
   escaped underscores, inside a code fence, or missing altogether. One set of
   rules here decides what is internal, and it is used in three places so they
   cannot drift apart: while a reply streams (stream-split.ts), when stored
   messages are shown (queries.ts) and when they are sent back to the model as
   history (memory.ts).

   Pure and framework free. Works on text only and never evaluates it. */

export const UPDATE_KEYS = [
  "facts",
  "decisions",
  "open_questions",
  "resolved_questions",
  "tasks",
  "stage",
  "summary",
  "next_step",
  "choices",
  "plan_draft",
] as const;

const WRAP = "[\\s<>*_#`~|=:\\\\\\[\\]()-]";
const SEP = "[\\s_\\\\-]{0,3}";
const CLOSE = "(?:[ \\t]*[<>*_#`~|=:\\\\\\[\\]()-])*";
/* PH_PLAN_UPDATE in any styling. With plain spaces between the words it only
   counts when it stands alone on its line, so ordinary prose is left alone. */
const MARKER = new RegExp(
  `${WRAP}*PH[_\\\\-]{0,3}PLAN[_\\\\-]{0,3}UPDATE(?![\\p{L}\\p{N}])${CLOSE}|(?:^|\\n)${WRAP}*PH${SEP}PLAN${SEP}UPDATE${CLOSE}[ \\t]*(?=\\n|\\{|$)`,
  "iu",
);
const QUOTE = "[\"'“”„«]";
/* An organiser's reply never legitimately contains a JSON object, so any
   quoted key after a brace counts, as does a known key without quotes. */
const JSON_BLOCK = new RegExp(`\\s?(?:\`{3}[a-z]*\\s*)?\\{\\s*(?:${QUOTE}[a-z][a-z_ ]{0,40}${QUOTE}|(?:${UPDATE_KEYS.join("|")}))\\s*:`, "iu");
/* "[Choice A] …" lines: a menu the model wrote into the prose instead of the
   choices field. The app draws the buttons, so the raw lines are not shown. */
const CHOICE_LINE = /(?:^|\n)[ \t]*(?:[-*•][ \t]*)?\[(?:Choice|Option|خيار|الخيار)(?:[ \t]+[^\]\n]{1,12})?\][^\n]*/iu;
/* An empty update without a marker, alone at the very end. */
const EMPTY_BLOCK = /\n\s*(?:`{3}[a-z]*\s*)?\{\s*\}\s*(?:`{3})?\s*$/iu;

function firstIndex(text: string, patterns: readonly RegExp[]): number {
  let best = -1;
  for (const pattern of patterns) {
    const at = text.search(pattern);
    if (at !== -1 && (best === -1 || at < best)) best = at;
  }
  return best;
}

/* Where internal data starts in this text, or -1. */
export function internalStart(text: string): number {
  return firstIndex(text, [MARKER, JSON_BLOCK, CHOICE_LINE]);
}

/* Every prefix of "PH_PLAN_UPDATE", as one optional nested group. */
const PARTIAL_MARKER = (() => {
  const letters = [..."PH"].concat([SEP], [..."PLAN"], [SEP], [..."UPDATE"]);
  return new RegExp(`${WRAP}*${letters.reduceRight((rest, letter) => `(?:${letter}${rest})?`, "")}$`, "iu");
})();
const PARTIAL_JSON = new RegExp(`\\s?(?:\`{1,3}[a-z]*\\s*)?\\{\\s*(?:${QUOTE}?[a-z_ ]{0,40}(?:${QUOTE}\\s*)?)?$`, "iu");
/* A reply that stopped inside the marker or the first key. */
const CUT_OFF = new RegExp(`${WRAP}*PH[_\\\\-]{1,3}P[LANUPDTE\\s_\\\\-]*$|\\s?(?:\`{3}[a-z]*\\s*)?\\{\\s*(?:${QUOTE}[a-z_ ]{0,40}(?:${QUOTE}\\s*)?)?$`, "iu");
const PARTIAL_FENCE = /`{1,3}[a-z]*\s*$/iu;
const PARTIAL_CHOICE = /(?:^|\n)[ \t]*(?:[-*•][ \t]*)?\[?[^\]\n]{0,24}$/u;
const HOLD_WINDOW = 160;

/* How much of the end of the text might still turn into internal data. That
   part is held back until the next chunk settles it. */
export function heldLength(text: string): number {
  const offset = Math.max(0, text.length - HOLD_WINDOW);
  const tail = text.slice(offset);
  let from = tail.length;
  for (const pattern of [PARTIAL_MARKER, PARTIAL_JSON, PARTIAL_FENCE]) {
    const at = tail.search(pattern);
    if (at !== -1 && at < from) from = at;
  }
  const choice = tail.search(PARTIAL_CHOICE);
  if (choice !== -1 && /^\n?[ \t]*(?:[-*•][ \t]*)?\[/u.test(tail.slice(choice)) && choice < from) from = choice;
  return tail.length - from;
}

/* The end index (exclusive) of the balanced object starting at `open`, or -1
   when it never closes. Braces inside strings are ignored. */
export function objectEnd(text: string, open: number): number {
  let depth = 0;
  let inString = false;
  for (let i = open; i < text.length; i += 1) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i += 1;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{" || c === "[") depth += 1;
    else if (c === "}" || c === "]") {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

export type InternalSplit = {
  /* What the organiser may read. */
  visible: string;
  /* The raw update text, null when the reply carried none. */
  updateText: string | null;
  /* Menu options the model wrote into the prose. */
  inlineChoices: string[];
};

/* Splits complete text into readable prose and internal data. Prose that
   follows the update is kept, so a misplaced block never hides an answer. */
export function splitInternalData(text: string): InternalSplit {
  let rest = text;
  let visible = "";
  let updateText: string | null = null;
  const inlineChoices: string[] = [];

  for (let guard = 0; guard < 12; guard += 1) {
    const at = internalStart(rest);
    if (at === -1) {
      const cut = rest.search(CUT_OFF);
      visible += cut === -1 ? rest : rest.slice(0, cut);
      if (cut !== -1) updateText ??= "";
      break;
    }
    visible += `${rest.slice(0, at)}\n`;
    const block = rest.slice(at);
    const choice = CHOICE_LINE.exec(block);
    if (choice?.index === 0) {
      const option = choice[0].replace(/^[^\]]*\]\s*/u, "").trim();
      if (option && !/^(?:other|write my own|something else|أخرى|غير ذلك)/iu.test(option)) inlineChoices.push(option);
      rest = block.slice(choice[0].length);
      continue;
    }
    const marker = MARKER.exec(block);
    const markerEnd = marker?.index === 0 ? marker[0].length : 0;
    const open = block.indexOf("{", markerEnd);
    // Anything but whitespace, a fence or a label between the marker and the
    // brace means the brace belongs to something else.
    const joined = open !== -1 && /^[\s`:]*(?:json)?[\s`:]*$/iu.test(block.slice(markerEnd, open));
    if (!joined) {
      updateText ??= "";
      rest = block.slice(markerEnd);
      if (markerEnd === 0) break;
      continue;
    }
    const end = objectEnd(block, open);
    if (end === -1) {
      // Never closed: all of it is internal.
      if (!updateText) updateText = block.slice(open);
      break;
    }
    if (!updateText) updateText = block.slice(open, end);
    rest = block.slice(end).replace(/^[\s}\]]*`{3}/u, "").replace(/^[\s}\]]+/u, "\n");
  }
  visible = visible.replace(EMPTY_BLOCK, "").replace(/\n[ \t]*`{3}[a-z]*[ \t]*\n*$/iu, (fence) => (fenceIsOpen(visible) ? "" : fence));
  // A rule left dangling above the removed block has nothing to separate.
  visible = visible.replace(/\n{3,}/g, "\n\n").replace(/(?:\n\s*(?:\*{3,}|-{3,}|_{3,})\s*)+$/u, "").trim();
  return { visible, updateText, inlineChoices };
}

function fenceIsOpen(text: string): boolean {
  return ((text.match(/`{3}/g) ?? []).length & 1) === 1;
}

/* Reply text as it may be shown, stored or sent back to the model. */
export function readableReply(text: string): string {
  return splitInternalData(text).visible;
}
