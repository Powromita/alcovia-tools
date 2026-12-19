import express, { type NextFunction, type Request, type Response } from "express";
import path from "node:path";
import { ToolError } from "./errors.js";
import { callTool, describeTools } from "./registry.js";
import { loadState, type State } from "./store.js";

export interface AppOptions { dataDir?: string; logPath?: string }

export function createApp(opts: AppOptions = {}) {
  const dataDir = opts.dataDir ?? process.env.DATA_DIR ?? path.resolve("data");
  const logPath = opts.logPath ?? process.env.ACTIONS_LOG ?? path.resolve("actions_log.jsonl");
  let state: State = loadState(dataDir, logPath);

  const app = express();
  app.use(express.json({ limit: "100kb" }));

  app.get("/tools", (_req, res) => res.json(describeTools()));

  app.post("/reset", (_req, res) => {
    state = loadState(dataDir, logPath); // original dataset, empty action log, counters back to zero
    res.json({ ok: true, data: { reset: true } });
  });

  app.post("/tools/:name", (req, res) => {
    const data = callTool(state, req.params.name, req.body); // handlers are synchronous, so each call is atomic
    res.json({ ok: true, data });
  });

  app.use((_req, res) => res.status(404).json({ ok: false, error: { code: "not_found", message: "No such endpoint." } }));

  // Every failure leaves through here in the same envelope.
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ToolError) return res.status(err.status).json({ ok: false, error: { code: err.code, message: err.message } });
    if (err?.type === "entity.parse.failed" || err?.type === "entity.too.large")
      return res.status(400).json({ ok: false, error: { code: "invalid_request", message: "Request body must be valid JSON." } });
    console.error(err);
    res.status(500).json({ ok: false, error: { code: "invalid_request", message: "Internal error; the action was not performed." } });
  });

  return { app, getState: () => state };
}
