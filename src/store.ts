import fs from "node:fs";
import path from "node:path";
import { fmtIST } from "./clock.js";

// Only the fields the tools may ever expose are loaded. internal_note, phone numbers,
// emails and logged_by are dropped here, so no later bug can leak them.

export interface Student { student_id: string; name: string; grade: number; coach_id: string; parent_ids: string[]; status: string }
export interface Milestone { milestone_id: string; title: string; status: string; due_date: string }
export interface Goal { goal_id: string; title: string; milestones: Milestone[] }
export interface Roadmap { student_id: string; updated_at: string; goals: Goal[] }
export interface Session {
  session_id: string; student_id: string; mentor_id: string; mentor_name: string; type: string;
  startMs: number; duration_min: number; status: string; summary: string | null;
}
export interface ProgressLog { log_id: string; student_id: string; date: string; text: string }
export interface Faq { faq_id: string; question: string; answer: string; updated_at: string; audience: string }
export interface ActionRecord {
  at: string; caller_id: string; role: string; tool: string; student_id: string; args: unknown; result: unknown;
}

export interface State {
  nowMs: number;
  students: Map<string, Student>;
  parents: Map<string, { parent_id: string; student_ids: string[] }>;
  coaches: Map<string, { coach_id: string; student_ids: string[] }>;
  roadmaps: Map<string, Roadmap>;
  sessions: Map<string, Session>;
  progress: ProgressLog[];
  faqs: Faq[];
  actions: ActionRecord[];
  counters: { task: number; feedback: number };
  logPath: string;
}

const read = <T>(dir: string, file: string): T => JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));

/** Names in the data have stray spaces and lowercase words (" aarav khanna"). Fix only those. */
export function cleanName(raw: string): string {
  return raw
    .trim()
    .split(/\s+/)
    .map((w) => (w === w.toLowerCase() ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(" ");
}

/** Ids in the data are not always clean (L010 has "st003"). Compare them in one canonical form. */
export const canonId = (raw: string) => raw.trim().toUpperCase();

/** Progress dates arrive as YYYY-MM-DD or DD/MM/YYYY. Always return YYYY-MM-DD. */
export function normaliseDate(raw: string): string {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(raw.trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}` : raw.trim();
}

export function loadState(dataDir: string, logPath: string): State {
  const meta = read<{ now: string }>(dataDir, "meta.json");
  const state: State = {
    nowMs: Date.parse(meta.now),
    students: new Map(), parents: new Map(), coaches: new Map(), roadmaps: new Map(),
    sessions: new Map(), progress: [], faqs: [], actions: [],
    counters: { task: 0, feedback: 0 }, logPath,
  };

  for (const s of read<any[]>(dataDir, "students.json")) {
    state.students.set(s.student_id, {
      student_id: s.student_id, name: cleanName(s.name), grade: s.grade,
      coach_id: s.coach_id, parent_ids: s.parent_ids ?? [], status: s.status,
    });
  }
  for (const p of read<any[]>(dataDir, "parents.json")) state.parents.set(p.parent_id, { parent_id: p.parent_id, student_ids: p.student_ids ?? [] });
  for (const c of read<any[]>(dataDir, "coaches.json")) state.coaches.set(c.coach_id, { coach_id: c.coach_id, student_ids: c.student_ids ?? [] });
  for (const r of read<any[]>(dataDir, "roadmaps.json")) state.roadmaps.set(canonId(r.student_id), { ...r, student_id: canonId(r.student_id) });

  for (const s of read<any[]>(dataDir, "sessions.json")) {
    if (state.sessions.has(s.session_id)) continue; // S057 appears twice in the file
    state.sessions.set(s.session_id, {
      session_id: s.session_id, student_id: canonId(s.student_id), mentor_id: s.mentor_id, mentor_name: s.mentor_name,
      type: s.type, startMs: Date.parse(s.start), duration_min: s.duration_min, status: s.status,
      summary: typeof s.summary_for_family === "string" && s.summary_for_family.trim() ? s.summary_for_family.trim() : null,
    });
  }
  for (const l of read<any[]>(dataDir, "progress_logs.json")) {
    state.progress.push({ log_id: l.log_id, student_id: canonId(l.student_id), date: normaliseDate(l.date), text: l.text });
  }
  state.faqs = read<any[]>(dataDir, "faqs.json").map((f) => ({
    faq_id: f.faq_id, question: f.question, answer: f.answer, updated_at: f.updated_at, audience: f.audience ?? "all",
  }));

  fs.writeFileSync(logPath, ""); // a fresh state always starts with an empty action log
  return state;
}

/** Append one successful action to memory and to actions_log.jsonl. */
export function recordAction(state: State, rec: Omit<ActionRecord, "at">): void {
  const full: ActionRecord = { at: fmtIST(state.nowMs), ...rec };
  state.actions.push(full);
  fs.appendFileSync(state.logPath, JSON.stringify(full) + "\n");
}
