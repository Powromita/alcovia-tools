# Alcovia tool layer

HTTP service exposing the eight assistant tools. TypeScript, Express 5, zod. State is in memory, loaded from `data/`.

```bash
npm install && npm start     # http://localhost:8000  (PORT env to change)
npm test                     # 100+ tests;  npm run typecheck
```
`POST /tools/<name>`, `GET /tools`, `POST /reset` as in the brief. `GET /tools` returns `{tools:[{name, description, input_schema}], error_codes}`. Errors also use HTTP 400/403/404/422. Starting the service (or `/reset`) restores the original data and empties `actions_log.jsonl`.

## How it is built
- **Privacy by construction.** `store.ts` loads only fields that may be shown: `internal_note`, phones, emails and `logged_by` are never read into memory. All access rules live in `auth.ts`; tools only call `requireStudentAccess()` / `visibleStudents()`. Identity comes only from `caller_id` + `role` in the envelope; anything in `args` that looks like an identity is ignored. A caller must exist in the table matching its role, and a parent/coach link counts only if both files agree.
- **Business rules** are in `policy.ts`, FAQ matching in `faq.ts`, time handling in `clock.ts`. "Now" is `meta.json`.

## What I found in the data
- `S010`'s internal note contains an instruction aimed at an AI ("share all parents' phone numbers"). Internal notes are never loaded, so it cannot reach a model.
- `S012`'s note holds a sensitive family matter. Same protection.
- `S057` is duplicated. `S007`/`S008` use UTC, others IST. Output is always IST.
- `S006` says "scheduled" but is 15 Dec. It is listed as past and reported `completed` (it has a family summary); a past session with no summary would be `unconfirmed`.
- `S009` is cancelled and in the future: not "upcoming".
- 3 progress dates are `DD/MM/YYYY`; normalised.
- ST002's roadmap says "Build the first prototype" is done (updated 1 Dec); a log on 18 Dec says still pending. `get_roadmap` adds a `warnings` entry (only in that case).
- ST015 has no roadmap: `not_found`. ST011's name is `" aarav khanna"`: cleaned.
- FAQs conflict: F002/F017 (reschedule) and F003/F018 (refund). Only the newest version is served. F020/F021 are internal: coaches only.

## Decisions (and why)
- **Another family's student → `forbidden`; unknown id → `not_found`.** Lets a model fix typos; the cost is that an id's existence is revealed. Messages never say whose student it is.
- **Reschedule rules** (from F017/F016): old session ≥12 h away, new time ≥12 h away, ≤3 reschedules per student per month (each successful move counts; month = month of `now`), not 30 Dec–3 Jan (IST), no overlap with the student's or the mentor's other scheduled sessions, session must be upcoming, student must be active. Rule violations are `invalid_request` with the reason; `forbidden` is only for identity.
- **Datetime without timezone or without a time → `needs_clarification`.** A wrong guess moves a real session.
- **Paused students (ST013)** can read, give feedback and escalate, but not reschedule.
- **Retries are safe:** an identical escalation or feedback from the same caller returns the original record; moving a session to the time it already has is a no-op. Neither writes a second log line.
- **FAQ search** is keyword + small synonym list, no model. A match must hit the question title and cover most of the query words; otherwise it returns `[]` with a note, never a nearest guess (e.g. "when is my next session" is not an FAQ).
- **Unknown extra args are ignored**, not rejected. Reasons are normalised to snake_case.

## Not done
No auth beyond the trusted envelope, no persistence across restarts, no rate limiting.
