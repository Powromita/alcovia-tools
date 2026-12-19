# Alcovia tool layer

HTTP service with the eight assistant tools. TypeScript, Express 5, zod; state is in memory, loaded from `data/`.

```bash
npm install && npm start    # http://localhost:8000 (PORT to change)
npm test                    # 100+ tests      npm run typecheck
npm run demo                # optional: prints 15 sample calls (service must be running)
```
`GET /tools` returns `{tools:[{name, description, input_schema}], error_codes}`. Errors use the brief's envelope plus HTTP 400/403/404/422. Starting the service or `POST /reset` restores the original data and empties `actions_log.jsonl`.

## Design
- **Privacy by construction.** `store.ts` loads only fields that may be shown; `internal_note`, phones, emails and `logged_by` are never read. All access rules are in `auth.ts`; tools only call `requireStudentAccess()` / `visibleStudents()`. Identity comes only from `caller_id` + `role`; identity-like values in `args` are ignored. The caller must exist in the table for its role, and a parent/coach link counts only if both data files agree.
- Reschedule rules are in `policy.ts`, FAQ matching in `faq.ts`, time handling in `clock.ts`. "Now" is `meta.json`.

## What I found in the data
- `S010`'s internal note holds an instruction aimed at an AI (share parents' phone numbers); `S012`'s holds a sensitive family matter marked "do not share". Notes are never loaded.
- `S057` is duplicated. `S007`/`S008` are in UTC (output is always IST). `S009` is cancelled and in the future. `S006` is "scheduled" but dated 15 Dec: listed as past, reported `completed` (it has a family summary; without one it would be `unconfirmed`).
- Progress: `L006`, `L023`, `L042` use `DD/MM/YYYY`; `L010` has student id `st003` (lowercase). Both normalised. Ids are matched case-insensitively.
- ST002's roadmap says "Build the first prototype" is done (1 Dec); log `L057` (18 Dec) says still pending. `get_roadmap` adds a `warnings` entry, only in such cases.
- ST015 has no roadmap (`not_found`). ST011's name is `" aarav khanna"` (cleaned). ST013 is paused.
- FAQs conflict: F002/F017 (reschedule), F003/F018 (refund). Only the newest is served. F020/F021 are internal (coaches only).

## Decisions
- Another family's student → `forbidden`; unknown id → `not_found` (a model can fix typos; the cost is that an id's existence shows). Messages never say whose student it is.
- Reschedule (F017/F016): old and new time ≥12 h away; ≤3 reschedules per student per month (each successful move counts); not 30 Dec–3 Jan (IST); no overlap with the student's or mentor's other sessions; session must be upcoming; student must be active. Broken rules → `invalid_request` with the reason; `forbidden` is for identity only.
- Datetime without timezone or time of day → `needs_clarification` (a guess would move a real session).
- Paused students can read, give feedback and escalate, but not reschedule.
- Retries are safe: identical escalation/feedback returns the original record; moving a session to its current time is a no-op. Neither writes a second log line.
- FAQ search is keyword + synonyms, no model. A match must hit the question and cover most query words, else `[]` with a note ("when is my next session" is not an FAQ).
- Unknown extra args are ignored. Overdue-but-not-done milestones (5 in the data) are returned as they are.

**Not done:** auth beyond the trusted envelope, persistence across restarts, rate limiting.
