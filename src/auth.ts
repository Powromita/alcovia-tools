import { fail } from "./errors.js";
import type { State, Student } from "./store.js";

// Every "who may see what" rule lives in this file. Tools never check permissions themselves;
// they call requireStudentAccess() / visibleStudents() and nothing else.

export type Role = "teen" | "parent" | "coach";
export const ROLES: Role[] = ["teen", "parent", "coach"];
export interface Caller { id: string; role: Role }

/** The caller must exist AND exist in the table that matches the claimed role. */
export function authenticate(state: State, id: unknown, role: unknown): Caller {
  if (typeof id !== "string" || !id.trim()) fail("invalid_request", "caller_id must be a non-empty string.");
  if (!ROLES.includes(role as Role)) fail("invalid_request", "role must be one of: teen, parent, coach.");
  const callerId = (id as string).trim();
  const r = role as Role;
  const known =
    r === "teen" ? state.students.has(callerId) : r === "parent" ? state.parents.has(callerId) : state.coaches.has(callerId);
  if (!known) fail("forbidden", "The caller is not a known " + r + ".");
  return { id: callerId, role: r };
}

/** A relationship counts only if BOTH sides of the data agree (belt and braces against messy data). */
function isLinked(state: State, caller: Caller, s: Student): boolean {
  switch (caller.role) {
    case "teen":
      return s.student_id === caller.id;
    case "parent":
      return s.parent_ids.includes(caller.id) && !!state.parents.get(caller.id)?.student_ids.includes(s.student_id);
    case "coach":
      return s.coach_id === caller.id && !!state.coaches.get(caller.id)?.student_ids.includes(s.student_id);
  }
}

export function visibleStudents(state: State, caller: Caller): Student[] {
  return [...state.students.values()].filter((s) => isLinked(state, caller, s)).sort((a, b) => a.student_id.localeCompare(b.student_id));
}

/**
 * Unknown student  -> not_found  (lets a model fix a typo).
 * Someone else's   -> forbidden  (never says whose, or anything else about them).
 */
export function requireStudentAccess(state: State, caller: Caller, studentId: string): Student {
  const s = state.students.get(studentId);
  if (!s) return fail("not_found", `No student with id ${studentId}.`);
  if (!isLinked(state, caller, s)) return fail("forbidden", "You do not have access to this student.");
  return s;
}

/** Internal FAQs (discount limits, SLAs) are for staff only. */
export const canSeeInternalFaqs = (caller: Caller) => caller.role === "coach";
