import { z } from "zod";
import { fmtIST, isIsoDate } from "../clock.js";
import { fail } from "../errors.js";
import { requireStudentAccess, visibleStudents, canSeeInternalFaqs } from "../auth.js";
import { effectiveStatus, isUpcoming } from "../policy.js";
import { searchFaqs } from "../faq.js";
import type { Roadmap, Session, State } from "../store.js";
import { normId, type ToolDef } from "./types.js";

const studentId = z.string().min(1).describe("Student id such as ST001. Get valid ids from list_students.");

// ---------- list_students ----------
const listStudents: ToolDef = {
  name: "list_students",
  description:
    "List the students the current user is allowed to act for: a teen gets themselves, a parent gets their children, a coach gets their assigned students. " +
    "Call this FIRST whenever you need a student_id (for example when a parent says 'my son' or names a child). " +
    "Optional `name` narrows the list by case-insensitive partial match, e.g. 'aarav'. Only students the user already has access to can ever appear, so an empty list means no match among them, not that the student does not exist.",
  schema: z.object({ name: z.string().optional().describe("Part of a student's name, e.g. 'meera'. Omit to list everyone.") }),
  handler: ({ state, caller }, args: { name?: string }) => {
    let list = visibleStudents(state, caller);
    if (args.name !== undefined) {
      const words = args.name.trim().toLowerCase().split(/\s+/).filter(Boolean);
      if (words.length === 0) fail("invalid_request", "name must not be empty; omit it to list all students.");
      list = list.filter((s) => words.every((w) => s.name.toLowerCase().includes(w)));
    }
    return { students: list.map((s) => ({ student_id: s.student_id, name: s.name, grade: s.grade, coach_id: s.coach_id, status: s.status })) };
  },
};

// ---------- get_roadmap ----------
/** The roadmap can lag behind the progress logs. Flag any milestone marked done that a later log says is pending. */
function roadmapWarnings(state: State, r: Roadmap): string[] {
  const out: string[] = [];
  const logs = state.progress.filter((l) => l.student_id === r.student_id && l.date > r.updated_at);
  for (const g of r.goals)
    for (const m of g.milestones) {
      if (m.status !== "done") continue;
      const hit = logs.find((l) => l.text.toLowerCase().includes(`'${m.title.toLowerCase()}'`) && /pending|not submitted|not done|incomplete/i.test(l.text));
      if (hit)
        out.push(
          `Milestone "${m.title}" (${m.milestone_id}) is marked done on the roadmap (last updated ${r.updated_at}), but the progress log ${hit.log_id} dated ${hit.date} says it is still pending. Do not tell the family it is complete without checking with the coach.`,
        );
    }
  return out;
}

const getRoadmap: ToolDef = {
  name: "get_roadmap",
  description:
    "Get one student's roadmap: their goals, each with milestones (title, status done/in_progress/not_started, due_date). " +
    "Use for 'what's left on the roadmap', 'what is due next', 'how many milestones are done'. `updated_at` says how current the data is; " +
    "a `warnings` list appears only when the roadmap contradicts a newer progress log, and you must pass such warnings on. " +
    "Errors: forbidden = not your student; not_found = unknown student id, or the student has no roadmap yet.",
  schema: z.object({ student_id: studentId }),
  handler: ({ state, caller }, args: { student_id: string }) => {
    const s = requireStudentAccess(state, caller, normId(args.student_id));
    const r = state.roadmaps.get(s.student_id);
    if (!r) fail("not_found", `${s.name} has no roadmap yet.`);
    const warnings = roadmapWarnings(state, r!);
    return { student_id: r!.student_id, updated_at: r!.updated_at, goals: r!.goals, ...(warnings.length ? { warnings } : {}) };
  },
};

// ---------- list_sessions ----------
const viewSession = (s: Session, nowMs: number) => ({
  session_id: s.session_id, student_id: s.student_id, type: s.type, mentor_name: s.mentor_name,
  start: fmtIST(s.startMs), duration_min: s.duration_min, status: effectiveStatus(s, nowMs), summary: s.summary,
});

