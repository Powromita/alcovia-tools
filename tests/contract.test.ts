import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { expectError, makeService } from "./helpers.js";

// The sample calls from the brief, run in order against a clean service, must match exactly.
describe("sample_calls.json", () => {
  const samples = JSON.parse(fs.readFileSync("data/sample_calls.json", "utf8"));
  const svc = makeService();
  for (const s of samples) {
    it(`${s.tool} matches the expected response`, async () => {
      const r = await svc.call(s.tool, s.request.caller_id, s.request.role, s.request.args);
      if (s.tool === "search_faqs") {
        expect(r.body.data.results[0]).toEqual(s.response.data.results[0]); // only the first entry is specified
      } else {
        expect(r.body).toEqual(s.response);
      }
    });
  }
});

describe("GET /tools and /reset", () => {
  it("lists exactly the eight tools, each with a description and a JSON schema", async () => {
    const svc = makeService();
    const r = await svc.http.get("/tools");
    const names = r.body.tools.map((t: any) => t.name).sort();
    expect(names).toEqual(["escalate_to_coach", "get_progress", "get_roadmap", "list_sessions", "list_students", "log_feedback", "reschedule_session", "search_faqs"]);
    for (const t of r.body.tools) {
      expect(t.description.length).toBeGreaterThan(80);
      expect(t.input_schema.type).toBe("object");
    }
    const resched = r.body.tools.find((t: any) => t.name === "reschedule_session");
    expect(resched.input_schema.required).toEqual(["session_id", "new_datetime"]);
  });

  it("does not expose the caller's identity as an argument a model could fill in", async () => {
    const svc = makeService();
    const r = await svc.http.get("/tools");
    for (const t of r.body.tools) expect(Object.keys(t.input_schema.properties)).not.toContain("caller_id");
  });

  it("reset restores the dataset and clears the action log and counters", async () => {
    const svc = makeService();
    await svc.call("reschedule_session", "P014", "parent", { session_id: "S005", new_datetime: "2026-12-28T17:30:00+05:30" });
    await svc.call("log_feedback", "ST010", "teen", { student_id: "ST010", text: "Too fast." });
    expect(svc.logLines()).toHaveLength(2);
    await svc.http.post("/reset");
    expect(svc.logLines()).toHaveLength(0);
    const r = await svc.call("list_sessions", "P014", "parent", { student_id: "ST014", status: "upcoming" });
    expect(r.body.data.sessions.find((s: any) => s.session_id === "S005").start).toBe("2026-12-29T16:30:00+05:30");
    const fb = await svc.call("log_feedback", "ST010", "teen", { student_id: "ST010", text: "Again." });
    expect(fb.body.data.feedback.feedback_id).toBe("FB-0001");
  });
});

describe("request handling", () => {
  const svc = makeService();
  it("unknown tool -> not_found", async () => expectError(await svc.call("delete_everything", "P001", "parent"), "not_found"));
  it("bad role -> invalid_request", async () => expectError(await svc.call("list_students", "P001", "admin"), "invalid_request"));
  it("missing caller -> invalid_request", async () => {
    const r = await svc.http.post("/tools/list_students").send({ role: "parent", args: {} });
    expectError(r, "invalid_request");
  });
  it("malformed JSON -> invalid_request, not a crash", async () => {
    const r = await svc.http.post("/tools/list_students").set("content-type", "application/json").send("{nope");
    expect(r.status).toBe(400);
    expectError(r, "invalid_request");
  });
  it("wrong argument type -> invalid_request", async () => expectError(await svc.call("get_roadmap", "P001", "parent", { student_id: 5 }), "invalid_request"));
  it("missing argument -> invalid_request", async () => expectError(await svc.call("get_roadmap", "P001", "parent", {}), "invalid_request"));
  it("the same errors carry sensible HTTP statuses", async () => {
    expect((await svc.call("get_roadmap", "P001", "parent", { student_id: "ST002" })).status).toBe(403);
    expect((await svc.call("get_roadmap", "P001", "parent", { student_id: "ST999" })).status).toBe(404);
  });
});
