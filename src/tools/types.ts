import type { Caller } from "../auth.js";
import type { State } from "../store.js";
import type { z } from "zod";

export interface Ctx { state: State; caller: Caller }

export interface ToolDef {
  name: string;
  description: string; // what a model reads in GET /tools
  schema: z.ZodType; // validates args; also the source of the JSON schema in GET /tools
  handler(ctx: Ctx, args: any): unknown; // args are already validated against `schema`
}

/** Ids are matched case-insensitively and ignoring stray spaces ("st001 " -> "ST001"). */
export const normId = (s: string) => s.trim().toUpperCase();
