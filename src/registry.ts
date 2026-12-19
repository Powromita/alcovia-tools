import { z } from "zod";
import { fail, ToolError } from "./errors.js";
import { authenticate } from "./auth.js";
import type { State } from "./store.js";
import { readTools } from "./tools/read.js";
import { actionTools } from "./tools/actions.js";
import type { ToolDef } from "./tools/types.js";

export const TOOLS: ToolDef[] = [...readTools, ...actionTools];
const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

export const ERROR_CODES = {
  forbidden: "The user is not allowed to do or see this (for example another family's student). Do not retry with different ids.",
  not_found: "The id does not exist, or there is no data for it. Check the id or tell the user it is not available.",
  invalid_request: "The arguments were wrong or a program rule forbids the action. Read the message, tell the user why, and only retry with changed input.",
  needs_clarification: "Something is ambiguous. Ask the user and call again with the details.",
};

/** What GET /tools returns: the text a model reads to pick a tool and fill in its arguments. */
export function describeTools() {
  return {
    tools: TOOLS.map((t) => ({ name: t.name, description: t.description, input_schema: z.toJSONSchema(t.schema) })),
    error_codes: ERROR_CODES,
  };
}

/** One entry point for every tool call: identity -> arguments -> tool (which authorises and applies rules). */
export function callTool(state: State, name: string, body: any): unknown {
  const tool = BY_NAME.get(name);
  if (!tool) fail("not_found", `Unknown tool "${name}". See GET /tools.`);
  if (typeof body !== "object" || body === null || Array.isArray(body)) fail("invalid_request", "Request body must be a JSON object.");

  const caller = authenticate(state, body.caller_id, body.role);
  const rawArgs = body.args ?? {};
  if (typeof rawArgs !== "object" || rawArgs === null || Array.isArray(rawArgs)) fail("invalid_request", "args must be a JSON object.");

  const parsed = tool!.schema.safeParse(rawArgs);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join(".") || "args"}: ${i.message}`).join("; ");
    throw new ToolError("invalid_request", msg);
  }
  return tool!.handler({ state, caller }, parsed.data);
}
