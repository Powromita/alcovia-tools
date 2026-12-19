import type { Faq } from "./store.js";

// Deterministic keyword search. No model, no embeddings: the same query always gives the same answer,
// and a weak match returns nothing instead of a guess.

const STOP = new Set(
  "a an the is are was do does did can could i my me we our us you your how what when where who why which to of for in on at it its if there be get will should would may please about with and or many much per".split(" "),
);

/** Cheap stemmer: sessions->session, rescheduled->reschedul, schedule->schedul. */
export function stem(w: string): string {
  let s = w.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (s.length > 4 && s.endsWith("ing")) s = s.slice(0, -3);
  else if (s.length > 3 && s.endsWith("ed")) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith("s") && !s.endsWith("ss")) s = s.slice(0, -1);
  if (s.length > 3 && s.endsWith("e")) s = s.slice(0, -1);
  return s;
}

const tokens = (text: string) => text.split(/\s+/).filter(Boolean).map(stem).filter((t) => t && !STOP.has(t));

// Words that say nothing about WHICH policy is meant ("my next session" is a question about the
// student's own calendar). They may match a question's title but never an answer's body.
const GENERIC = new Set(["next", "last", "upcoming", "latest", "current", "today", "tomorrow", "week", "time"].map(stem));

// Everyday words people use for the programme's own terms. Written naturally, stemmed once at load.
const RAW_SYNONYMS: Record<string, string[]> = {
  move: ["reschedule"], postpone: ["reschedule"], shift: ["reschedule"], rebook: ["reschedule"],
  cost: ["fee", "payment"], price: ["fee", "payment"], fee: ["payment"], pay: ["payment"], money: ["refund", "payment"],
  holiday: ["break", "winter"], vacation: ["break", "winter"], christmas: ["winter", "break"],
  freeze: ["pause"], hold: ["pause"], brother: ["sibling"], sister: ["sibling"], offer: ["discount"],
  reach: ["contact"], talk: ["contact"], teacher: ["mentor"],
  college: ["university", "application"], admission: ["application"], universities: ["university", "application"],
  report: ["progress"], privacy: ["data", "protect"], safe: ["protect"],
};
const SYNONYMS: Record<string, string[]> = Object.fromEntries(
  Object.entries(RAW_SYNONYMS).map(([k, v]) => [stem(k), v.map(stem)]),
);

export function searchFaqs(faqs: Faq[], query: string, includeInternal: boolean, limit = 3): Faq[] {
  // Keep only the newest FAQ for each question (F002/F017 and F003/F018 contradict each other).
  const latest = new Map<string, Faq>();
  for (const f of faqs) {
    if (f.audience === "internal" && !includeInternal) continue;
    const key = f.question.trim().toLowerCase();
    const prev = latest.get(key);
    if (!prev || f.updated_at > prev.updated_at) latest.set(key, f);
  }

  const groups = [...new Set(tokens(query))].map((t) => [t, ...(SYNONYMS[t] ?? [])]);
  if (groups.length === 0) return [];

  const scored: { faq: Faq; score: number }[] = [];
  for (const faq of latest.values()) {
    const q = new Set(tokens(faq.question));
    const a = new Set(tokens(faq.answer));
    let score = 0, inQuestion = 0;
    for (const alts of groups) {
      if (alts.some((t) => q.has(t))) { score += 1; inQuestion++; }
      else if (alts.some((t) => a.has(t) && !GENERIC.has(t))) score += 0.5; // body-only match is weaker evidence
    }
    // Need a hit in the question title, and more than half of what was asked covered.
    if (inQuestion > 0 && score / groups.length > 0.5) scored.push({ faq, score });
  }
  scored.sort((x, y) => y.score - x.score || y.faq.updated_at.localeCompare(x.faq.updated_at) || x.faq.faq_id.localeCompare(y.faq.faq_id));
  return scored.slice(0, limit).map((s) => s.faq);
}
