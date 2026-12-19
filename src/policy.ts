import { fmtIST, istParts } from "./clock.js";
import type { Session, State, Student } from "./store.js";

// Business rules for rescheduling, in one place. Source: FAQ F017 (the newer of the two
// conflicting reschedule FAQs) and F016 (winter break).
export const MIN_NOTICE_HOURS = 12;
export const MAX_RESCHEDULES_PER_MONTH = 3;
const HOUR = 3_600_000;

/** Status as the family should understand it, given the clock. */
export function effectiveStatus(s: Session, nowMs: number): string {
  if (s.status === "scheduled" && s.startMs < nowMs) return s.summary ? "completed" : "unconfirmed";
  return s.status;
}

export const isUpcoming = (s: Session, nowMs: number) => effectiveStatus(s, nowMs) === "scheduled";

/** 30 Dec – 3 Jan, any year, judged in IST. */
export function inWinterBreak(ms: number): boolean {
  const { month, day } = istParts(ms);
  return (month === 12 && day >= 30) || (month === 1 && day <= 3);
}

const overlaps = (aStart: number, aDur: number, bStart: number, bDur: number) =>
  aStart < bStart + bDur * 60_000 && bStart < aStart + aDur * 60_000;

/** Returns a reason the move must be refused, or null if it is allowed. */
export function rescheduleRefusal(state: State, session: Session, student: Student, newMs: number): string | null {
  const now = state.nowMs;
  if (student.status !== "active") return `This student's programme is ${student.status}; sessions cannot be moved.`;
  if (!isUpcoming(session, now)) return `Only upcoming scheduled sessions can be moved (this one is ${effectiveStatus(session, now)}).`;
  if (session.startMs - now < MIN_NOTICE_HOURS * HOUR)
    return `Sessions need at least ${MIN_NOTICE_HOURS} hours' notice to move; this one starts ${fmtIST(session.startMs)}.`;
  if (newMs - now < MIN_NOTICE_HOURS * HOUR)
    return `The new time must be at least ${MIN_NOTICE_HOURS} hours from now (now is ${fmtIST(now)}).`;
  if (inWinterBreak(newMs)) return "There are no sessions during the winter break, 30 December to 3 January.";

  const used = state.actions.filter((a) => a.tool === "reschedule_session" && a.student_id === student.student_id).length;
  if (used >= MAX_RESCHEDULES_PER_MONTH)
    return `This student has already used ${MAX_RESCHEDULES_PER_MONTH} reschedules this month.`;

  for (const other of state.sessions.values()) {
    if (other.session_id === session.session_id || other.status !== "scheduled") continue;
    const sameStudent = other.student_id === session.student_id;
    const sameMentor = other.mentor_id === session.mentor_id;
    if ((sameStudent || sameMentor) && overlaps(newMs, session.duration_min, other.startMs, other.duration_min))
      return sameStudent
        ? `The student already has a session at that time (${other.session_id}).`
        : "The mentor is not available at that time.";
  }
  return null;
}