const listSessions: ToolDef = {
  name: "list_sessions",
  description:
    "List a student's mentor sessions, earliest first, all times in IST. status='upcoming' = sessions still to happen (cancelled ones excluded); " +
    "status='past' = sessions whose start time has gone by; omit status for everything including cancelled. " +
    "Use for 'when is the next session', 'what happened last time' (the `summary` is the note meant for the family; it is null when none exists). " +
    "Use the session_id from here when calling reschedule_session. Status 'unconfirmed' means the time has passed but nobody recorded whether it happened.",
  schema: z.object({
    student_id: studentId,
    status: z.enum(["upcoming", "past"]).optional().describe("Omit to get all sessions."),
  }),
  handler: ({ state, caller }, args: { student_id: string; status?: "upcoming" | "past" }) => {
    const s = requireStudentAccess(state, caller, normId(args.student_id));
    let list = [...state.sessions.values()].filter((x) => x.student_id === s.student_id);
    if (args.status === "upcoming") list = list.filter((x) => isUpcoming(x, state.nowMs));
    if (args.status === "past") list = list.filter((x) => x.startMs < state.nowMs);
    list.sort((a, b) => a.startMs - b.startMs || a.session_id.localeCompare(b.session_id));
    return { sessions: list.map((x) => viewSession(x, state.nowMs)) };
  },
};

// ---------- get_progress ----------
const date = (what: string) => z.string().optional().describe(`${what}, inclusive, format YYYY-MM-DD. Omit for no limit.`);

const getProgress: ToolDef = {
  name: "get_progress",
  description:
    "Get a student's dated progress-log entries written by their coach, earliest first, optionally limited to a date range. " +
    "Use for 'how is she doing', 'what happened in November'. An empty `entries` list means nothing was logged in that range; do not infer progress from it. " +
    "Dates must be YYYY-MM-DD; `from` must not be after `to`.",
  schema: z.object({ student_id: studentId, from: date("Start date"), to: date("End date") }),
  handler: ({ state, caller }, args: { student_id: string; from?: string; to?: string }) => {
    const s = requireStudentAccess(state, caller, normId(args.student_id));
    for (const [k, v] of [["from", args.from], ["to", args.to]] as const)
      if (v !== undefined && !isIsoDate(v)) fail("invalid_request", `${k} must be a real date in YYYY-MM-DD format.`);
    if (args.from && args.to && args.from > args.to) fail("invalid_request", "from must not be after to.");
    const entries = state.progress
      .filter((l) => l.student_id === s.student_id && (!args.from || l.date >= args.from) && (!args.to || l.date <= args.to))
      .sort((a, b) => a.date.localeCompare(b.date) || a.log_id.localeCompare(b.log_id))
      .map((l) => ({ log_id: l.log_id, student_id: l.student_id, date: l.date, text: l.text }));
    return { entries };
  },
};

// ---------- search_faqs ----------
const searchFaqsTool: ToolDef = {
  name: "search_faqs",
  description:
    "Search the program FAQs for general policy questions: fees and refunds, how rescheduling works, session length, workshops, winter break, pausing, changing mentor, support hours. " +
    "Returns the best matches first, newest policy only (superseded versions are removed). Returns an empty list when nothing matches; then say you do not know rather than guessing. " +
    "Do NOT use this for a particular student's own data (their sessions, roadmap, progress); use the other tools for that. Pass a short natural-language question.",
  schema: z.object({ query: z.string().min(1).describe("The question in plain words, e.g. 'how long is a mentor session'.") }),
  handler: ({ state, caller }, args: { query: string }) => {
    const results = searchFaqs(state.faqs, args.query, canSeeInternalFaqs(caller)).map((f) => ({
      faq_id: f.faq_id, question: f.question, answer: f.answer, updated_at: f.updated_at,
    }));
    return results.length ? { results } : { results, note: "No FAQ answers this question." };
  },
};

export const readTools: ToolDef[] = [listStudents, getRoadmap, listSessions, getProgress, searchFaqsTool];
