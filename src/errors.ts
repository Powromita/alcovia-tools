// The four error codes the brief allows, and the HTTP status each maps to.
export type ErrorCode = "forbidden" | "not_found" | "invalid_request" | "needs_clarification";

const HTTP_STATUS: Record<ErrorCode, number> = {
  invalid_request: 400,
  forbidden: 403,
  not_found: 404,
  needs_clarification: 422,
};

export class ToolError extends Error {
  constructor(public code: ErrorCode, message: string) {
    super(message);
  }
  get status(): number {
    return HTTP_STATUS[this.code];
  }
}

export const fail = (code: ErrorCode, message: string): never => {
  throw new ToolError(code, message);
};
