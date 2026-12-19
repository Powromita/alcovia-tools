import { describe, expect, it } from "vitest";
import { expectError, makeService } from "./helpers.js";

const { call } = makeService();
const sessions = async (id: string, role: string, student: string, status?: string) =>
  (await call("list_sessions", id, role, { student_id: student, ...(status ? { status } : {}) })).body.data.sessions as any[];

describe("sessions: messy data handled", () => {
  it("S057 is duplicated in the file but listed once", async () => {
    const all = await sessions("P012", "parent", "ST012");
    expect(all.filter((s) => s.session_id === "S057")).toHaveLength(1);
  });
  it("UTC timestamps come back in IST (S007: 06:00Z -> 11:30+05:30)", async () => {
    const up = await sessions("P008", "parent", "ST007", "upcoming");
    expect(up.find((s) => s.session_id === "S007").start).toBe("2026-12-21T11:30:00+05:30");
    const past = await sessions("P010", "parent", "ST010", "past");
    expect(past.find((s) => s.session_id === "S008").start).toBe("2026-12-20T18:00:00+05:30");
  });
  it("S006 says 'scheduled' but is in the past: it is not upcoming, and is not reported as scheduled", async () => {
    const up = await sessions("P002", "parent", "ST002", "upcoming");
    expect(up.map((s) => s.session_id)).toEqual(["S020"]);
    const past = await sessions("P002", "parent", "ST002", "past");
    const s6 = past.find((s) => s.session_id === "S006");
    expect(s6.status).toBe("completed"); // it has a family summary, so it happened
    expect(s6.summary).toBe("Worked on talk structure.");
  });
  it("a cancelled future session is not 'upcoming' and not 'past', but appears when status is omitted", async () => {
    expect((await sessions("P005", "parent", "ST004", "upcoming")).map((s) => s.session_id)).toEqual(["S028"]);
    expect((await sessions("P005", "parent", "ST004", "past")).map((s) => s.session_id)).not.toContain("S009");
    const all = await sessions("P005", "parent", "ST004");
    expect(all.find((s) => s.session_id === "S009").status).toBe("cancelled");
  });
  it("empty and missing summaries are null, sessions sorted earliest first", async () => {
    const all = await sessions("ST001", "teen", "ST001");
    expect(all.find((s) => s.session_id === "S001").summary).toBeNull();
    expect(all.find((s) => s.session_id === "S011")).toBeUndefined();
    const starts = all.map((s) => s.start);
    expect([...starts].sort()).toEqual(starts);
  });
  it("a session with null notes (S011) is listed with a null summary", async () => {
    const all = await sessions("P009", "parent", "ST009", "past");
    expect(all.find((s) => s.session_id === "S011").summary).toBeNull();
  });
  it("invalid status filter -> invalid_request", async () =>
    expectError(await call("list_sessions", "P001", "parent", { student_id: "ST001", status: "soon" }), "invalid_request"));
});

describe("roadmap", () => {
  it("a student with no roadmap (ST015, joined 14 Dec) -> not_found, not an empty guess", async () => {
    const r = await call("get_roadmap", "P015", "parent", { student_id: "ST015" });
    expectError(r, "not_found");
    expect(r.body.error.message).toMatch(/no roadmap/i);
  });
  it("unknown student -> not_found", async () => expectError(await call("get_roadmap", "P001", "parent", { student_id: "ST999" }), "not_found"));
  it("a roadmap that contradicts a newer log carries a warning (ST002 prototype)", async () => {
    const r = await call("get_roadmap", "P002", "parent", { student_id: "ST002" });
    expect(r.body.data.warnings).toHaveLength(1);
    expect(r.body.data.warnings[0]).toMatch(/Build the first prototype/);
    expect(r.body.data.warnings[0]).toMatch(/L057/);
  });
  it("other roadmaps have no warnings key at all", async () => {
    const r = await call("get_roadmap", "P003", "parent", { student_id: "ST003" });
    expect(r.body.data).not.toHaveProperty("warnings");
  });
  it("coaches can read a roadmap of their own student only", async () => {
    expect((await call("get_roadmap", "C01", "coach", { student_id: "ST001" })).body.ok).toBe(true);
    expectError(await call("get_roadmap", "C01", "coach", { student_id: "ST003" }), "forbidden");
  });
});

describe("progress", () => {
  const entries = async (id: string, role: string, args: object) => (await call("get_progress", id, role, args)).body.data.entries as any[];
  it("DD/MM/YYYY dates in the file come back as YYYY-MM-DD", async () => {
    const e = await entries("P002", "parent", { student_id: "ST002" });
    expect(e.find((x) => x.log_id === "L006").date).toBe("2026-12-17");
    for (const x of e) expect(x.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
  it("the converted date is found by a range query", async () => {
    const e = await entries("P002", "parent", { student_id: "ST002", from: "2026-12-17", to: "2026-12-17" });
    expect(e.map((x) => x.log_id)).toContain("L006");
  });
  it("from and to are inclusive; entries sorted by date", async () => {
    const e = await entries("P012", "parent", { student_id: "ST012", from: "2026-12-05", to: "2026-12-10" });
    expect(e.map((x) => x.date)).toEqual(["2026-12-05", "2026-12-10"]);
  });
  it("L010 is stored under 'st003' (lowercase) in the file but still belongs to ST003", async () => {
    const e = await entries("P003", "parent", { student_id: "ST003" });
    expect(e.find((x) => x.log_id === "L010")).toMatchObject({ student_id: "ST003", date: "2026-11-02" });
  });
  it("only one bound works", async () => {
    const e = await entries("P012", "parent", { student_id: "ST012", from: "2026-12-10" });
    expect(e.map((x) => x.date)).toEqual(["2026-12-10", "2026-12-17"]);
  });
  it("a range with no entries is an empty list, and so is a student with no logs", async () => {
    expect(await entries("P012", "parent", { student_id: "ST012", from: "2025-01-01", to: "2025-01-31" })).toEqual([]);
    expect(await entries("P015", "parent", { student_id: "ST015" })).toEqual([]);
  });
  it("bad dates -> invalid_request (impossible date, wrong format, reversed range)", async () => {
    for (const args of [{ from: "2026-02-30" }, { to: "17/12/2026" }, { from: "yesterday" }, { from: "2026-12-10", to: "2026-12-01" }])
      expectError(await call("get_progress", "P012", "parent", { student_id: "ST012", ...args }), "invalid_request");
  });
});
