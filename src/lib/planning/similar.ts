/* Whether two short lines ask for the same thing. Used to keep tasks, open
   questions and open items from repeating each other in different words.
   Deliberately simple and explainable: shared meaningful words, both ways. */

const STOP = new Set([
  "the", "a", "an", "and", "or", "of", "for", "to", "in", "on", "at", "with", "by", "is", "are", "be", "our", "your", "we", "it", "this", "that", "what", "which", "how", "who", "when", "should",
  "will", "do", "does", "event", "palestine", "house", "please", "any", "all", "from", "as", "can", "planned", "target", "evening", "night", "food",
  "confirm", "decide", "agree", "check", "finalise", "finalize", "set", "choose", "determine", "define", "arrange", "organise", "organize", "plan", "make", "sure", "whether", "need", "needs", "final",
  "ما", "هو", "هي", "من", "في", "على", "إلى", "الى", "عن", "هل", "كيف", "متى", "أين", "تأكيد", "تحديد", "الفعالية", "للفعالية", "فعالية",
]);

function stem(word: string): string {
  if (/^[\u0600-\u06ff]/u.test(word)) return word.replace(/^(?:وال|بال|لل|ال)/u, "");
  return word.replace(/(?:ies)$/u, "y").replace(/(?:ing|ed|es|s)$/u, (end) => (word.length - end.length >= 4 ? "" : end)).replace(/e$/u, "");
}

export function contentWords(text: string): Set<string> {
  const words = text.normalize("NFKC").toLowerCase().replace(/[\u064b-\u065f]/gu, "").match(/[\p{L}\p{N}]{2,}/gu) ?? [];
  return new Set(words.filter((w) => !STOP.has(w)).map(stem).filter(Boolean));
}

export function sameAsk(a: string, b: string): boolean {
  const plain = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  if (plain(a) === plain(b)) return true;
  const x = contentWords(a);
  const y = contentWords(b);
  if (!x.size || !y.size) return false;
  const shared = [...x].filter((w) => y.has(w)).length;
  const small = Math.min(x.size, y.size);
  return (shared === small && small > 1) || shared / Math.max(x.size, y.size) >= 0.75;
}
