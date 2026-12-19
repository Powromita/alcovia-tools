import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { createApp } from "../src/app.js";

export function makeService() {
  const logPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "alcovia-")), "actions_log.jsonl");
  const svc = createApp({ dataDir: path.resolve("data"), logPath });
  const call = async (tool: string, caller_id: string, role: string, args: object = {}) => {
    const r = await request(svc.app).post(`/tools/${tool}`).send({ caller_id, role, args });
    return { status: r.status, body: r.body };
  };
  const logLines = () => fs.readFileSync(logPath, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  return { ...svc, call, logLines, http: request(svc.app), logPath };
}

/** Asserts the response is an error with this code. */
export const expectError = (r: { body: any }, code: string) => {
  if (r.body.ok !== false || r.body.error?.code !== code) throw new Error(`expected ${code}, got ${JSON.stringify(r.body).slice(0, 300)}`);
};
