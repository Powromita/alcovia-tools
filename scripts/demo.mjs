// Runs a handful of calls against the running service and prints each request and response.
// Usage: start the service in one terminal (npm start), then in another: npm run demo
const BASE = process.env.BASE ?? "http://localhost:8000";

async function call(title, tool, caller_id, role, args = {}) {
  const res = await fetch(`${BASE}/tools/${tool}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ caller_id, role, args }),
  });
  const body = await res.json();
  console.log(`\n=== ${title}`);
  console.log(`${tool}  as ${role} ${caller_id}  args=${JSON.stringify(args)}`);
  console.log(`-> HTTP ${res.status}`);
  console.log(JSON.stringify(body, null, 2).split("\n").slice(0, 40).join("\n"));
}

await fetch(`${BASE}/reset`, { method: "POST" });
console.log("Service reset to the original data.");

await call("1. A parent lists their children", "list_students", "P001", "parent");
await call("2. Own child's roadmap works", "get_roadmap", "P001", "parent", { student_id: "ST001" });
await call("3. Another family's child is refused", "get_roadmap", "P001", "parent", { student_id: "ST002" });
await call("4. Unknown student", "get_roadmap", "P001", "parent", { student_id: "ST999" });
await call("5. Roadmap that contradicts a newer log carries a warning", "get_roadmap", "P002", "parent", { student_id: "ST002" });
await call("6. Student with no roadmap", "get_roadmap", "P015", "parent", { student_id: "ST015" });
await call("7. Upcoming sessions (cancelled and stale ones excluded)", "list_sessions", "P005", "parent", { student_id: "ST004", status: "upcoming" });
await call("8. FAQ: newest refund policy only", "search_faqs", "P001", "parent", { query: "what is the refund policy" });
await call("9. FAQ: not an FAQ question, so nothing", "search_faqs", "P001", "parent", { query: "when is my next session" });
await call("10. Reschedule with no timezone -> needs_clarification", "reschedule_session", "P014", "parent", { session_id: "S005", new_datetime: "2026-12-28T17:30:00" });
await call("11. Reschedule into winter break -> refused", "reschedule_session", "P014", "parent", { session_id: "S005", new_datetime: "2026-12-31T17:30:00+05:30" });
await call("12. Reschedule properly -> success", "reschedule_session", "P014", "parent", { session_id: "S005", new_datetime: "2026-12-28T17:30:00+05:30" });
await call("13. The change is visible afterwards", "list_sessions", "P014", "parent", { student_id: "ST014", status: "upcoming" });
await call("14. Escalate to the coach", "escalate_to_coach", "P009", "parent", { student_id: "ST009", reason: "mentor_change", summary: "Parent wants a different mentor because of practice clashes." });
await call("15. Feedback is logged", "log_feedback", "ST010", "teen", { student_id: "ST010", text: "The last workshop was too fast." });

console.log("\nDone. Open actions_log.jsonl to see the three actions that were logged.");
