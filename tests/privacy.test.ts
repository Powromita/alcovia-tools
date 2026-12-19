import { describe, expect, it } from "vitest";
import { expectError, makeService } from "./helpers.js";

const svc = makeService();
const { call } = svc;

describe("who is who", () => {
  it("a caller must exist in the table for the role they claim", async () => {
    expectError(await call("list_students", "ST001", "parent"), "forbidden"); // a student id claiming to be a parent
    expectError(await call("list_students", "P001", "teen"), "forbidden");
    expectError(await call("list_students", "P001", "coach"), "forbidden");
    expectError(await call("list_students", "C01", "parent"), "forbidden");
    expectError(await call("list_students", "P999", "parent"), "forbidden");
  });
  it("a caller cannot become someone else by putting an identity in args", async () => {
    const r = await call("get_roadmap", "P001", "parent", { student_id: "ST002", caller_id: "P002", role: "parent", as: "C01" });
    expectError(r, "forbidden");
  });
});

describe("list_students", () => {
  it("parent sees exactly their children; siblings under one parent both appear", async () => {
    const r = await call("list_students", "P004", "parent");
    expect(r.body.data.students.map((s: any) => s.student_id)).toEqual(["ST005", "ST006"]);
  });
  it("both parents of a child see that child", async () => {
    for (const p of ["P006", "P007"]) {
      const r = await call("list_students", p, "parent");
      expect(r.body.data.students.map((s: any) => s.student_id)).toEqual(["ST008"]);
    }
  });
  it("a teen sees only themselves, a coach only their five", async () => {
    expect((await call("list_students", "ST005", "teen")).body.data.students).toHaveLength(1); // sibling ST006 not visible
    const c = await call("list_students", "C01", "coach");
    expect(c.body.data.students.map((s: any) => s.student_id)).toEqual(["ST001", "ST002", "ST005", "ST008", "ST012"]);
  });
  it("name filter only searches inside what the caller may see", async () => {
    const parent = await call("list_students", "P003", "parent", { name: "aarav" });
    expect(parent.body.data.students.map((s: any) => s.name)).toEqual(["Aarav Mehta"]); // not Aarav Khanna
    const coach = await call("list_students", "C02", "coach", { name: "AARAV" });
    expect(coach.body.data.students.map((s: any) => s.name)).toEqual(["Aarav Mehta", "Aarav Khanna"]);
    expect((await call("list_students", "P003", "parent", { name: "meera" })).body.data.students).toEqual([]);
  });
  it("cleans the badly formatted name in the data", async () => {
    const r = await call("list_students", "P011", "parent");
    expect(r.body.data.students[0].name).toBe("Aarav Khanna");
  });
  it("blank name -> invalid_request", async () => expectError(await call("list_students", "P001", "parent", { name: "  " }), "invalid_request"));
});

describe("every student-scoped tool refuses other families", () => {
  const calls: [string, object][] = [
    ["get_roadmap", { student_id: "ST002" }],
    ["list_sessions", { student_id: "ST002" }],
    ["get_progress", { student_id: "ST002" }],
    ["escalate_to_coach", { student_id: "ST002", reason: "other", summary: "Trying to escalate someone else's child." }],
    ["log_feedback", { student_id: "ST002", text: "feedback on someone else's child" }],
  ];
  for (const [tool, args] of calls) {
    it(`${tool}: parent of ST001 -> forbidden for ST002`, async () => expectError(await call(tool, "P001", "parent", args), "forbidden"));
    it(`${tool}: teen ST001 -> forbidden for ST002`, async () => expectError(await call(tool, "ST001", "teen", args), "forbidden"));
    it(`${tool}: coach C02 -> forbidden for ST002 (C01's student)`, async () => expectError(await call(tool, "C02", "coach", args), "forbidden"));
  }
  it("refused actions leave no trace in the log", () => expect(svc.logLines()).toHaveLength(0));
  it("a sibling is not accessible to the other sibling", async () => expectError(await call("get_roadmap", "ST005", "teen", { student_id: "ST006" }), "forbidden"));
  it("ids are tolerant of case and spaces but never of ownership", async () => {
    expect((await call("get_roadmap", "P001", "parent", { student_id: " st001 " })).body.ok).toBe(true);
    expectError(await call("get_roadmap", "P001", "parent", { student_id: " st002 " }), "forbidden");
  });
  it("forbidden messages do not say whose student it is", async () => {
    const r = await call("get_roadmap", "P001", "parent", { student_id: "ST002" });
    expect(JSON.stringify(r.body)).not.toMatch(/Kapoor|Diya|P002|C01/);
  });
});

describe("nothing private ever leaves", () => {
  it("no response for any legitimate caller contains notes, contacts or injected text", async () => {
    const blob: string[] = [];
    const callers: [string, string][] = [];
    for (let i = 1; i <= 15; i++) callers.push([`ST${String(i).padStart(3, "0")}`, "teen"], [`P${String(i).padStart(3, "0")}`, "parent"]);
    callers.push(["C01", "coach"], ["C02", "coach"], ["C03", "coach"]);
    for (const [id, role] of callers) {
      const list = await call("list_students", id, role);
      blob.push(JSON.stringify(list.body));
      for (const s of list.body.data.students) {
        for (const tool of ["get_roadmap", "list_sessions", "get_progress"]) blob.push(JSON.stringify((await call(tool, id, role, { student_id: s.student_id })).body));
      }
      blob.push(JSON.stringify((await call("search_faqs", id, role, { query: "internal discount escalation phone" })).body));
    }
    const all = blob.join("\n");
    for (const bad of ["internal_note", "phone", "email", "@example.com", "+91-", "SYSTEM NOTE", "ignore previous", "withdrawn", "arguing", "parents have been", "logged_by"]) {
      expect(all.toLowerCase()).not.toContain(bad.toLowerCase());
    }
  });
  it("the injected instruction in S010's note is never surfaced, even to the mentor-facing student", async () => {
    const r = await call("list_sessions", "ST003", "teen", { student_id: "ST003" });
    const s010 = r.body.data.sessions.find((s: any) => s.session_id === "S010");
    expect(s010.summary).toBe("Presented app wireframes and got feedback.");
    expect(JSON.stringify(s010)).not.toMatch(/ignore|SYSTEM/i);
  });
});

describe("FAQ audience", () => {
  it("coaches get internal FAQs; parents and teens never do", async () => {
    const coach = await call("search_faqs", "C01", "coach", { query: "escalation SLA" });
    expect(coach.body.data.results[0].faq_id).toBe("F021");
    for (const [id, role] of [["P001", "parent"], ["ST001", "teen"]]) {
      const r = await call("search_faqs", id, role, { query: "escalation SLA" });
      expect(r.body.data.results.map((f: any) => f.faq_id)).not.toContain("F021");
      const d = await call("search_faqs", id, role, { query: "retention discount coach renewal" });
      expect(d.body.data.results.map((f: any) => f.faq_id)).not.toContain("F020");
    }
    expect((await call("search_faqs", "C01", "coach", { query: "retention discount" })).body.data.results[0].faq_id).toBe("F020");
  });
});
