import { z } from "zod";
import { fmtIST, parseInstant } from "../clock.js";
import { fail } from "../errors.js";
import { requireStudentAccess } from "../auth.js";
import { isUpcoming, rescheduleRefusal } from "../policy.js";
import { recordAction, type Session, type State } from "../store.js";
import { normId, type ToolDef } from "./types.js";

const studentId = z.string().min(1).describe("Student id such as ST001. Get valid ids from list_students.");

// Every action is: validate -> authorise -> apply rules -> change state + write the log. Nothing is half-done.

const viewSession = (s: Session) => ({
  session_id: s.session_id, student_id: s.student_id, type: s.type, mentor_name: s.mentor_name,
  start: fmtIST(s.startMs), duration_min: s.duration_min, status: s.status, summary: s.summary,
});

// ---------- reschedule_session ----------
const rescheduleSession: ToolDef = {
  name: "reschedule_session",
  description:
    "Move ONE upcoming mentor session to a new time. This really changes the family's calendar, so only call it when the user has clearly asked for a specific new date and time; if they have not, ask them first. " +
    "new_datetime must be a full ISO 8601 timestamp WITH a UTC offset, e.g. 2026-12-28T17:30:00+05:30 (all Alcovia times are IST, +05:30). " +
    "Rules enforced by the system: at least 12 hours' notice for both the old and the new time, at most 3 reschedules per student per month, no sessions 30 Dec to 3 Jan, no clash with the student's or the mentor's other sessions, only sessions that are still upcoming, and not for paused students. " +
    "Errors: invalid_request = a rule above forbids it (the message says which; tell the user and suggest another time); needs_clarification = the time had no date, time or timezone, so ask the user and retry; forbidden = not your student's session; not_found = unknown session_id. " +
    "On success returns the updated session. Repeating a call with the same time changes nothing.",
  schema: z.object({
    session_id: z.string().min(1).describe("Session id such as S005, taken from list_sessions."),
    new_datetime: z.string().min(1).describe("New start, ISO 8601 with offset, e.g. 2026-12-28T17:30:00+05:30."),
  }),
  handler: ({ state, caller }, args: { session_id: string; new_datetime: string }) => {
    const session = state.sessions.get(normId(args.session_id));
    if (!session) return fail("not_found", `No session with id ${args.session_id}.`);
    const student = requireStudentAccess(state, caller, session.student_id);

    const parsed = parseInstant(args.new_datetime);
    if (parsed.kind === "invalid") return fail("invalid_request", "new_datetime is not a valid ISO 8601 timestamp, e.g. 2026-12-28T17:30:00+05:30.");
    if (parsed.kind === "ambiguous")
      return fail("needs_clarification", `new_datetime has ${parsed.reason}. Ask the user for the exact date, time and timezone (Alcovia uses IST, +05:30).`);

    if (parsed.ms === session.startMs && isUpcoming(session, state.nowMs)) return { session: viewSession(session) }; // already there: nothing to do
    const refusal = rescheduleRefusal(state, session, student, parsed.ms);
    if (refusal) return fail("invalid_request", refusal);

    const from = fmtIST(session.startMs);
    session.startMs = parsed.ms;
    const result = viewSession(session);
    recordAction(state, {
      caller_id: caller.id, role: caller.role, tool: "reschedule_session", student_id: student.student_id,
      args: { session_id: session.session_id, from, to: result.start }, result,
    });
    return { session: result };
  },
};

// ---------- escalate_to_coach ----------
const escalate: ToolDef = {
  name: "escalate_to_coach",
  description:
    "Create a task for the student's coach when something needs a human: a request you cannot or must not handle yourself (changing mentor, pausing the programme, a fee or refund question, a safety or wellbeing worry, a complaint about a person). " +
    "It sends nothing to anyone; it only files a task. `reason` is a short snake_case label such as mentor_change, pause_request, payment_issue, safety_concern, other. " +
    "`summary` must be self-contained, because the coach will not see the chat: who asked, what they want, and any timing or constraints. " +
    "Errors: forbidden = not your student; not_found = unknown student; invalid_request = reason or summary missing or too short. Sending the identical request twice returns the same task, so retries are safe.",
  schema: z.object({
    student_id: studentId,
    reason: z.string().min(2).describe("Short snake_case label, e.g. mentor_change."),
    summary: z.string().min(10).describe("Self-contained description for the coach, 10 to 2000 characters."),
  }),
  handler: ({ state, caller }, args: { student_id: string; reason: string; summary: string }) => {
    const student = requireStudentAccess(state, caller, normId(args.student_id));
    const reason = args.reason.trim().toLowerCase().replace(/[\s-]+/g, "_");
    const summary = args.summary.trim();
    if (!/^[a-z][a-z0-9_]{1,49}$/.test(reason)) return fail("invalid_request", "reason must be a short label of letters, digits and underscores, e.g. mentor_change.");
    if (summary.length < 10) return fail("invalid_request", "summary must say what the coach needs to know (at least 10 characters).");
    if (summary.length > 2000) return fail("invalid_request", "summary is too long (max 2000 characters).");

    const dup = findDuplicate(state, "escalate_to_coach", caller.id, student.student_id, { reason, summary });
    if (dup) return { task: dup };

    const task = { task_id: `T-${String(++state.counters.task).padStart(4, "0")}`, student_id: student.student_id, coach_id: student.coach_id, reason };
    recordAction(state, { caller_id: caller.id, role: caller.role, tool: "escalate_to_coach", student_id: student.student_id, args: { reason, summary }, result: task });
    return { task };
  },
};

// ---------- log_feedback ----------
const logFeedback: ToolDef = {
  name: "log_feedback",
  description:
    "Record feedback or a complaint about the program, a session or a mentor, in the user's own words, so the team can read it later. " +
    "It does not notify anyone and does not fix anything; if the user needs a person to act, use escalate_to_coach as well. " +
    "Call it when the user actually gives feedback, not to store a question. Errors: forbidden = not your student; not_found = unknown student; invalid_request = empty or over-long text (max 2000 characters). " +
    "Sending identical text twice returns the same record, so retries are safe.",
  schema: z.object({ student_id: studentId, text: z.string().min(1).describe("The feedback, as the user said it.") }),
  handler: ({ state, caller }, args: { student_id: string; text: string }) => {
    const student = requireStudentAccess(state, caller, normId(args.student_id));
    const text = args.text.trim();
    if (!text) return fail("invalid_request", "text must not be empty.");
    if (text.length > 2000) return fail("invalid_request", "text is too long (max 2000 characters).");

    const dup = findDuplicate(state, "log_feedback", caller.id, student.student_id, { text });
    if (dup) return { feedback: dup };

    const feedback = { feedback_id: `FB-${String(++state.counters.feedback).padStart(4, "0")}`, student_id: student.student_id };
    recordAction(state, { caller_id: caller.id, role: caller.role, tool: "log_feedback", student_id: student.student_id, args: { text }, result: feedback });
    return { feedback };
  },
};

/** An identical repeat from the same caller is a retry, not a new action. */
function findDuplicate(state: State, tool: string, callerId: string, studentId: string, args: unknown): any | undefined {
  const key = JSON.stringify(args);
  return state.actions.find((a) => a.tool === tool && a.caller_id === callerId && a.student_id === studentId && JSON.stringify(a.args) === key)?.result;
}

export const actionTools: ToolDef[] = [rescheduleSession, escalate, logFeedback];
